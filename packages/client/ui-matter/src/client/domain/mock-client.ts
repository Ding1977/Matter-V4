/**
 * In-memory `ItemClient` implementation for the client shell, tests, and view
 * prototypes. Mirrors the remote client's Promise contract without transport.
 */
import { ALLOWED_TRANSITIONS, ITEM_STATUSES } from '../contract/index.ts'
import type {
  AssignRequest,
  AttachInput,
  Bot,
  CapabilityDescriptor,
  CreateInput,
  DetachInput,
  DispatchRequest,
  EvidenceRef,
  ExternalEventPage,
  ExternalEventQuery,
  ExternalExecutor,
  ExternalStoredEvent,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
  ExternalTaskStatus,
  FieldDef,
  GetOptions,
  Item,
  ItemClient,
  ItemQuery,
  ItemStatus,
  ItemView,
  MatterBotsClient,
  QueryResult,
  Run,
  RunEventPage,
  RunEventQuery,
  RunPage,
  RunQuery,
  RunStoredEvent,
  SetFieldsInput,
  UpdatePatch,
} from '../contract/index.ts'
import { RemoteClientError, type MatterExternalClient } from './remote-client.ts'
import { matchesFieldPredicate, readItemField } from './view-state.ts'

/** Optional seed data for a mock client instance. */
export interface MockItemClientSeed {
  /** Items loaded into the in-memory store; defaults to three sample Items. */
  readonly items?: readonly Item[]
  /** Capability descriptors exposed by the client; defaults to all thirteen built-ins. */
  readonly capabilities?: readonly CapabilityDescriptor[]
}

const DERIVABLE_CAPABILITIES = new Set(['children', 'progress'])

