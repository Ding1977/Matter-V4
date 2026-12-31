/** Storage port and in-memory provider for Items and the append-only event log. */
import { ItemError } from './errors.ts'
import type { ItemEventKind, ItemEventPayloadMap } from './events.ts'
import { ITEM_LIMITS } from './inputs.ts'
import type { ItemQuery, ItemView, OrderKey, PredicateOp, QueryResult } from './query.ts'
import type { Item } from './types.ts'

/** One event waiting to be appended; the port assigns `seq`. */
export interface NewEvent<K extends ItemEventKind = ItemEventKind> {
  readonly kind: K
  readonly itemId: string
  readonly payload: ItemEventPayloadMap[K]
}

/** One persisted event with its sequence number. */
export interface StoredEvent<K extends ItemEventKind = ItemEventKind> {
  readonly seq: number
  readonly kind: K
  readonly itemId: string
  readonly payload: ItemEventPayloadMap[K]
}

/** Query for event replay. */
export interface EventQuery {
  /** Return events with `seq > since`; defaults to 0. */
  readonly since?: number
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Restrict to one Item. */
  readonly itemId?: string
}

/** One page of events. */
export interface EventPage {
  readonly events: readonly StoredEvent[]
  /** seq to pass as the next `since` when more events exist. */
  readonly next?: number
}

/** Storage port: atomic writes, no id allocation, no validation, no field interpretation. */
export interface ItemStore {
  insert(item: Item, events: readonly NewEvent[]): void
  put(item: Item, events: readonly NewEvent[]): void
  get(id: string): Item | undefined
  query(query?: ItemQuery): QueryResult
  readEvents(query?: EventQuery): EventPage
  attachedItemIds(capabilityId: string): readonly string[]
}

const DEFAULT_ORDER: readonly OrderKey[] = [{ path: 'createdAt', dir: 'asc' }]
const BUILT_IN_PATHS = new Set(['id', 'title', 'status', 'rev', 'createdAt', 'updatedAt'])

type SortValue = number | string | boolean | null | undefined

/** Decode one stored path value; undefined/null are treated as missing. */
function readPath(item: Item, path: string): unknown {
  if (BUILT_IN_PATHS.has(path)) return (item as unknown as Record<string, unknown>)[path]
  const dot = path.indexOf('.')
  if (dot === -1) return undefined
  const capabilityId = path.slice(0, dot)
  const field = path.slice(dot + 1)
  return item.fields[capabilityId]?.[field]
}

function matchesPredicate(actual: unknown, op: PredicateOp, expected: unknown): boolean {
  switch (op) {
    case 'eq':
      return actual === expected
    case 'ne':
      return actual !== expected
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (typeof actual === 'number' && typeof expected === 'number') {
        if (op === 'gt') return actual > expected
        if (op === 'gte') return actual >= expected
        if (op === 'lt') return actual < expected
        return actual <= expected
      }
      if (typeof actual === 'string' && typeof expected === 'string') {
        if (op === 'gt') return actual > expected
        if (op === 'gte') return actual >= expected
        if (op === 'lt') return actual < expected
        return actual <= expected
      }
      return false
    }
    case 'in':
      return Array.isArray(expected) && expected.includes(actual)
    case 'contains':
      if (Array.isArray(actual)) return actual.includes(expected)
      if (typeof actual === 'string') return typeof expected === 'string' && actual.includes(expected)
      return false
    default:
      return false
  }
}

function comparePresent(a: SortValue, b: SortValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  const left = a as never
  const right = b as never
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function compareValues(a: SortValue, b: SortValue, dir: 'asc' | 'desc'): number {
  const aMissing = a === undefined || a === null
  const bMissing = b === undefined || b === null
  if (aMissing && bMissing) return 0
  if (aMissing) return 1
  if (bMissing) return -1
  const order = comparePresent(a, b)
  return dir === 'desc' ? -order : order
}

function compareKeys(a: readonly SortValue[], b: readonly SortValue[], orderBy: readonly OrderKey[]): number {
  for (let i = 0; i < orderBy.length; i += 1) {
    const result = compareValues(a[i], b[i], orderBy[i].dir)
    if (result !== 0) return result
  }
  const idA = a[orderBy.length] as string
  const idB = b[orderBy.length] as string
  if (idA < idB) return -1
  if (idA > idB) return 1
  return 0
}

function validateLimit(limit: number | undefined): number {
  if (limit === undefined) return ITEM_LIMITS.defaultLimit
  if (!Number.isInteger(limit) || limit < 1 || limit > ITEM_LIMITS.maxLimit) {
    throw new ItemError('item/invalid', {
      field: 'limit',
      reason: `limit must be an integer between 1 and ${ITEM_LIMITS.maxLimit}`,
    })
  }
  return limit
}

function decodeCursor(cursor: string, keyCount: number): SortValue[] {
  const invalid = (reason: string): ItemError => new ItemError('item/invalid', { field: 'cursor', reason })
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalid('cursor is not valid base64url JSON')
  }
  if (!Array.isArray(parsed)) throw invalid('cursor must encode an array')
  if (parsed.length !== keyCount + 1) throw invalid('cursor has the wrong number of sort keys')
  for (const value of parsed) {
    const ok =
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    if (!ok) throw invalid('cursor contains an unsupported value')
  }
  if (typeof parsed[parsed.length - 1] !== 'string') throw invalid('cursor must end with an item id')
  return parsed as SortValue[]
}

