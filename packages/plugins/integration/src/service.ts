/**
 * Integration domain service: link creation, listing, provider registration,
 * synchronization, and unlinking.
 *
 * Links reference existing Items through the published Item lookup only.
 * Provider failures and invalid provider results map to
 * `integration/provider-failed` without mutating the stored link.
 *
 * @module @matter/plugin-integration/service
 */
import { IntegrationError, isIntegrationError } from './errors.ts'
import {
  checkProviderResult,
  IntegrationProviderRegistry,
} from './providers.ts'
import type { IntegrationStore } from './store.ts'
import {
  INTEGRATION_ID_PATTERN,
  INTEGRATION_LIMITS,
  INTEGRATION_PROVIDER_ID_PATTERN,
  type IntegrationLink,
  type IntegrationLinkPage,
  type IntegrationLinkQuery,
  type IntegrationProvider,
  type LinkItemRequest,
} from './types.ts'

/** Item operations the integration service needs; `ItemService` satisfies this shape. */
export interface IntegrationItemSource {
  /**
   * Read one Item; only presence is checked by the integration service.
   * @param id - Item id.
   * @returns the Item view when it exists, otherwise `undefined`.
   */
  get(id: string): unknown
}

/** Dependencies for {@link IntegrationService}. */
export interface IntegrationServiceOptions {
  /** Store persisting link records. */
  readonly store: IntegrationStore
  /** Read-only Item lookup used to verify link targets exist. */
  readonly item: IntegrationItemSource
  /** Provider registry; defaults to a fresh registry owned by the service. */
  readonly providers?: IntegrationProviderRegistry
  /** Clock used for timestamps; defaults to `Date.now`. */
  readonly now?: () => number
}

function invalid(field: string, reason: string): IntegrationError<'integration/invalid'> {
  return new IntegrationError('integration/invalid', { field, reason })
}

function validateItemId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw invalid('itemId', 'itemId must be a non-empty string')
  }
  return value
}

function validateLinkRequest(request: unknown): LinkItemRequest {
  if (typeof request !== 'object' || request === null || Array.isArray(request)) {
    throw invalid('request', 'request must be an object')
  }
  const record = request as Record<string, unknown>
  const provider = record.provider
  if (
    typeof provider !== 'string'
    || !INTEGRATION_PROVIDER_ID_PATTERN.test(provider)
  ) {
    throw invalid(
      'provider',
      `provider id must match ${INTEGRATION_PROVIDER_ID_PATTERN.source}`,
    )
  }
  const externalId = record.externalId
  if (
    typeof externalId !== 'string'
    || externalId.length < INTEGRATION_LIMITS.externalIdMinLength
    || externalId.length > INTEGRATION_LIMITS.externalIdMaxLength
  ) {
    throw invalid(
      'externalId',
      `externalId must be between ${String(INTEGRATION_LIMITS.externalIdMinLength)} and ${String(INTEGRATION_LIMITS.externalIdMaxLength)} characters`,
    )
  }
  const url = record.url
  let normalizedUrl: string | undefined
  if (url !== undefined) {
    if (typeof url !== 'string' || url.length > INTEGRATION_LIMITS.urlMaxLength) {
      throw invalid(
        'url',
        `url must be at most ${String(INTEGRATION_LIMITS.urlMaxLength)} characters`,
      )
    }
    normalizedUrl = url
  }
  return {
    provider,
    externalId,
    ...(normalizedUrl === undefined ? {} : { url: normalizedUrl }),
  }
}

function errorTextOf(error: unknown): string {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  return String(error)
}

/** Creates, lists, synchronizes, and removes integration links and registers providers. */
export class IntegrationService {
  private readonly store: IntegrationStore
  private readonly providers: IntegrationProviderRegistry
  private readonly item: IntegrationItemSource
  private readonly now: () => number

  /**
   * @param options - store, Item lookup, optional provider registry, and optional clock.
   */
  constructor(options: IntegrationServiceOptions) {
    this.store = options.store
    this.providers = options.providers ?? new IntegrationProviderRegistry()
    this.item = options.item
    this.now = options.now ?? Date.now
  }