const DEFAULT_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    id: 'children',
    label: 'Children',
    description: 'Marks this Item as a container for child Items.',
    fields: {},
    version: 1,
  },
  {
    id: 'cycle',
    label: 'Cycle',
    description: 'A time-boxed cycle with start and end dates.',
    fields: {
      start: { type: 'date' },
      end: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'phase',
    label: 'Phase',
    description: 'A named phase with start and end dates.',
    fields: {
      name: { type: 'string' },
      start: { type: 'date' },
      end: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'milestone',
    label: 'Milestone',
    description: 'A milestone with a title and target date.',
    fields: {
      title: { type: 'string' },
      targetDate: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'acceptance',
    label: 'Acceptance',
    description: 'A list of acceptance criteria for this Item.',
    fields: {
      criteria: { type: 'string[]' },
    },
    version: 1,
  },
  {
    id: 'progress',
    label: 'Progress',
    description: 'Derived progress computed from child Item statuses.',
    fields: {},
    dependsOn: ['children'],
    version: 1,
  },
  {
    id: 'decision',
    label: '决策',
    description: '需要人拍板、回答或批准的事项',
    fields: {
      kind: { type: 'enum', enum: ['decision', 'question', 'approval'], default: 'decision' },
      state: { type: 'enum', enum: ['open', 'answered'], default: 'open' },
      prompt: { type: 'string' },
      options: { type: 'string[]' },
      recommended: { type: 'string' },
      answer: { type: 'string' },
      sessionId: { type: 'string' },
    },
    version: 1,
  },
  {
    id: 'document',
    label: '文档',
    description: '以序列化块树存储的文档正文',
    fields: {
      blocks: { type: 'string' },
    },
    version: 1,
  },
  {
    id: 'dependency',
    label: '依赖关系',
    description: '该 Item 被哪些 Item 阻塞；元素为 Item id，单方向',
    fields: {
      blockedBy: { type: 'string[]' },
    },
    version: 1,
  },
  {
    id: 'geo',
    label: '位置',
    description: '经纬度坐标与可选展示名',
    fields: {
      lat: { type: 'number', min: -90, max: 90 },
      lng: { type: 'number', min: -180, max: 180 },
      label: { type: 'string' },
    },
    version: 1,
  },
  {
    id: 'schedule',
    label: '排期',
    description: 'Item 自身的计划起止',
    fields: {
      start: { type: 'date' },
      end: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'assignment',
    label: '指派',
    description: '该 Item 当前归哪个 Bot 负责',
    fields: {
      assignee: { type: 'string' },
    },
    version: 1,
  },
  {
    id: 'priority',
    label: '优先级',
    description: '事项的优先级',
    fields: {
      level: { type: 'enum', enum: ['none', 'low', 'medium', 'high', 'urgent'], default: 'none' },
    },
    version: 1,
  },
]

function defaultSeedItems(): Item[] {
  return [
    {
      id: 'ITM-1',
      title: 'Matter V4',
      status: 'in_progress',
      rev: 1,
      createdAt: 1,
      updatedAt: 1,
      parentId: null,
      capabilities: ['children', 'milestone', 'progress', 'schedule', 'priority'],
      fields: {
        milestone: { title: 'M1', targetDate: '2026-01-15' },
        schedule: { start: '2027-01-02', end: '2027-01-08' },
        priority: { level: 'urgent' },
      },
    },
    {
      id: 'ITM-2',
      title: 'Item kernel',
      status: 'done',
      rev: 1,
      createdAt: 2,
      updatedAt: 2,
      parentId: 'ITM-1',
      capabilities: ['acceptance', 'priority'],
      fields: {
        acceptance: { criteria: ['demo:item runs'] },
        priority: { level: 'high' },
      },
    },
    {
      id: 'ITM-3',
      title: 'Client shell',
      status: 'todo',
      rev: 1,
      createdAt: 3,
      updatedAt: 3,
      parentId: 'ITM-1',
      capabilities: ['assignment', 'priority'],
      fields: {
        assignment: { assignee: 'BOT-1' },
        priority: { level: 'medium' },
      },
    },
    {
      id: 'ITM-4',
      title: '接入远程契约的 SSE 重放',
      status: 'backlog',
      rev: 1,
      createdAt: 4,
      updatedAt: 4,
      parentId: null,
      capabilities: ['schedule', 'assignment', 'priority'],
      fields: {
        schedule: { start: '2027-01-05', end: '2027-01-12' },
        assignment: { assignee: 'BOT-2' },
        priority: { level: 'low' },
      },
    },
    {
      id: 'ITM-5',
      title: '招牌与菜单设计',
      status: 'in_review',
      rev: 1,
      createdAt: 5,
      updatedAt: 5,
      parentId: null,
      capabilities: ['schedule', 'priority'],
      fields: {
        schedule: { start: '2027-01-09', end: '2027-01-15' },
        priority: { level: 'none' },
      },
    },
    {
      id: 'ITM-6',
      title: '旧方案',
      status: 'canceled',
      rev: 1,
      createdAt: 6,
      updatedAt: 6,
      parentId: null,
      capabilities: [],
      fields: {},
    },
    {
      id: 'ITM-7',
      title: '重复条目',
      status: 'duplicate',
      rev: 1,
      createdAt: 7,
      updatedAt: 7,
      parentId: null,
      capabilities: [],
      fields: {},
    },
  ]
}

function cloneFields(
  fields: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): Record<string, Record<string, unknown>> {
  const copy: Record<string, Record<string, unknown>> = {}
  for (const [capabilityId, values] of Object.entries(fields)) {
    copy[capabilityId] = { ...values }
  }
  return copy
}

function cloneDescriptor(descriptor: CapabilityDescriptor): CapabilityDescriptor {
  return {
    ...descriptor,
    fields: { ...descriptor.fields },
    ...(descriptor.dependsOn !== undefined ? { dependsOn: [...descriptor.dependsOn] } : {}),
  }
}

function cloneItem(item: Item): Item {
  return {
    ...item,
    capabilities: [...item.capabilities],
    fields: cloneFields(item.fields),
  }
}

function isStatus(value: unknown): value is ItemStatus {
  return typeof value === 'string' && (ITEM_STATUSES as readonly string[]).includes(value)
}

function unknownFieldError(capabilityId: string, field: string): RemoteClientError {
  return new RemoteClientError('item/invalid', `field ${capabilityId}.${field} is not declared`, {
    details: { capabilityId, field },
  })
}

function validateNumberField(
  capabilityId: string,
  field: string,
  definition: FieldDef,
  value: unknown,
): void {
  if (definition.type !== 'number') return
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RemoteClientError('item/invalid', `field ${capabilityId}.${field} must be a finite number`, {
      details: { capabilityId, field },
    })
  }
  if (definition.min !== undefined && value < definition.min) {
    throw new RemoteClientError('item/invalid', `field ${capabilityId}.${field} must be >= ${String(definition.min)}`, {
      details: { capabilityId, field },
    })
  }
  if (definition.max !== undefined && value > definition.max) {
    throw new RemoteClientError('item/invalid', `field ${capabilityId}.${field} must be <= ${String(definition.max)}`, {
      details: { capabilityId, field },
    })
  }
}

function validateValues(
  capabilityId: string,
  descriptor: CapabilityDescriptor,
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(values)) {
    const definition = descriptor.fields[field]
    if (definition === undefined) throw unknownFieldError(capabilityId, field)
    const copied = Array.isArray(value) ? [...value] : value
    if (copied !== undefined) validateNumberField(capabilityId, field, definition, copied)
    result[field] = copied
  }
  for (const [field, definition] of Object.entries(descriptor.fields)) {
    if (result[field] === undefined) {
      const fallback = (definition as FieldDef).default
      if (fallback !== undefined) result[field] = Array.isArray(fallback) ? [...fallback] : fallback
      else if (definition.required === true) {
        throw new RemoteClientError('item/invalid', `field ${capabilityId}.${field} is required`, {
          details: { capabilityId, field },
        })
      }
    }
  }
  return result
}

function nextIdAfter(items: Iterable<Item>): number {
  let max = 0
  for (const item of items) {
    const match = /^ITM-(\d+)$/.exec(item.id)
    if (match !== null) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

function compareItems(left: Item, right: Item): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

type MockSortValue = string | number | boolean | null | undefined

function compareMockSortValues(
  left: MockSortValue,
  right: MockSortValue,
  dir: 'asc' | 'desc',
): number {
  const leftMissing = left === undefined || left === null
  const rightMissing = right === undefined || right === null
  if (leftMissing && rightMissing) return 0
  if (leftMissing) return 1
  if (rightMissing) return -1
  let order: number
  if (typeof left === 'number' && typeof right === 'number') {
    order = left - right
  } else {
    const a = left as never
    const b = right as never
    if (a < b) order = -1
    else if (a > b) order = 1
    else order = 0
  }
  return dir === 'desc' ? -order : order
}

function orderMockItems(matching: Item[], orderBy: readonly { readonly path: string; readonly dir: 'asc' | 'desc' }[]): void {
  matching.sort((left, right) => {
    for (const key of orderBy) {
      const order = compareMockSortValues(
        readItemField(left, key.path) as MockSortValue,
        readItemField(right, key.path) as MockSortValue,
        key.dir,
      )
      if (order !== 0) return order
    }
    return left.id.localeCompare(right.id)
  })
}

interface MockCreateRecord {
  readonly signature: string
  readonly item: Item
}

class MemoryItemClient implements ItemClient {
  private readonly items = new Map<string, Item>()
  private readonly descriptors = new Map<string, CapabilityDescriptor>()
  private readonly requests = new Map<string, MockCreateRecord>()
  private nextId: number
  private readonly now: () => number

  constructor(seed: MockItemClientSeed = {}, now: () => number = Date.now) {
    this.now = now
    const capabilities = seed.capabilities ?? DEFAULT_CAPABILITIES
    for (const descriptor of capabilities) this.descriptors.set(descriptor.id, cloneDescriptor(descriptor))
    const items = seed.items ?? defaultSeedItems()
    for (const item of items) this.items.set(item.id, cloneItem(item))
    this.nextId = nextIdAfter(this.items.values())
  }

  async get(id: string, options?: GetOptions): Promise<ItemView | undefined> {
    const item = this.items.get(id)
    if (item === undefined) return undefined
    return this.viewOf(item, options?.include ?? [])
  }

  async list(query: ItemQuery = {}): Promise<QueryResult> {
    const statuses = query.status === undefined
      ? undefined
      : Array.isArray(query.status) ? query.status : [query.status]
    const requiredCapabilities = query.capability === undefined
      ? undefined
      : Array.isArray(query.capability) ? query.capability : [query.capability]

    let matching = [...this.items.values()].filter(item => {
      if (query.parentId === null && item.parentId !== null) return false
      if (typeof query.parentId === 'string' && item.parentId !== query.parentId) return false
      if (statuses !== undefined && !statuses.includes(item.status)) return false
      if (requiredCapabilities !== undefined
        && !requiredCapabilities.every(capabilityId => item.capabilities.includes(capabilityId))) {
        return false
      }
      if (query.where !== undefined && !query.where.every(condition => matchesFieldPredicate(item, condition))) {
        return false
      }
      return true
    })
    if (query.orderBy !== undefined && query.orderBy.length > 0) {
      orderMockItems(matching, query.orderBy)
    } else {
      matching.sort(compareItems)
    }
    if (query.limit !== undefined) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 500) {
        throw new RemoteClientError('item/invalid', 'limit must be an integer between 1 and 500', {
          details: { field: 'limit' },
        })
      }
      matching = matching.slice(0, query.limit)
    }
    const include = query.include ?? []
    return { items: matching.map(item => this.viewOf(item, include)) }
  }

  async create(input: CreateInput): Promise<Item> {
    const signature = JSON.stringify({
      title: input.title,
      status: input.status ?? 'todo',
      parentId: input.parentId ?? null,
      capabilities: input.capabilities ?? [],
      fields: input.fields ?? {},
      actor: input.actor,
    })
    if (input.requestId !== undefined) {
      const existing = this.requests.get(input.requestId)
      if (existing !== undefined) {
        if (existing.signature !== signature) {
          throw new RemoteClientError('item/conflict', `Item ${existing.item.id} revision conflict`, {
            details: { itemId: existing.item.id, rev: existing.item.rev },
          })
        }
        return cloneItem(existing.item)
      }
    }
    this.checkTitle(input.title)
    const status: ItemStatus = input.status ?? 'todo'
    if (!isStatus(status)) {
      throw new RemoteClientError('item/invalid', `unknown status ${String(status)}`, {
        details: { field: 'status', reason: `unknown status ${String(status)}` },
      })
    }
    const parentId = input.parentId ?? null
    if (parentId !== null && !this.items.has(parentId)) {
      throw new RemoteClientError('item/parent-not-found', `parent Item ${parentId} does not exist`, {
        details: { parentId },
      })
    }

    const capabilities: string[] = []
    for (const capabilityId of input.capabilities ?? []) {
      if (!capabilities.includes(capabilityId)) capabilities.push(capabilityId)
    }
    for (const capabilityId of capabilities) {
      if (!this.descriptors.has(capabilityId)) {
        throw new RemoteClientError('capability/unknown', `unknown capability ${capabilityId}`, {
          details: { capabilityId },
        })
      }
    }
    for (const capabilityId of capabilities) {
      const descriptor = this.descriptors.get(capabilityId)
      for (const dependency of descriptor?.dependsOn ?? []) {
        if (!capabilities.includes(dependency)) {
          throw new RemoteClientError('capability/dependency-missing', `capability ${capabilityId} requires ${dependency}`, {
            details: { capabilityId, missing: [dependency] },
          })
        }
      }
    }

    const inputFields = input.fields ?? {}
    for (const key of Object.keys(inputFields)) {
      if (!capabilities.includes(key)) {
        throw new RemoteClientError('item/invalid', `capability ${key} is not attached`, {
          details: { field: 'fields' },
        })
      }
    }
    const fields: Record<string, Record<string, unknown>> = {}
    for (const capabilityId of capabilities) {
      const descriptor = this.descriptors.get(capabilityId) as CapabilityDescriptor
      fields[capabilityId] = validateValues(capabilityId, descriptor, inputFields[capabilityId] ?? {})
    }

    const at = this.now()
    const item: Item = {
      id: `ITM-${this.nextId}`,
      title: input.title,
      status,
      rev: 1,
      createdAt: at,
      updatedAt: at,
      parentId,
      capabilities,
      fields,
    }
    this.nextId += 1
    this.items.set(item.id, cloneItem(item))
    if (input.requestId !== undefined) {
      this.requests.set(input.requestId, { signature, item: cloneItem(item) })
    }
    return cloneItem(item)
  }

  async update(id: string, patch: UpdatePatch): Promise<Item> {
    const item = this.items.get(id)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${id} not found`, { details: { itemId: id } })
    }
    if (patch.expectedRev !== undefined && patch.expectedRev !== item.rev) {
      throw new RemoteClientError('item/conflict', `Item ${id} revision conflict`, {
        details: { itemId: id, rev: item.rev },
      })
    }

    let title = item.title
    if (patch.title !== undefined) {
      this.checkTitle(patch.title)
      title = patch.title
    }
    let status = item.status
    if (patch.status !== undefined && patch.status !== item.status) {
      if (!isStatus(patch.status)) {
        throw new RemoteClientError('item/invalid', `unknown status ${String(patch.status)}`, {
          details: { field: 'status' },
        })
      }
      if (!ALLOWED_TRANSITIONS[item.status].includes(patch.status)) {
        throw new RemoteClientError('item/transition-invalid', `invalid status transition ${item.status} -> ${patch.status}`, {
          details: { itemId: id, from: item.status, to: patch.status },
        })
      }
      status = patch.status
    }
    let parentId = item.parentId
    if (patch.parentId !== undefined && patch.parentId !== item.parentId) {
      if (patch.parentId !== null) this.checkParent(id, patch.parentId)
      parentId = patch.parentId
    }

    const updated: Item = { ...item, title, status, parentId, rev: item.rev + 1, updatedAt: this.now() }
    this.items.set(id, cloneItem(updated))
    return cloneItem(updated)
  }

  async attach(id: string, capabilityId: string, input: AttachInput): Promise<Item> {
    const item = this.items.get(id)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${id} not found`, { details: { itemId: id } })
    }
    const descriptor = this.descriptors.get(capabilityId)
    if (descriptor === undefined) {
      throw new RemoteClientError('capability/unknown', `unknown capability ${capabilityId}`, {
        details: { capabilityId },
      })
    }
    if (item.capabilities.includes(capabilityId)) {
      throw new RemoteClientError('capability/already-attached', `capability ${capabilityId} already attached`, {
        details: { itemId: id, capabilityId },
      })
    }
    for (const dependency of descriptor.dependsOn ?? []) {
      if (!item.capabilities.includes(dependency)) {
        throw new RemoteClientError('capability/dependency-missing', `capability ${capabilityId} requires ${dependency}`, {
          details: { capabilityId, missing: [dependency] },
        })
      }
    }
    const values = validateValues(capabilityId, descriptor, input.values ?? {})
    const updated: Item = {
      ...item,
      capabilities: [...item.capabilities, capabilityId],
      fields: { ...cloneFields(item.fields), [capabilityId]: values },
      rev: item.rev + 1,
      updatedAt: this.now(),
    }
    this.items.set(id, cloneItem(updated))
    return cloneItem(updated)
  }

  async detach(id: string, capabilityId: string, _input: DetachInput): Promise<Item> {
    const item = this.items.get(id)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${id} not found`, { details: { itemId: id } })
    }
    if (!item.capabilities.includes(capabilityId)) {
      throw new RemoteClientError('capability/not-attached', `capability ${capabilityId} not attached`, {
        details: { itemId: id, capabilityId },
      })
    }
    const usedBy = item.capabilities.filter(attachedId => {
      if (attachedId === capabilityId) return false
      return this.descriptors.get(attachedId)?.dependsOn?.includes(capabilityId) === true
    })
    if (usedBy.length > 0) {
      throw new RemoteClientError('capability/in-use', `capability ${capabilityId} is required by ${usedBy.join(', ')}`, {
        details: { capabilityId, usedBy },
      })
    }
    const fields = cloneFields(item.fields)
    delete fields[capabilityId]
    const updated: Item = {
      ...item,
      capabilities: item.capabilities.filter(attachedId => attachedId !== capabilityId),
      fields,
      rev: item.rev + 1,
      updatedAt: this.now(),
    }
    this.items.set(id, cloneItem(updated))
    return cloneItem(updated)
  }

  async setFields(id: string, capabilityId: string, input: SetFieldsInput): Promise<Item> {
    const item = this.items.get(id)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${id} not found`, { details: { itemId: id } })
    }
    if (!item.capabilities.includes(capabilityId)) {
      throw new RemoteClientError('capability/not-attached', `capability ${capabilityId} not attached`, {
        details: { itemId: id, capabilityId },
      })
    }
    const descriptor = this.descriptors.get(capabilityId)
    if (descriptor === undefined) {
      throw new RemoteClientError('capability/unknown', `unknown capability ${capabilityId}`, {
        details: { capabilityId },
      })
    }
    const merged = { ...item.fields[capabilityId], ...input.values }
    const values = validateValues(capabilityId, descriptor, merged)
    const updated: Item = {
      ...item,
      fields: { ...cloneFields(item.fields), [capabilityId]: values },
      rev: item.rev + 1,
      updatedAt: this.now(),
    }
    this.items.set(id, cloneItem(updated))
    return cloneItem(updated)
  }

  async derive(id: string, capabilityId: string): Promise<unknown> {
    const item = this.items.get(id)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${id} not found`, { details: { itemId: id } })
    }
    if (!item.capabilities.includes(capabilityId)) {
      throw new RemoteClientError('capability/not-attached', `capability ${capabilityId} not attached`, {
        details: { itemId: id, capabilityId },
      })
    }
    if (!DERIVABLE_CAPABILITIES.has(capabilityId)) {
      throw new RemoteClientError('capability/no-derive', `capability ${capabilityId} has no derive`, {
        details: { capabilityId },
      })
    }
    return this.deriveValue(item, capabilityId)
  }

  async capabilities(): Promise<readonly CapabilityDescriptor[]> {
    return [...this.descriptors.values()].map(cloneDescriptor)
  }

  private checkTitle(title: unknown): void {
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new RemoteClientError('item/invalid', 'title must be a non-empty string', {
        details: { field: 'title' },
      })
    }
    if (title.length > 500) {
      throw new RemoteClientError('item/invalid', 'title must be at most 500 characters', {
        details: { field: 'title' },
      })
    }
  }

  private checkParent(id: string, parentId: string): void {
    if (!this.items.has(parentId)) {
      throw new RemoteClientError('item/parent-not-found', `parent Item ${parentId} does not exist`, {
        details: { parentId },
      })
    }
    const seen = new Set<string>()
    let cursor: string | null = parentId
    while (cursor !== null) {
      if (cursor === id) {
        throw new RemoteClientError('item/cycle', `parent ${parentId} would create a cycle`, {
          details: { itemId: id, parentId },
        })
      }
      if (seen.has(cursor)) break
      seen.add(cursor)
      cursor = this.items.get(cursor)?.parentId ?? null
    }
  }

  private childrenOf(id: string): Item[] {
    return [...this.items.values()].filter(item => item.parentId === id).sort(compareItems)
  }

  private deriveValue(item: Item, capabilityId: string): unknown {
    if (capabilityId === 'children') return this.childrenOf(item.id).map(cloneItem)
    const children = this.childrenOf(item.id)
    const total = children.length
    const done = children.filter(child => child.status === 'done').length
    return { done, total, ratio: total === 0 ? 0 : done / total }
  }

  private viewOf(item: Item, include: readonly string[]): ItemView {
    const derived: Record<string, unknown> = {}
    for (const capabilityId of include) {
      if (!item.capabilities.includes(capabilityId)) continue
      if (!DERIVABLE_CAPABILITIES.has(capabilityId)) continue
      derived[capabilityId] = this.deriveValue(item, capabilityId)
    }
    const cloned = cloneItem(item)
    return Object.keys(derived).length === 0 ? cloned : { ...cloned, derived }
  }
}

/**
 * Create an in-memory `ItemClient` seeded with sample Items and built-in
 * capability descriptors. State is isolated to the returned client.
 */
export function createMockItemClient(seed?: MockItemClientSeed): ItemClient {
  return new MemoryItemClient(seed)
}
/** Optional seed data for a mock bots client instance. */
export interface MockBotsClientSeed {
  /** Bots loaded into the in-memory store; defaults to two sample Bots. */
  readonly bots?: readonly Bot[]
  /** Runs loaded into the in-memory store; defaults to none. */
  readonly runs?: readonly Run[]
  /** Item client mutated by assignment and Run state advancement; defaults to a sample mock client. */
  readonly items?: ItemClient
  /** Clock used for Run timestamps; defaults to `Date.now`. */
  readonly now?: () => number
}

/** In-memory bots client with deterministic Run advancement for component tests. */
export interface MockBotsClient extends MatterBotsClient {
  /**
   * Advance one Run deterministically: `queued → running → succeeded`.
   * Terminal Runs are returned unchanged.
   */
  advanceRun(runId: string): Promise<Run>
}

function defaultSeedBots(): Bot[] {
  return [
    {
      id: 'BOT-1',
      name: '店员 Bot',
      description: '负责拆解与跟进',
      owner: 'user:owner',
      folder: 'clerk',
      preset: 'default',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'BOT-2',
      name: '调研 Bot',
      owner: 'user:owner',
      folder: 'research',
      preset: 'default',
      createdAt: 2,
      updatedAt: 2,
    },
  ]
}

function cloneBot(bot: Bot): Bot {
  return { ...bot }
}

function cloneRun(run: Run): Run {
  return { ...run, evidence: run.evidence.map(ref => ({ ...ref })) }
}

function compareRuns(left: Run, right: Run): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  return right.id.localeCompare(left.id, undefined, { numeric: true })
}

function nextNumericId(prefix: string, ids: Iterable<string>): number {
  let max = 0
  const expression = new RegExp(`^${prefix}-(\\d+)$`)
  for (const id of ids) {
    const match = expression.exec(id)
    if (match !== null) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

class MemoryBotsClient implements MockBotsClient {
  private readonly bots = new Map<string, Bot>()
  private readonly runs = new Map<string, Run>()
  private readonly eventLog: RunStoredEvent[] = []
  private readonly items: ItemClient
  private readonly now: () => number
  private nextRun: number
  private nextEventSeq = 1

  constructor(seed: MockBotsClientSeed = {}) {
    this.now = seed.now ?? Date.now
    this.items = seed.items ?? createMockItemClient()
    for (const bot of seed.bots ?? defaultSeedBots()) this.bots.set(bot.id, cloneBot(bot))
    for (const run of seed.runs ?? []) this.runs.set(run.id, cloneRun(run))
    this.nextRun = nextNumericId('RUN', this.runs.keys())
  }

  async listBots(): Promise<readonly Bot[]> {
    return [...this.bots.values()]
      .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
      .map(cloneBot)
  }

  async assign(itemId: string, request: AssignRequest): Promise<Item> {
    if (!this.bots.has(request.botId)) {
      throw new RemoteClientError('bot/not-found', `Bot ${request.botId} not found`, { details: { botId: request.botId } })
    }
    const item = await this.items.get(itemId)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${itemId} not found`, { details: { itemId } })
    }
    if (item.capabilities.includes('assignment')) {
      return this.items.setFields(itemId, 'assignment', { values: { assignee: request.botId }, actor: 'user:local' })
    }
    return this.items.attach(itemId, 'assignment', { values: { assignee: request.botId }, actor: 'user:local' })
  }

  async dispatch(itemId: string, request?: DispatchRequest): Promise<Run> {
    const item = await this.items.get(itemId)
    if (item === undefined) {
      throw new RemoteClientError('item/not-found', `Item ${itemId} not found`, { details: { itemId } })
    }
    const rawAssignee = item.fields.assignment?.assignee
    if (typeof rawAssignee !== 'string' || rawAssignee === '') {
      throw new RemoteClientError('bot/not-assigned', `Item ${itemId} is not assigned`, { details: { itemId } })
    }
    if (!this.bots.has(rawAssignee)) {
      throw new RemoteClientError('bot/not-found', `Bot ${rawAssignee} not found`, { details: { botId: rawAssignee } })
    }
    const active = [...this.runs.values()].find(run => run.itemId === itemId && (run.status === 'queued' || run.status === 'running'))
    if (active !== undefined) {
      throw new RemoteClientError('bot/run-active', `Item ${itemId} already has an active run`, {
        details: { itemId, runId: active.id },
      })
    }
    const at = this.now()
    const run: Run = {
      id: `RUN-${String(this.nextRun)}`,
      itemId,
      botId: rawAssignee,
      status: 'queued',
      attempts: 0,
      maxAttempts: request?.maxAttempts ?? 2,
      instructions: request?.instructions,
      evidence: [],
      createdAt: at,
      updatedAt: at,
    }
    this.nextRun += 1
    this.runs.set(run.id, run)
    this.appendEvent({
      kind: 'run/queued',
      itemId,
      runId: run.id,
      botId: rawAssignee,
      payload: { actor: 'user:local', at, attempt: 1 },
    })
    return cloneRun(run)
  }

  async getRun(runId: string): Promise<Run | null> {
    const run = this.runs.get(runId)
    return run === undefined ? null : cloneRun(run)
  }

  async listRuns(request: RunQuery = {}): Promise<RunPage> {
    let rows = [...this.runs.values()]
    if (request.itemId !== undefined) rows = rows.filter(run => run.itemId === request.itemId)
    if (request.botId !== undefined) rows = rows.filter(run => run.botId === request.botId)
    if (request.status !== undefined) rows = rows.filter(run => run.status === request.status)
    rows.sort(compareRuns)
    const limit = request.limit ?? 100
    return { runs: rows.slice(0, limit).map(cloneRun) }
  }

  async events(request: RunEventQuery = {}): Promise<RunEventPage> {
    const since = request.since ?? 0
    const filtered = this.eventLog.filter(event =>
      event.seq > since
      && (request.itemId === undefined || event.itemId === request.itemId)
      && (request.botId === undefined || event.botId === request.botId)
      && (request.runId === undefined || event.runId === request.runId))
    const limit = request.limit ?? 100
    const page = filtered.slice(0, limit).map(event => ({ ...event, payload: { ...event.payload } }) as RunStoredEvent)
    const next = page.length < filtered.length
      ? (page[page.length - 1] as RunStoredEvent).seq
      : undefined
    return next === undefined ? { events: page } : { events: page, next }
  }

  async advanceRun(runId: string): Promise<Run> {
    const run = this.runs.get(runId)
    if (run === undefined) {
      throw new RemoteClientError('bot/run-not-found', `Run ${runId} not found`, { details: { runId } })
    }
    if (run.status === 'queued') return this.startRun(run)
    if (run.status === 'running') return this.succeedRun(run)
    return cloneRun(run)
  }

  private async startRun(run: Run): Promise<Run> {
    const at = this.now()
    const attempts = run.attempts + 1
    const sessionId = `matter-${run.id}-${String(attempts)}`
    const next: Run = { ...run, status: 'running', attempts, sessionId, updatedAt: at }
    this.runs.set(run.id, next)
    this.appendEvent({
      kind: 'run/started',
      itemId: run.itemId,
      runId: run.id,
      botId: run.botId,
      payload: { actor: `bot:${run.botId}`, at, attempt: attempts, sessionId },
    })
    const item = await this.items.get(run.itemId)
    if (item !== undefined && (item.status === 'todo' || item.status === 'backlog')) {
      await this.items.update(run.itemId, { status: 'in_progress', actor: `bot:${run.botId}` })
    }
    return cloneRun(next)
  }

  private async succeedRun(run: Run): Promise<Run> {
    const at = this.now()
    const sessionId = run.sessionId ?? `matter-${run.id}-${String(run.attempts)}`
    const evidence = [{ kind: 'session' as const, label: '会话记录', value: sessionId }]
    const summary = 'Mock run completed'
    const next: Run = { ...run, status: 'succeeded', sessionId, summary, evidence, updatedAt: at }
    this.runs.set(run.id, next)
    this.appendEvent({
      kind: 'run/succeeded',
      itemId: run.itemId,
      runId: run.id,
      botId: run.botId,
      payload: { actor: `bot:${run.botId}`, at, attempt: run.attempts, sessionId, summary, evidence },
    })
    const item = await this.items.get(run.itemId)
    if (item !== undefined && item.status === 'in_progress') {
      await this.items.update(run.itemId, { status: 'done', actor: `bot:${run.botId}` })
    }
    return cloneRun(next)
  }

  private appendEvent(event: Omit<RunStoredEvent, 'seq'>): void {
    this.eventLog.push({ ...event, seq: this.nextEventSeq } as RunStoredEvent)
    this.nextEventSeq += 1
  }
}

