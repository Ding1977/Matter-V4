import { describe, expect, it } from 'vitest'
import {
  BUILTIN_CAPABILITIES,
  CapabilityRegistry,
  EventBus,
  ITEM_ERROR_CODES,
  ITEM_EVENT_KINDS,
  ItemError,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type AttachInput,
  type CapabilityDescriptor,
  type CreateInput,
  type DetachInput,
  type Item,
  type ItemErrorCode,
  type ItemErrorDetailMap,
  type ItemEventKind,
  type ItemQuery,
  type ItemView,
  type QueryResult,
  type SetFieldsInput,
  type UpdatePatch,
} from '../src/index.ts'

function assertJsonSafe(value: unknown, path = '$'): void {
  if (value === null) return
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return
  if (typeof value === 'function') throw new Error(`${path} contains a function`)
  if (typeof value !== 'object') throw new Error(`${path} contains unsupported ${typeof value}`)
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertJsonSafe(entry, `${path}[${index}]`))
    return
  }
  if (value instanceof Date) throw new Error(`${path} contains a Date`)
  if (value instanceof Map) throw new Error(`${path} contains a Map`)
  if (value instanceof Set) throw new Error(`${path} contains a Set`)
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) throw new Error(`${path} is not a plain object`)
  for (const [key, entry] of Object.entries(value)) assertJsonSafe(entry, `${path}.${key}`)
}

function jsonRoundTrip<T>(value: T): T {
  assertJsonSafe(value)
  const roundTripped = JSON.parse(JSON.stringify(value)) as T
  assertJsonSafe(roundTripped)
  return roundTripped
}

const ITEM: Item = {
  id: 'ITM-1',
  title: 'Ship the Item kernel',
  status: 'in_progress',
  rev: 3,
  createdAt: 1000,
  updatedAt: 2000,
  parentId: 'ITM-0',
  capabilities: ['children', 'cycle', 'acceptance'],
  fields: {
    cycle: { start: '2026-01-01', end: '2026-01-31' },
    acceptance: { criteria: ['tests pass', 'docs updated'] },
    custom: { nested: { ratio: 0.5, flags: [true, null], note: 'ok' } },
  },
}

const ITEM_VIEW: ItemView = {
  ...ITEM,
  derived: { progress: { done: 1, total: 2, ratio: 0.5 } },
}

const ITEM_QUERY: ItemQuery = {
  parentId: null,
  status: ['open', 'done'],
  capability: ['children'],
  where: [{ path: 'cycle.start', op: 'gte', value: '2026-01-01' }],
  orderBy: [{ path: 'createdAt', dir: 'desc' }],
  include: ['progress'],
  limit: 50,
  cursor: 'abc',
}

const DETAIL_SHAPES: { [K in ItemErrorCode]: ItemErrorDetailMap[K] } = {
  'item/not-found': { itemId: 'ITM-1' },
  'item/invalid': { reason: 'empty' },
  'item/conflict': { itemId: 'ITM-1', rev: 1 },
  'item/transition-invalid': { itemId: 'ITM-1', from: 'open', to: 'done' },
  'item/cycle': { itemId: 'ITM-1', parentId: 'ITM-2' },
  'item/parent-not-found': { parentId: 'ITM-9' },
  'item/field-unknown': { capabilityId: 'cycle', field: 'nope' },
  'item/field-invalid': { capabilityId: 'cycle', field: 'start', reason: 'bad date' },
  'item/field-required': { capabilityId: 'cycle', field: 'start' },
  'capability/unknown': { capabilityId: 'missing' },
  'capability/duplicate': { capabilityId: 'cycle' },
  'capability/invalid': { reason: 'bad id' },
  'capability/dependency-missing': { capabilityId: 'progress', missing: ['children'] },
  'capability/already-attached': { itemId: 'ITM-1', capabilityId: 'cycle' },
  'capability/not-attached': { itemId: 'ITM-1', capabilityId: 'cycle' },
  'capability/in-use': { capabilityId: 'children', usedBy: ['progress'] },
  'capability/no-derive': { capabilityId: 'cycle' },
  'capability/derive-failed': { itemId: 'ITM-1', capabilityId: 'progress', reason: 'boom' },
}