  /**
   * Link one existing Item to an external record; duplicates and unknown
   * providers or Items are rejected.
   * @param itemId - target Item id.
   * @param request - provider, external id, and optional URL without caller fields.
   * @returns the created link.
   */
  linkItem(itemId: string, request: LinkItemRequest): IntegrationLink {
    const id = validateItemId(itemId)
    const input = validateLinkRequest(request)
    if (this.item.get(id) === undefined) {
      throw new IntegrationError('integration/item-not-found', { itemId: id })
    }
    if (this.providers.get(input.provider) === undefined) {
      throw new IntegrationError('integration/provider-not-found', { provider: input.provider })
    }
    if (this.store.findLink(id, input.provider, input.externalId) !== undefined) {
      throw invalid(
        'externalId',
        `item ${id} is already linked to ${input.provider}/${input.externalId}`,
      )
    }
    const at = this.now()
    const link: IntegrationLink = {
      id: this.store.allocateLinkId(),
      itemId: id,
      provider: input.provider,
      externalId: input.externalId,
      ...(input.url === undefined ? {} : { url: input.url }),
      createdAt: at,
      updatedAt: at,
    }
    this.store.insertLink(link)
    return link
  }

  /**
   * List links ascending by `createdAt` then `id`, optionally filtered and paged.
   * @param query - optional item/provider filters, limit, and opaque cursor.
   * @returns one page of links.
   */
  listLinks(query: IntegrationLinkQuery = {}): IntegrationLinkPage {
    return this.store.listLinks(query)
  }

  /**
   * Synchronize one link through its registered provider and persist state,
   * summary, `lastSyncedAt`, and `updatedAt`; failures leave the link unchanged.
   * @param linkId - link id.
   * @returns the updated link.
   */
  async syncLink(linkId: string): Promise<IntegrationLink> {
    const existing = this.requireLink(linkId)
    const provider = this.providers.get(existing.provider)
    if (provider === undefined) {
      throw new IntegrationError('integration/provider-not-found', { provider: existing.provider })
    }
    const failure = (reason: string): IntegrationError<'integration/provider-failed'> =>
      new IntegrationError('integration/provider-failed', {
        linkId: existing.id,
        provider: existing.provider,
        reason,
      })
    let raw: unknown
    try {
      raw = await provider.sync({ link: existing })
    } catch (error) {
      const reason = isIntegrationError(error) && error.code === 'integration/provider-failed'
        ? (error as IntegrationError<'integration/provider-failed'>).details.reason
        : errorTextOf(error)
      throw failure(reason)
    }
    const checked = checkProviderResult(raw)
    if (!checked.ok) throw failure(checked.reason)
    const at = this.now()
    const updated: IntegrationLink = {
      id: existing.id,
      itemId: existing.itemId,
      provider: existing.provider,
      externalId: existing.externalId,
      ...(existing.url === undefined ? {} : { url: existing.url }),
      state: checked.result.state,
      ...(checked.result.summary === undefined ? {} : { summary: checked.result.summary }),
      lastSyncedAt: at,
      createdAt: existing.createdAt,
      updatedAt: at,
    }
    this.store.putLink(updated)
    return updated
  }

  /**
   * Remove one link and return its original record.
   * @param linkId - link id.
   * @returns the removed link.
   */
  unlinkLink(linkId: string): IntegrationLink {
    const existing = this.requireLink(linkId)
    this.store.deleteLink(existing.id)
    return existing
  }

  /**
   * Register a provider; duplicate or malformed providers are rejected.
   * @param provider - provider to register.
   * @returns an idempotent disposer removing this registration.
   */
  registerProvider(provider: IntegrationProvider): () => void {
    return this.providers.register(provider)
  }

  /** Remove every registered provider from this service. */
  dispose(): void {
    this.providers.dispose()
  }

  private requireLink(linkId: string): IntegrationLink {
    const id = typeof linkId === 'string' ? linkId : String(linkId)
    if (!INTEGRATION_ID_PATTERN.test(id)) {
      throw new IntegrationError('integration/link-not-found', { linkId: id })
    }
    const link = this.store.getLink(id)
    if (link === undefined) {
      throw new IntegrationError('integration/link-not-found', { linkId: id })
    }
    return link
  }
}