function encodeCursor(values: readonly SortValue[]): string {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url')
}

/** In-memory provider: Map-backed Items, append-only event log with monotonic seq. */
export class MemoryItemStore implements ItemStore {
  private readonly items = new Map<string, Item>()
  private readonly events: StoredEvent[] = []
  private nextSeq = 1

  /** Store an Item and append its events in order, assigning monotonic seq. */
  insert(item: Item, events: readonly NewEvent[]): void {
    this.items.set(item.id, item)
    for (const event of events) this.append(event)
  }

  /** Replace an existing Item when its rev advances, then append its events. */
  put(item: Item, events: readonly NewEvent[]): void {
    const existing = this.items.get(item.id)
    if (existing !== undefined && item.rev <= existing.rev) {
      throw new ItemError('item/conflict', { itemId: item.id, rev: existing.rev })
    }
    this.items.set(item.id, item)
    for (const event of events) this.append(event)
  }

  /** Read one Item by id. */
  get(id: string): Item | undefined {
    return this.items.get(id)
  }

  /** Filter, sort, and page Items without attaching derived values. */
  query(query: ItemQuery = {}): QueryResult {
    const limit = validateLimit(query.limit)
    const orderBy = query.orderBy ?? DEFAULT_ORDER
    const cursorKeys = query.cursor === undefined ? undefined : decodeCursor(query.cursor, orderBy.length)

    const filtered: Item[] = []
    for (const item of this.items.values()) {
      if (query.parentId === null && item.parentId !== null) continue
      if (typeof query.parentId === 'string' && item.parentId !== query.parentId) continue
      if (query.status !== undefined) {
        const statuses = Array.isArray(query.status) ? query.status : [query.status]
        if (!statuses.includes(item.status)) continue
      }
      if (query.capability !== undefined) {
        const required = Array.isArray(query.capability) ? query.capability : [query.capability]
        if (!required.every(id => item.capabilities.includes(id))) continue
      }
      if (query.where !== undefined && !query.where.every(p => matchesPredicate(readPath(item, p.path), p.op, p.value))) continue
      filtered.push(item)
    }

    const keyOf = (item: Item): SortValue[] => {
      const values: SortValue[] = orderBy.map(key => readPath(item, key.path) as SortValue)
      values.push(item.id)
      return values
    }

    filtered.sort((a, b) => compareKeys(keyOf(a), keyOf(b), orderBy))

    const remaining =
      cursorKeys === undefined
        ? filtered
        : filtered.filter(item => compareKeys(keyOf(item), cursorKeys, orderBy) > 0)

    const page = remaining.slice(0, limit)
    const items: ItemView[] = page.map(item => ({ ...item }))
    if (remaining.length > limit) {
      const last = page[page.length - 1]
      return { items, next: encodeCursor(keyOf(last)) }
    }
    return { items }
  }

  /** Read events in ascending seq order, optionally filtered by item and paged. */
  readEvents(query: EventQuery = {}): EventPage {
    const limit = validateLimit(query.limit)
    const since = query.since ?? 0
    const matching = this.events.filter(
      event => event.seq > since && (query.itemId === undefined || event.itemId === query.itemId),
    )
    const page = matching.slice(0, limit)
    if (matching.length > limit) {
      return { events: page, next: page[page.length - 1].seq }
    }
    return { events: page }
  }

  /** List ids of Items that have the given capability attached. */
  attachedItemIds(capabilityId: string): readonly string[] {
    const ids: string[] = []
    for (const item of this.items.values()) {
      if (item.capabilities.includes(capabilityId)) ids.push(item.id)
    }
    return ids
  }

  private append(event: NewEvent): void {
    const stored: StoredEvent = {
      seq: this.nextSeq,
      kind: event.kind,
      itemId: event.itemId,
      payload: event.payload,
    }
    this.nextSeq += 1
    this.events.push(stored)
  }
}