function detailOf<K extends ItemErrorCode>(code: K): ItemErrorDetailMap[K] {
  return DETAIL_SHAPES[code]
}

function setup() {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry({ attachedItemIds: id => store.attachedItemIds(id) })
  registerBuiltinCapabilities(registry)
  const bus = new EventBus()
  const service = new ItemService({ store, registry, events: bus, now: () => 100 })
  return { store, registry, bus, service }
}

describe('jsonRoundTrip', () => {
  it('round-trips plain JSON values', () => {
    const value = {
      text: 'ok',
      count: 2,
      flag: true,
      nothing: null,
      list: [1, 'two', false, null, { nested: 'yes' }],
    }
    expect(jsonRoundTrip(value)).toEqual(value)
  })

  it('rejects functions, Date, Map, Set, and class instances', () => {
    class Box {
      value = 1
    }
    expect(() => jsonRoundTrip({ fn: () => 1 })).toThrow(/function/)
    expect(() => jsonRoundTrip({ at: new Date(0) })).toThrow(/Date/)
    expect(() => jsonRoundTrip({ map: new Map() })).toThrow(/Map/)
    expect(() => jsonRoundTrip({ set: new Set() })).toThrow(/Set/)
    expect(() => jsonRoundTrip({ box: new Box() })).toThrow(/plain object/)
    expect(() => jsonRoundTrip([new Date(0)])).toThrow(/Date/)
  })
})

