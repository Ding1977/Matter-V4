/** Item kernel service: lifecycle, capability attachment, field writes, queries, and derivation. */
import { ItemError } from './errors.ts'
import type { EventSink, ItemEventPayloadMap } from './events.ts'
import { ITEM_LIMITS, type AttachInput, type CreateInput, type DetachInput, type SetFieldsInput, type UpdatePatch } from './inputs.ts'
import type { GetOptions, ItemQuery, ItemView, QueryResult } from './query.ts'
import type { CapabilityRegistry } from './registry.ts'
import type { EventPage, EventQuery, ItemStore, NewEvent } from './store.ts'
import { ALLOWED_TRANSITIONS, ITEM_STATUSES, type Actor, type Capability, type DeriveContext, type Item, type ItemStatus } from './types.ts'
import { validateFieldValues } from './validate.ts'

/** Dependencies and overrides for `ItemService`. */
export interface ItemServiceOptions {
  readonly store: ItemStore
  readonly registry: CapabilityRegistry
  readonly events?: EventSink
  readonly now?: () => number
  readonly requestIdCap?: number
}

const BUILT_IN_PATHS = new Set(['id', 'title', 'status', 'rev', 'createdAt', 'updatedAt'])
const PREDICATE_OPS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains'])

interface IdempotencyRecord {
  readonly signature: string
  readonly item: Item
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter(key => record[key] !== undefined)
    .sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}