/**
 * Create an in-memory `MatterBotsClient` seeded with sample Bots and optional Runs.
 * State is isolated to the returned client.
 */
export function createMockBotsClient(seed?: MockBotsClientSeed): MockBotsClient {
  return new MemoryBotsClient(seed)
}

/** Optional seed data for a mock external client instance. */
export interface MockExternalClientSeed {
  /** Executors loaded into the in-memory store; defaults to two sample executors. */
  readonly executors?: readonly ExternalExecutor[]
  /** Tasks loaded into the in-memory store; defaults to none. */
  readonly tasks?: readonly ExternalTask[]
  /** Events loaded into the in-memory event log; defaults to none. */
  readonly events?: readonly ExternalStoredEvent[]
  /** Item client advanced when an external task completes; defaults to a sample mock client. */
  readonly items?: ItemClient
  /** Clock used for task and event timestamps; defaults to `Date.now`. */
  readonly now?: () => number
}

/** In-memory external client with deterministic task advancement for component tests. */
export interface MockExternalClient extends MatterExternalClient {
  /**
   * Advance one task deterministically: `dispatched → accepted → in_progress → completed`.
   * Terminal tasks are returned unchanged and completion moves an in-progress Item to `done`.
   */
  advanceTask(taskId: string): Promise<ExternalTask>
}

