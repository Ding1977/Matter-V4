/**
 * Storage port and in-memory provider for IntegrationLink records.
 *
 * The store allocates `LNK-<n>` ids, rejects duplicate ids and duplicate
 * `(itemId, provider, externalId)` triples, supports in-place updates and
 * deletion, and pages links ascending by `createdAt` then `id` with an opaque
 * cursor.
 *
 * @module @matter/plugin-integration/store
 */
import { IntegrationError } from './errors.ts'
import {
  INTEGRATION_LIMITS,
  INTEGRATION_PROVIDER_ID_PATTERN,
  type IntegrationLink,
  type IntegrationLinkPage,
  type IntegrationLinkQuery,
} from './types.ts'

/** Storage port for IntegrationLink records. */
export interface IntegrationStore {
  /**
   * Allocate the next link id.
   * @returns a fresh `LNK-<n>` id.
   */
  allocateLinkId(): string
  /**
   * Insert one link; reject duplicate ids and duplicate item/provider/externalId triples.
   * @param link - fully built link record.
   */
  insertLink(link: IntegrationLink): void
  /**
   * Read one link by id.
   * @param linkId - link id.
   * @returns the link, or `undefined` when absent.
   */
  getLink(linkId: string): IntegrationLink | undefined
  /**
   * Replace an existing link in place; reject unknown ids and triples held by another link.
   * @param link - updated link record.
   */
  putLink(link: IntegrationLink): void
  /**
   * Delete an existing link.
   * @param linkId - link id.
   */
  deleteLink(linkId: string): void
  /**
   * Find the link for one item/provider/externalId triple.
   * @param itemId - Item id.
   * @param provider - provider id.
   * @param externalId - external record id.
   * @returns the matching link, or `undefined` when absent.
   */
  findLink(itemId: string, provider: string, externalId: string): IntegrationLink | undefined
  /**
   * Sort ascending by `createdAt` then `id`, filter, and page links.
   * @param query - optional item/provider filters, limit, and opaque cursor.
   * @returns one page of links.
   */
  listLinks(query?: IntegrationLinkQuery): IntegrationLinkPage
}

type CursorKey = readonly [createdAt: number, id: string]

function invalid(field: string, reason: string): IntegrationError<'integration/invalid'> {
  return new IntegrationError('integration/invalid', { field, reason })
}

function validateLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback
  if (!Number.isInteger(limit) || limit < 1 || limit > INTEGRATION_LIMITS.maxLimit) {
    throw invalid(
      'limit',
      `limit must be an integer between 1 and ${String(INTEGRATION_LIMITS.maxLimit)}`,
    )
  }
  return limit
}

function validateFilter(
  value: unknown,
  field: 'itemId' | 'provider',
): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw invalid(field, `${field} must be a string`)
  if (field === 'provider' && !INTEGRATION_PROVIDER_ID_PATTERN.test(value)) {
    throw invalid(
      'provider',
      `provider id must match ${INTEGRATION_PROVIDER_ID_PATTERN.source}`,
    )
  }
  return value
}

function decodeCursor(cursor: string): CursorKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalid('cursor', 'cursor is not valid base64url JSON')
  }
  if (!Array.isArray(parsed)) throw invalid('cursor', 'cursor must encode a [createdAt, id] array')
  if (parsed.length !== 2) throw invalid('cursor', 'cursor must encode exactly two values')
  const createdAt: unknown = parsed[0]
  const id: unknown = parsed[1]
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw invalid('cursor', 'cursor createdAt must be a finite number')
  }
  if (typeof id !== 'string') throw invalid('cursor', 'cursor id must be a string')
  return [createdAt, id]
}

function encodeCursor(link: IntegrationLink): string {
  return Buffer.from(
    JSON.stringify([link.createdAt, link.id]),
    'utf8',
  ).toString('base64url')
}

/** Compare links ascending by `createdAt` then `id`. */
function compareLinks(left: IntegrationLink, right: IntegrationLink): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Positive when `link` sorts after `cursor` in ascending order. */
function compareLinkToCursor(link: IntegrationLink, cursor: CursorKey): number {
  if (link.createdAt !== cursor[0]) return link.createdAt - cursor[0]
  return link.id.localeCompare(cursor[1])
}

/** In-memory integration store with `LNK-<n>` id allocation and cursor paging. */
export class MemoryIntegrationStore implements IntegrationStore {
  private readonly links = new Map<string, IntegrationLink>()
  private nextNumber = 1

  /** Allocate the next `LNK-<n>` id from a monotonic per-store counter. */
  allocateLinkId(): string {
    const id = `LNK-${String(this.nextNumber)}`
    this.nextNumber += 1
    return id
  }

  /** Insert one link; reject duplicate ids and duplicate item/provider/externalId triples. */
  insertLink(link: IntegrationLink): void {
    if (this.links.has(link.id)) {
      throw new Error(`Integration link ${link.id} already exists`)
    }
    if (this.findLink(link.itemId, link.provider, link.externalId) !== undefined) {
      throw new Error(
        `item ${link.itemId} already linked to ${link.provider}/${link.externalId}`,
      )
    }
    this.links.set(link.id, link)
  }

  /** Read one link by id. */
  getLink(linkId: string): IntegrationLink | undefined {
    return this.links.get(linkId)
  }

  /** Replace an existing link in place; reject unknown ids and triples held by another link. */
  putLink(link: IntegrationLink): void {
    if (!this.links.has(link.id)) {
      throw new Error(`Integration link ${link.id} does not exist`)
    }
    const duplicate = this.findLink(link.itemId, link.provider, link.externalId)
    if (duplicate !== undefined && duplicate.id !== link.id) {
      throw new Error(
        `item ${link.itemId} already linked to ${link.provider}/${link.externalId}`,
      )
    }
    this.links.set(link.id, link)
  }

  /** Delete an existing link. */
  deleteLink(linkId: string): void {
    if (!this.links.has(linkId)) {
      throw new Error(`Integration link ${linkId} does not exist`)
    }
    this.links.delete(linkId)
  }

  /** Find the link for one item/provider/externalId triple. */
  findLink(itemId: string, provider: string, externalId: string): IntegrationLink | undefined {
    for (const link of this.links.values()) {
      if (link.itemId === itemId && link.provider === provider && link.externalId === externalId) {
        return link
      }
    }
    return undefined
  }

  /** Sort ascending by `createdAt` then `id`, filter, and page links. */
  listLinks(query: IntegrationLinkQuery = {}): IntegrationLinkPage {
    const limit = validateLimit(query.limit, INTEGRATION_LIMITS.listDefaultLimit)
    const itemId = validateFilter(query.itemId, 'itemId')
    const provider = validateFilter(query.provider, 'provider')
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const matching = [...this.links.values()].filter(link => {
      if (itemId !== undefined && link.itemId !== itemId) return false
      if (provider !== undefined && link.provider !== provider) return false
      return true
    })
    matching.sort(compareLinks)
    const remaining = cursor === undefined
      ? matching
      : matching.filter(link => compareLinkToCursor(link, cursor) > 0)
    const page = remaining.slice(0, limit)
    if (remaining.length > limit) {
      const last = page[page.length - 1]
      return { links: page, next: encodeCursor(last) }
    }
    return { links: page }
  }
}
