/**
 * In-memory `ItemClient` implementation for the client shell, tests, and view
 * prototypes. Mirrors the remote client's Promise contract without transport.
 */
import type {
  AttachInput,
  CapabilityDescriptor,
  CreateInput,
  DetachInput,
  FieldDef,
  GetOptions,
  Item,
  ItemClient,
  ItemQuery,
  ItemStatus,
  ItemView,
  QueryResult,
  SetFieldsInput,
  UpdatePatch,
} from '../contract/index.ts'

/** Optional seed data for a mock client instance. */
export interface MockItemClientSeed {
  /** Items loaded into the in-memory store; defaults to three sample Items. */
  readonly items?: readonly Item[]
  /** Capability descriptors exposed by the client; defaults to all twelve built-ins. */
  readonly capabilities?: readonly CapabilityDescriptor[]
}

const STATUSES: readonly ItemStatus[] = ['open', 'in_progress', 'done', 'canceled']

const ALLOWED_TRANSITIONS: Readonly<Record<ItemStatus, readonly ItemStatus[]>> = {
  open: ['in_progress', 'canceled'],
  in_progress: ['done', 'canceled'],
  done: ['in_progress'],
  canceled: ['open'],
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
      capabilities: ['children', 'milestone', 'progress'],
      fields: {
        milestone: { title: 'M1', targetDate: '2026-01-15' },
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
      capabilities: ['acceptance'],
      fields: {
        acceptance: { criteria: ['demo:item runs'] },
      },
    },
    {
      id: 'ITM-3',
      title: 'Client shell',
      status: 'open',
      rev: 1,
      createdAt: 3,
      updatedAt: 3,
      parentId: 'ITM-1',
      capabilities: ['assignment'],
      fields: {
        assignment: { assignee: 'BOT-1' },
      },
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
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

function unknownFieldError(capabilityId: string, field: string): Error {
  return new Error(`field ${capabilityId}.${field} is not declared`)
}

function validateNumberField(
  capabilityId: string,
  field: string,
  definition: FieldDef,
  value: unknown,
): void {
  if (definition.type !== 'number') return
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`field ${capabilityId}.${field} must be a finite number`)
  }
  if (definition.min !== undefined && value < definition.min) {
    throw new Error(`field ${capabilityId}.${field} must be >= ${String(definition.min)}`)
  }
  if (definition.max !== undefined && value > definition.max) {
    throw new Error(`field ${capabilityId}.${field} must be <= ${String(definition.max)}`)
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
      else if (definition.required === true) throw new Error(`field ${capabilityId}.${field} is required`)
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

class MemoryItemClient implements ItemClient {
  private readonly items = new Map<string, Item>()
  private readonly descriptors = new Map<string, CapabilityDescriptor>()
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
      return true
    })
    matching.sort(compareItems)
    if (query.limit !== undefined) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 500) {
        throw new Error('limit must be an integer between 1 and 500')
      }
      matching = matching.slice(0, query.limit)
    }
    const include = query.include ?? []
    return { items: matching.map(item => this.viewOf(item, include)) }
  }

  async create(input: CreateInput): Promise<Item> {
    this.checkTitle(input.title)
    const status: ItemStatus = input.status ?? 'open'
    if (!isStatus(status)) throw new Error(`unknown status ${String(status)}`)
    const parentId = input.parentId ?? null
    if (parentId !== null && !this.items.has(parentId)) {
      throw new Error(`parent Item ${parentId} does not exist`)
    }

    const capabilities: string[] = []
    for (const capabilityId of input.capabilities ?? []) {
      if (!capabilities.includes(capabilityId)) capabilities.push(capabilityId)
    }
    for (const capabilityId of capabilities) {
      if (!this.descriptors.has(capabilityId)) throw new Error(`unknown capability ${capabilityId}`)
    }
    for (const capabilityId of capabilities) {
      const descriptor = this.descriptors.get(capabilityId)
      for (const dependency of descriptor?.dependsOn ?? []) {
        if (!capabilities.includes(dependency)) {
          throw new Error(`capability ${capabilityId} requires ${dependency}`)
        }
      }
    }

    const inputFields = input.fields ?? {}
    for (const key of Object.keys(inputFields)) {
      if (!capabilities.includes(key)) throw new Error(`capability ${key} is not attached`)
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
    return cloneItem(item)
  }

  async update(id: string, patch: UpdatePatch): Promise<Item> {
    const item = this.items.get(id)
    if (item === undefined) throw new Error(`Item ${id} not found`)
    if (patch.expectedRev !== undefined && patch.expectedRev !== item.rev) {
      throw new Error(`Item ${id} revision conflict`)
    }

    let title = item.title
    if (patch.title !== undefined) {
      this.checkTitle(patch.title)
      title = patch.title
    }
    let status = item.status
    if (patch.status !== undefined && patch.status !== item.status) {
      if (!isStatus(patch.status)) throw new Error(`unknown status ${String(patch.status)}`)
      if (!ALLOWED_TRANSITIONS[item.status].includes(patch.status)) {
        throw new Error(`invalid status transition ${item.status} -> ${patch.status}`)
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
    if (item === undefined) throw new Error(`Item ${id} not found`)
    const descriptor = this.descriptors.get(capabilityId)
    if (descriptor === undefined) throw new Error(`unknown capability ${capabilityId}`)
    if (item.capabilities.includes(capabilityId)) throw new Error(`capability ${capabilityId} already attached`)
    for (const dependency of descriptor.dependsOn ?? []) {
      if (!item.capabilities.includes(dependency)) {
        throw new Error(`capability ${capabilityId} requires ${dependency}`)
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
    if (item === undefined) throw new Error(`Item ${id} not found`)
    if (!item.capabilities.includes(capabilityId)) throw new Error(`capability ${capabilityId} not attached`)
    const usedBy = item.capabilities.filter(attachedId => {
      if (attachedId === capabilityId) return false
      return this.descriptors.get(attachedId)?.dependsOn?.includes(capabilityId) === true
    })
    if (usedBy.length > 0) throw new Error(`capability ${capabilityId} is required by ${usedBy.join(', ')}`)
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
    if (item === undefined) throw new Error(`Item ${id} not found`)
    if (!item.capabilities.includes(capabilityId)) throw new Error(`capability ${capabilityId} not attached`)
    const descriptor = this.descriptors.get(capabilityId)
    if (descriptor === undefined) throw new Error(`unknown capability ${capabilityId}`)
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
    if (item === undefined) throw new Error(`Item ${id} not found`)
    if (!item.capabilities.includes(capabilityId)) throw new Error(`capability ${capabilityId} not attached`)
    if (!DERIVABLE_CAPABILITIES.has(capabilityId)) {
      throw new Error(`capability ${capabilityId} has no derive`)
    }
    return this.deriveValue(item, capabilityId)
  }

  async capabilities(): Promise<readonly CapabilityDescriptor[]> {
    return [...this.descriptors.values()].map(cloneDescriptor)
  }

  private checkTitle(title: unknown): void {
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new Error('title must be a non-empty string')
    }
    if (title.length > 500) throw new Error('title must be at most 500 characters')
  }

  private checkParent(id: string, parentId: string): void {
    if (!this.items.has(parentId)) throw new Error(`parent Item ${parentId} does not exist`)
    const seen = new Set<string>()
    let cursor: string | null = parentId
    while (cursor !== null) {
      if (cursor === id) throw new Error(`parent ${parentId} would create a cycle`)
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