const TERMINAL_EXTERNAL_STATUSES: readonly ExternalTaskStatus[] = ['completed', 'rejected', 'failed', 'overdue']

function defaultSeedExternalExecutors(): ExternalExecutor[] {
  return [
    { id: 'EXT-1', name: '外部系统', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 },
    { id: 'EXT-2', name: '验收机器人', type: 'robot', owner: 'user:owner', createdAt: 2, updatedAt: 2 },
  ]
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function compareExternalExecutors(left: ExternalExecutor, right: ExternalExecutor): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id, undefined, { numeric: true })
}

function compareExternalTasksNewestFirst(left: ExternalTask, right: ExternalTask): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  return right.id.localeCompare(left.id, undefined, { numeric: true })
}

class MemoryExternalClient implements MockExternalClient {
  private readonly executors = new Map<string, ExternalExecutor>()
  private readonly tasks = new Map<string, ExternalTask>()
  private readonly eventLog: ExternalStoredEvent[]
  private readonly items: ItemClient
  private readonly now: () => number
  private nextEventSeq: number

  constructor(seed: MockExternalClientSeed = {}) {
    this.now = seed.now ?? Date.now
    this.items = seed.items ?? createMockItemClient()
    for (const executor of seed.executors ?? defaultSeedExternalExecutors()) {
      this.executors.set(executor.id, cloneJson(executor))
    }
    for (const task of seed.tasks ?? []) this.tasks.set(task.id, cloneJson(task))
    this.eventLog = (seed.events ?? []).map(event => cloneJson(event))
    this.nextEventSeq = this.eventLog.reduce((max, event) => Math.max(max, event.seq), 0) + 1
  }