function reasonOf(error: unknown): string {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  return String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Item kernel operations over an `ItemStore`, `CapabilityRegistry`, and optional `EventSink`. */
export class ItemService {
  private readonly store: ItemStore
  private readonly registry: CapabilityRegistry
  private readonly events: EventSink
  private readonly now: () => number
  private readonly requestIdCap: number
  private readonly requests = new Map<string, IdempotencyRecord>()
  private nextId = 1

  constructor(options: ItemServiceOptions) {
    this.store = options.store
    this.registry = options.registry
    this.events = options.events ?? { emit: () => {} }
    this.now = options.now ?? Date.now
    this.requestIdCap = options.requestIdCap ?? ITEM_LIMITS.requestIdCap
  }

  /** Create an Item, optionally idempotent by `requestId`; emits `item/created`. */
  create(input: CreateInput): Item {
    if (input.requestId !== undefined) {
      const existing = this.requests.get(input.requestId)
      if (existing !== undefined) {
        const signature = this.createSignature(input)
        if (existing.signature !== signature) {
          throw new ItemError('item/conflict', { itemId: existing.item.id, rev: existing.item.rev })
        }
        return existing.item
      }
    }

    const title = this.checkTitle(input.title)
    const status: ItemStatus = input.status ?? 'open'
    if (!ITEM_STATUSES.includes(status)) {
      throw new ItemError('item/invalid', { field: 'status', reason: `unknown status ${String(status)}` })
    }
    const parentId = input.parentId ?? null
    if (parentId !== null && this.store.get(parentId) === undefined) {
      throw new ItemError('item/parent-not-found', { parentId })
    }

    const capabilities: string[] = []
    for (const capabilityId of input.capabilities ?? []) {
      if (!capabilities.includes(capabilityId)) capabilities.push(capabilityId)
    }
    const capabilitiesById = new Map<string, Capability>()
    for (const capabilityId of capabilities) {
      const capability = this.registry.get(capabilityId)
      if (capability === undefined) throw new ItemError('capability/unknown', { capabilityId })
      capabilitiesById.set(capabilityId, capability)
    }
    for (const capability of capabilitiesById.values()) {
      const missing = (capability.dependsOn ?? []).filter(dependency => !capabilities.includes(dependency))
      if (missing.length > 0) {
        throw new ItemError('capability/dependency-missing', { capabilityId: capability.id, missing })
      }
    }

    const inputFields = input.fields ?? {}
    for (const key of Object.keys(inputFields)) {
      if (!capabilities.includes(key)) {
        throw new ItemError('item/invalid', { field: 'fields', reason: `capability ${key} is not attached` })
      }
    }
    const fields: Record<string, Readonly<Record<string, unknown>>> = {}
    for (const capabilityId of capabilities) {
      const capability = capabilitiesById.get(capabilityId) as Capability
      const raw = inputFields[capabilityId]
      if (raw !== undefined && !isRecord(raw)) {
        throw new ItemError('item/invalid', { field: 'fields', reason: `fields for ${capabilityId} must be an object` })
      }
      fields[capabilityId] = validateFieldValues(capabilityId, capability.fields, raw ?? {})
    }

    const at = this.now()
    const item: Item = {
      id: `ITM-${this.nextId}`,
      title,
      status,
      rev: 1,
      createdAt: at,
      updatedAt: at,
      parentId,
      capabilities,
      fields,
    }
    const payload: ItemEventPayloadMap['item/created'] = {
      item,
      actor: input.actor,
      at,
      ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
    }
    const event: NewEvent<'item/created'> = { kind: 'item/created', itemId: item.id, payload }
    this.store.insert(item, [event])
    this.nextId += 1
    this.events.emit('item/created', payload)
    if (input.requestId !== undefined) this.rememberRequest(input.requestId, { signature: this.createSignature(input), item })
    return item
  }

  /** Read one Item, optionally attaching derived values for `options.include`. */
  get(id: string, options?: GetOptions): ItemView | undefined {
    const item = this.store.get(id)
    if (item === undefined) return undefined
    return this.viewOf(item, options?.include ?? [])
  }

  /** Query Items with validation and optional derived values for `include`. */
  list(query: ItemQuery = {}): QueryResult {
    this.validateQuery(query)
    const result = this.store.query(query)
    const include = query.include ?? []
    if (include.length === 0) {
      return { items: result.items, ...(result.next !== undefined ? { next: result.next } : {}) }
    }
    const items = result.items.map(item => this.viewOf(item, include))
    return { items, ...(result.next !== undefined ? { next: result.next } : {}) }
  }

  /** Read the append-only event log in ascending `seq` order, paged and optionally filtered by Item. */
  readEvents(query?: EventQuery): EventPage {
    return this.store.readEvents(query)
  }

  /** Update title, status, or parentId; always increments `rev` and emits `item/updated`. */
  update(id: string, patch: UpdatePatch): Item {
    const item = this.store.get(id)
    if (item === undefined) throw new ItemError('item/not-found', { itemId: id })
    if (patch.expectedRev !== undefined && patch.expectedRev !== item.rev) {
      throw new ItemError('item/conflict', { itemId: id, rev: item.rev })
    }

    const changed: string[] = []
    let title = item.title
    if (patch.title !== undefined) {
      title = this.checkTitle(patch.title)
      if (title !== item.title) changed.push('title')
    }
    let status = item.status
    if (patch.status !== undefined && patch.status !== item.status) {
      const target = patch.status
      if (!ITEM_STATUSES.includes(target)) {
        throw new ItemError('item/invalid', { field: 'status', reason: `unknown status ${String(target)}` })
      }
      if (!ALLOWED_TRANSITIONS[item.status].includes(target)) {
        throw new ItemError('item/transition-invalid', { itemId: id, from: item.status, to: target })
      }
      status = target
      changed.push('status')
    }
    let parentId = item.parentId
    if (patch.parentId !== undefined && patch.parentId !== item.parentId) {
      const nextParent = patch.parentId
      if (nextParent !== null) {
        if (this.store.get(nextParent) === undefined) {
          throw new ItemError('item/parent-not-found', { parentId: nextParent })
        }
        const seen = new Set<string>()
        let cursor: string | null = nextParent
        while (cursor !== null) {
          if (cursor === id) throw new ItemError('item/cycle', { itemId: id, parentId: nextParent })
          if (seen.has(cursor)) break
          seen.add(cursor)
          cursor = this.store.get(cursor)?.parentId ?? null
        }
      }
      parentId = nextParent
      changed.push('parentId')
    }

    const at = this.now()
    const newItem: Item = { ...item, title, status, parentId, rev: item.rev + 1, updatedAt: at }
    const payload: ItemEventPayloadMap['item/updated'] = { item: newItem, changed, actor: patch.actor, at }
    const event: NewEvent<'item/updated'> = { kind: 'item/updated', itemId: id, payload }
    this.store.put(newItem, [event])
    this.events.emit('item/updated', payload)
    return newItem
  }

  /** Attach a capability with validated field values; emits `capability/attached`. */
  attach(id: string, capabilityId: string, input: AttachInput): Item {
    const item = this.store.get(id)
    if (item === undefined) throw new ItemError('item/not-found', { itemId: id })
    const capability = this.registry.get(capabilityId)
    if (capability === undefined) throw new ItemError('capability/unknown', { capabilityId })
    if (item.capabilities.includes(capabilityId)) {
      throw new ItemError('capability/already-attached', { itemId: id, capabilityId })
    }
    const missing = (capability.dependsOn ?? []).filter(dependency => !item.capabilities.includes(dependency))
    if (missing.length > 0) throw new ItemError('capability/dependency-missing', { capabilityId, missing })

    const values = validateFieldValues(capabilityId, capability.fields, input.values ?? {})
    const at = this.now()
    const newItem: Item = {
      ...item,
      capabilities: [...item.capabilities, capabilityId],
      fields: { ...item.fields, [capabilityId]: values },
      rev: item.rev + 1,
      updatedAt: at,
    }
    const payload: ItemEventPayloadMap['capability/attached'] = {
      itemId: id,
      capabilityId,
      actor: input.actor,
      at,
    }
    const event: NewEvent<'capability/attached'> = { kind: 'capability/attached', itemId: id, payload }
    this.store.put(newItem, [event])
    this.events.emit('capability/attached', payload)
    return newItem
  }

  /** Detach a capability when nothing attached depends on it; emits `capability/detached`. */
  detach(id: string, capabilityId: string, input: DetachInput): Item {
    const item = this.store.get(id)
    if (item === undefined) throw new ItemError('item/not-found', { itemId: id })
    if (!item.capabilities.includes(capabilityId)) {
      throw new ItemError('capability/not-attached', { itemId: id, capabilityId })
    }
    const usedBy: string[] = []
    for (const attachedId of item.capabilities) {
      if (attachedId === capabilityId) continue
      const attached = this.registry.get(attachedId)
      if (attached?.dependsOn?.includes(capabilityId)) usedBy.push(attachedId)
    }
    if (usedBy.length > 0) throw new ItemError('capability/in-use', { capabilityId, usedBy })

    const fields: Record<string, Readonly<Record<string, unknown>>> = {}
    for (const [key, value] of Object.entries(item.fields)) {
      if (key !== capabilityId) fields[key] = value
    }
    const at = this.now()
    const newItem: Item = {
      ...item,
      capabilities: item.capabilities.filter(attachedId => attachedId !== capabilityId),
      fields,
      rev: item.rev + 1,
      updatedAt: at,
    }
    const payload: ItemEventPayloadMap['capability/detached'] = {
      itemId: id,
      capabilityId,
      actor: input.actor,
      at,
    }
    const event: NewEvent<'capability/detached'> = { kind: 'capability/detached', itemId: id, payload }
    this.store.put(newItem, [event])
    this.events.emit('capability/detached', payload)
    return newItem
  }

  /** Merge and validate values for one attached capability; emits `item/updated`. */
  setFields(id: string, capabilityId: string, input: SetFieldsInput): Item {
    const item = this.store.get(id)
    if (item === undefined) throw new ItemError('item/not-found', { itemId: id })
    if (!item.capabilities.includes(capabilityId)) {
      throw new ItemError('capability/not-attached', { itemId: id, capabilityId })
    }
    const capability = this.registry.get(capabilityId)
    if (capability === undefined) throw new ItemError('capability/unknown', { capabilityId })

    const merged = { ...item.fields[capabilityId], ...input.values }
    const values = validateFieldValues(capabilityId, capability.fields, merged)
    const at = this.now()
    const newItem: Item = {
      ...item,
      fields: { ...item.fields, [capabilityId]: values },
      rev: item.rev + 1,
      updatedAt: at,
    }
    const payload: ItemEventPayloadMap['item/updated'] = {
      item: newItem,
      changed: [`fields.${capabilityId}`],
      actor: input.actor,
      at,
    }
    const event: NewEvent<'item/updated'> = { kind: 'item/updated', itemId: id, payload }
    this.store.put(newItem, [event])
    this.events.emit('item/updated', payload)
    return newItem
  }

  /** Compute one capability's derived value without writing to the store. */
  derive(id: string, capabilityId: string): unknown {
    const item = this.store.get(id)
    if (item === undefined) throw new ItemError('item/not-found', { itemId: id })
    if (!item.capabilities.includes(capabilityId)) {
      throw new ItemError('capability/not-attached', { itemId: id, capabilityId })
    }
    const capability = this.registry.get(capabilityId)
    if (capability?.derive === undefined) throw new ItemError('capability/no-derive', { capabilityId })
    return this.runDerive(item, capabilityId, capability)
  }

  private checkTitle(title: unknown): string {
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new ItemError('item/invalid', { field: 'title', reason: 'title must be a non-empty string' })
    }
    if (title.length > ITEM_LIMITS.titleMaxLength) {
      throw new ItemError('item/invalid', {
        field: 'title',
        reason: `title must be at most ${ITEM_LIMITS.titleMaxLength} characters`,
      })
    }
    return title
  }

  private createSignature(input: CreateInput): string {
    return stableStringify({
      title: input.title,
      status: input.status ?? 'open',
      parentId: input.parentId ?? null,
      capabilities: input.capabilities ?? [],
      fields: input.fields ?? {},
      actor: input.actor as Actor,
    })
  }

  private rememberRequest(requestId: string, record: IdempotencyRecord): void {
    this.requests.set(requestId, record)
    const excess = Math.max(0, this.requests.size - this.requestIdCap)
    for (const key of [...this.requests.keys()].slice(0, excess)) this.requests.delete(key)
  }

  private deriveContext(): DeriveContext {
    return {
      get: id => this.store.get(id),
      list: query => {
        const result = this.store.query({ ...query, include: undefined })
        return { items: result.items, ...(result.next !== undefined ? { next: result.next } : {}) }
      },
    }
  }

  private runDerive(item: Item, capabilityId: string, capability: Capability): unknown {
    try {
      return capability.derive?.(item, this.deriveContext())
    } catch (error) {
      throw new ItemError('capability/derive-failed', {
        itemId: item.id,
        capabilityId,
        reason: reasonOf(error),
      })
    }
  }

  private viewOf(item: Item, include: readonly string[]): ItemView {
    const derived: Record<string, unknown> = {}
    let hasDerived = false
    for (const capabilityId of include) {
      if (!item.capabilities.includes(capabilityId)) continue
      const capability = this.registry.get(capabilityId)
      if (capability?.derive === undefined) continue
      derived[capabilityId] = this.runDerive(item, capabilityId, capability)
      hasDerived = true
    }
    if (hasDerived) return { ...item, derived }
    return { ...item }
  }

  private validateQuery(query: ItemQuery): void {
    if (query.limit !== undefined) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > ITEM_LIMITS.maxLimit) {
        throw new ItemError('item/invalid', {
          field: 'limit',
          reason: `limit must be an integer between 1 and ${ITEM_LIMITS.maxLimit}`,
        })
      }
    }
    if (query.status !== undefined) {
      const statuses = Array.isArray(query.status) ? query.status : [query.status]
      for (const status of statuses) {
        if (!ITEM_STATUSES.includes(status)) {
          throw new ItemError('item/invalid', { field: 'status', reason: `unknown status ${String(status)}` })
        }
      }
    }
    for (const predicate of query.where ?? []) {
      if (!PREDICATE_OPS.has(predicate.op)) {
        throw new ItemError('item/invalid', { field: 'where', reason: `unknown operator ${String(predicate.op)}` })
      }
      if (!this.isValidPath(predicate.path)) {
        throw new ItemError('item/invalid', { field: 'where', reason: `unknown field path ${predicate.path}` })
      }
    }
    for (const key of query.orderBy ?? []) {
      if (!this.isValidPath(key.path)) {
        throw new ItemError('item/invalid', { field: 'orderBy', reason: `unknown field path ${key.path}` })
      }
      if (key.dir !== 'asc' && key.dir !== 'desc') {
        throw new ItemError('item/invalid', { field: 'orderBy', reason: `unknown sort direction ${String(key.dir)}` })
      }
    }
  }

  private isValidPath(path: string): boolean {
    if (BUILT_IN_PATHS.has(path)) return true
    if (typeof path !== 'string') return false
    const dot = path.indexOf('.')
    if (dot <= 0 || dot === path.length - 1) return false
    const capabilityId = path.slice(0, dot)
    const field = path.slice(dot + 1)
    const capability = this.registry.get(capabilityId)
    if (capability === undefined) return false
    return Object.prototype.hasOwnProperty.call(capability.fields, field)
  }
}