describe('public contract JSON safety', () => {
  it('round-trips a complete Item', () => {
    expect(jsonRoundTrip(ITEM)).toEqual(ITEM)
  })

  it('round-trips an ItemView with derived progress', () => {
    expect(jsonRoundTrip(ITEM_VIEW)).toEqual(ITEM_VIEW)
  })

  it('serializes builtin capability descriptors without derive', () => {
    const descriptors = BUILTIN_CAPABILITIES.map(capability => {
      const raw = JSON.parse(JSON.stringify(capability)) as CapabilityDescriptor
      const serialized = jsonRoundTrip(raw)
      expect('derive' in serialized).toBe(false)
      expect(serialized.id).toBe(capability.id)
      expect(serialized.label).toBe(capability.label)
      expect(serialized.version).toBe(capability.version)
      expect(serialized.fields).toEqual(capability.fields)
      if (capability.description !== undefined) {
        expect(serialized.description).toBe(capability.description)
      }
      if (capability.dependsOn !== undefined) {
        expect(serialized.dependsOn).toEqual(capability.dependsOn)
      } else {
        expect('dependsOn' in serialized).toBe(false)
      }
      return serialized
    })

    const cycle = descriptors.find(descriptor => descriptor.id === 'cycle')
    const milestone = descriptors.find(descriptor => descriptor.id === 'milestone')
    const phase = descriptors.find(descriptor => descriptor.id === 'phase')
    const acceptance = descriptors.find(descriptor => descriptor.id === 'acceptance')
    expect(cycle?.fields.start?.type).toBe('date')
    expect(cycle?.fields.end?.type).toBe('date')
    expect(milestone?.fields.targetDate?.type).toBe('date')
    expect(milestone?.fields.title?.type).toBe('string')
    expect(phase?.fields.start?.type).toBe('date')
    expect(acceptance?.fields.criteria?.type).toBe('string[]')
  })

  it('round-trips a full ItemQuery', () => {
    expect(jsonRoundTrip(ITEM_QUERY)).toEqual(ITEM_QUERY)
  })

  it('round-trips a QueryResult with a next cursor', () => {
    const result: QueryResult = { items: [ITEM_VIEW], next: 'cursor-1' }
    expect(jsonRoundTrip(result)).toEqual(result)
  })

  it('round-trips all write inputs', () => {
    const createInput: CreateInput = {
      title: 'New Item',
      status: 'open',
      parentId: null,
      capabilities: ['children', 'cycle'],
      fields: {
        cycle: { start: '2026-01-01', end: '2026-01-31' },
        meta: { nested: { tags: ['a', 'b'], count: 2 } },
      },
      actor: 'user:1',
      requestId: 'req-1',
    }
    const updatePatch: UpdatePatch = {
      title: 'Renamed',
      status: 'in_progress',
      parentId: 'ITM-1',
      expectedRev: 2,
      actor: 'bot:1',
    }
    const attachInput: AttachInput = {
      values: { start: '2026-01-01', nested: { enabled: true } },
      actor: 'user:1',
    }
    const setFieldsInput: SetFieldsInput = {
      values: { criteria: ['one', 'two'], note: 'done' },
      actor: 'user:1',
    }
    const detachInput: DetachInput = { actor: 'system' }

    expect(jsonRoundTrip(createInput)).toEqual(createInput)
    expect(jsonRoundTrip(updatePatch)).toEqual(updatePatch)
    expect(jsonRoundTrip(attachInput)).toEqual(attachInput)
    expect(jsonRoundTrip(setFieldsInput)).toEqual(setFieldsInput)
    expect(jsonRoundTrip(detachInput)).toEqual(detachInput)
  })

  it('round-trips details for all 18 error codes', () => {
    expect(ITEM_ERROR_CODES).toHaveLength(18)
    const codes: string[] = []
    for (const code of ITEM_ERROR_CODES) {
      const shape = new ItemError(code, detailOf(code)).toJSON()
      const roundTripped = jsonRoundTrip(shape)
      expect(roundTripped).toEqual(shape)
      expect(roundTripped.code).toBe(code)
      expect(typeof roundTripped.message).toBe('string')
      expect(roundTripped.details).toEqual(DETAIL_SHAPES[code])
      codes.push(roundTripped.code)
    }
    expect(codes.sort()).toEqual([...ITEM_ERROR_CODES].sort())
  })

  it('round-trips all four event payloads produced by real operations', () => {
    const { bus, service } = setup()
    const events: { kind: ItemEventKind; payload: unknown }[] = []
    bus.on('item/created', payload => events.push({ kind: 'item/created', payload }))
    bus.on('item/updated', payload => events.push({ kind: 'item/updated', payload }))
    bus.on('capability/attached', payload => events.push({ kind: 'capability/attached', payload }))
    bus.on('capability/detached', payload => events.push({ kind: 'capability/detached', payload }))

    const item = service.create({
      title: 'Task',
      capabilities: ['children'],
      actor: 'user:1',
    })
    service.attach(item.id, 'cycle', {
      values: { start: '2026-01-01', end: '2026-01-31' },
      actor: 'user:1',
    })
    service.update(item.id, { title: 'Renamed', actor: 'user:2' })
    service.detach(item.id, 'cycle', { actor: 'user:2' })

    expect(events).toHaveLength(4)
    expect([...new Set(events.map(event => event.kind))].sort()).toEqual([...ITEM_EVENT_KINDS].sort())
    for (const event of events) {
      const roundTripped = jsonRoundTrip(event.payload) as Record<string, unknown>
      expect(roundTripped).toEqual(event.payload)
      expect(typeof roundTripped.actor).toBe('string')
      expect(typeof roundTripped.at).toBe('number')
    }
  })

  it('round-trips the progress derive result', () => {
    const { service } = setup()
    const parent = service.create({
      title: 'Parent',
      capabilities: ['children', 'progress'],
      actor: 'user:1',
    })
    service.create({ title: 'Done child', parentId: parent.id, status: 'done', actor: 'user:1' })
    service.create({ title: 'Open child', parentId: parent.id, actor: 'user:1' })

    const derived = service.derive(parent.id, 'progress')
    expect(derived).toEqual({ done: 1, total: 2, ratio: 0.5 })
    expect(jsonRoundTrip(derived)).toEqual(derived)
  })
})