  async listExecutors(): Promise<readonly ExternalExecutor[]> {
    return [...this.executors.values()]
      .sort(compareExternalExecutors)
      .map(executor => cloneJson(executor))
  }

  async getTask(taskId: string): Promise<ExternalTask | null> {
    const task = this.tasks.get(taskId)
    return task === undefined ? null : cloneJson(task)
  }

  async listTasks(request: ExternalTaskQuery = {}): Promise<ExternalTaskPage> {
    let rows = [...this.tasks.values()]
    if (request.itemId !== undefined) rows = rows.filter(task => task.itemId === request.itemId)
    if (request.executorId !== undefined) rows = rows.filter(task => task.executorId === request.executorId)
    if (request.status !== undefined) rows = rows.filter(task => task.status === request.status)
    rows.sort(compareExternalTasksNewestFirst)
    const limit = request.limit ?? 100
    return { tasks: rows.slice(0, limit).map(task => cloneJson(task)) }
  }

  async events(request: ExternalEventQuery = {}): Promise<ExternalEventPage> {
    const since = request.since ?? 0
    const filtered = this.eventLog.filter(event =>
      event.seq > since
      && (request.itemId === undefined || event.itemId === request.itemId)
      && (request.executorId === undefined || event.executorId === request.executorId)
      && (request.taskId === undefined || event.taskId === request.taskId))
    const limit = request.limit ?? 100
    const page = filtered.slice(0, limit).map(event => cloneJson(event))
    const next = page.length < filtered.length ? (page[page.length - 1] as ExternalStoredEvent).seq : undefined
    return next === undefined ? { events: page } : { events: page, next }
  }

  async advanceTask(taskId: string): Promise<ExternalTask> {
    const task = this.tasks.get(taskId)
    if (task === undefined) {
      throw new RemoteClientError('external/task-not-found', `External task ${taskId} not found`, { details: { taskId } })
    }
    if (TERMINAL_EXTERNAL_STATUSES.includes(task.status)) return cloneJson(task)
    const at = this.now()
    const actor = `external:${task.executorId}`
    const receiptSeq = task.lastReceiptSeq + 1
    if (task.status === 'dispatched') {
      const next: ExternalTask = { ...task, status: 'accepted', lastReceiptSeq: receiptSeq, updatedAt: at }
      this.tasks.set(task.id, next)
      this.appendEvent({
        kind: 'external/accepted',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: { actor, at, receiptSeq },
      })
      return cloneJson(next)
    }
    if (task.status === 'accepted') {
      const summary = 'Mock external task in progress'
      const next: ExternalTask = { ...task, status: 'in_progress', lastReceiptSeq: receiptSeq, summary, updatedAt: at }
      this.tasks.set(task.id, next)
      this.appendEvent({
        kind: 'external/progress',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: { actor, at, receiptSeq, summary },
      })
      return cloneJson(next)
    }
    const evidence: readonly EvidenceRef[] = [{ kind: 'text', label: '完成报告', value: 'mock://external/report' }]
    const summary = 'Mock external task completed'
    const next: ExternalTask = { ...task, status: 'completed', lastReceiptSeq: receiptSeq, summary, evidence, updatedAt: at }
    this.tasks.set(task.id, next)
    this.appendEvent({
      kind: 'external/completed',
      taskId: task.id,
      itemId: task.itemId,
      executorId: task.executorId,
      payload: { actor, at, receiptSeq, summary, evidence },
    })
    const item = await this.items.get(task.itemId)
    if (item !== undefined && item.status === 'in_progress') {
      await this.items.update(task.itemId, { status: 'done', actor })
    }
    return cloneJson(next)
  }

  private appendEvent(event: Omit<ExternalStoredEvent, 'seq'>): void {
    this.eventLog.push({ ...event, seq: this.nextEventSeq } as ExternalStoredEvent)
    this.nextEventSeq += 1
  }
}

/**
 * Create an in-memory `MatterExternalClient` seeded with sample executors and optional
 * tasks and events. State is isolated to the returned client.
 */
export function createMockExternalClient(seed?: MockExternalClientSeed): MockExternalClient {
  return new MemoryExternalClient(seed)
}
