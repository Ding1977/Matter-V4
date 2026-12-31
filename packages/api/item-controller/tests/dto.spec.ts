import { describe, expect, it } from 'vitest'
import type {
  AnswerRequest,
  AttachRequest,
  CapabilityDescriptor,
  CreateItemRequest,
  DetachRequest,
  EventPage,
  EventQuery,
  GetOptions,
  Item,
  ItemEventFrame,
  ItemQuery,
  ItemView,
  OrderKey,
  QueryResult,
  SetFieldsRequest,
  StoredEvent,
  UpdateItemRequest,
} from '../src/index.ts'

type Assert<T extends true> = T
type _AnswerRequestHasNoActor = Assert<'actor' extends keyof AnswerRequest ? false : true>
type _CreateRequestHasNoActor = Assert<'actor' extends keyof CreateItemRequest ? false : true>
type _UpdateRequestHasNoActor = Assert<'actor' extends keyof UpdateItemRequest ? false : true>
type _AttachRequestHasNoActor = Assert<'actor' extends keyof AttachRequest ? false : true>
type _DetachRequestHasNoActor = Assert<'actor' extends keyof DetachRequest ? false : true>
type _SetFieldsRequestHasNoActor = Assert<'actor' extends keyof SetFieldsRequest ? false : true>

function assertJsonSafe(value: unknown, path: string): void {
  if (value === null) return
  if (typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    expect(Number.isFinite(value), `${path} must be a finite number`).toBe(true)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertJsonSafe(entry, `${path}[${String(index)}]`))
    return
  }
  expect(typeof value, `${path} must be an object`).toBe('object')
  const prototype: unknown = Object.getPrototypeOf(value)
  expect(prototype === Object.prototype || prototype === null, `${path} must be a plain object`).toBe(true)
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    assertJsonSafe(entry, `${path}.${key}`)
  }
}

const item: Item = {
  id: 'ITM-1',
  title: '开一家店',
  status: 'open',
  rev: 1,
  createdAt: 1_767_200_000_000,
  updatedAt: 1_767_200_000_500,
  parentId: null,
  capabilities: ['cycle'],
  fields: {
    cycle: { start: '2026-01-01', budget: 120, urgent: true, note: null, tags: ['a', 'b'], meta: { by: 'user:owner' } },
  },
}

const view: ItemView = {
  ...item,
  derived: { progress: 0.5, nextStep: { label: 'review', done: false } },
}

const query: ItemQuery = {
  parentId: null,
  status: ['open', 'in_progress'],
  capability: ['cycle'],
  where: [{ path: 'cycle.budget', op: 'gte', value: 100 }],
  orderBy: [{ path: 'createdAt', dir: 'asc' }],
  include: ['progress'],
  limit: 10,
  cursor: 'cursor-1',
}

const descriptor: CapabilityDescriptor = {
  id: 'cycle',
  label: 'Cycle',
  description: 'Time-boxed execution cycle.',
  fields: {
    start: { type: 'date', required: true },
    stage: { type: 'enum', enum: ['draft', 'active'], default: 'draft' },
    budget: { type: 'number' },
    owner: { type: 'ref', ref: 'member' },
    notes: { type: 'string[]' },
    payload: { type: 'object' },
  },
  dependsOn: ['parent'],
  version: 1,
}

const createRequest: CreateItemRequest = {
  title: '开一家店',
  status: 'open',
  parentId: null,
  capabilities: ['cycle'],
  fields: { cycle: { start: '2026-01-01' } },
  requestId: 'req-1',
}

const updateRequest: UpdateItemRequest = {
  title: '开一家店（改）',
  status: 'in_progress',
  parentId: null,
  expectedRev: 1,
}

const attachRequest: AttachRequest = { values: { start: '2026-01-01' } }
const detachRequest: DetachRequest = {}
const setFieldsRequest: SetFieldsRequest = { values: { start: '2026-02-01' } }
const answerRequest: AnswerRequest = { answer: 'approve' }
const eventQuery: EventQuery = { itemId: item.id, since: 1, limit: 50 }
const getOptions: GetOptions = { include: ['progress'] }
const result: QueryResult = { items: [view], next: 'cursor-2' }
const orderKeys: readonly OrderKey[] = [{ path: 'cycle.start', dir: 'desc' }]

const createdFrame: ItemEventFrame = {
  seq: 1,
  type: 'item/created',
  itemId: item.id,
  payload: { item, actor: 'user:owner', at: 1000, requestId: 'req-1' },
}
const updatedFrame: ItemEventFrame = {
  seq: 2,
  type: 'item/updated',
  itemId: item.id,
  payload: { item, changed: ['title'], actor: 'user:owner', at: 1001 },
}
const attachedFrame: ItemEventFrame = {
  seq: 3,
  type: 'capability/attached',
  itemId: item.id,
  payload: { itemId: item.id, capabilityId: 'cycle', actor: 'user:owner', at: 1002 },
}
const detachedFrame: ItemEventFrame = {
  seq: 4,
  type: 'capability/detached',
  itemId: item.id,
  payload: { itemId: item.id, capabilityId: 'cycle', actor: 'user:owner', at: 1003 },
}

const storedCreated: StoredEvent = {
  seq: 1,
  kind: 'item/created',
  itemId: item.id,
  payload: { item, actor: 'user:owner', at: 1000, requestId: 'req-1' },
}
const storedUpdated: StoredEvent = {
  seq: 2,
  kind: 'item/updated',
  itemId: item.id,
  payload: { item, changed: ['fields.decision'], actor: 'user:owner', at: 1001 },
}
const storedAttached: StoredEvent = {
  seq: 3,
  kind: 'capability/attached',
  itemId: item.id,
  payload: { itemId: item.id, capabilityId: 'cycle', actor: 'user:owner', at: 1002 },
}
const storedDetached: StoredEvent = {
  seq: 4,
  kind: 'capability/detached',
  itemId: item.id,
  payload: { itemId: item.id, capabilityId: 'cycle', actor: 'user:owner', at: 1003 },
}
const eventPage: EventPage = {
  events: [storedCreated, storedUpdated, storedAttached, storedDetached],
  next: 4,
}

const fixtures: readonly (readonly [string, unknown])[] = [
  ['Item', item],
  ['ItemView', view],
  ['ItemQuery', query],
  ['CapabilityDescriptor', descriptor],
  ['CreateItemRequest', createRequest],
  ['UpdateItemRequest', updateRequest],
  ['AttachRequest', attachRequest],
  ['DetachRequest', detachRequest],
  ['SetFieldsRequest', setFieldsRequest],
  ['AnswerRequest', answerRequest],
  ['EventQuery', eventQuery],
  ['GetOptions', getOptions],
  ['QueryResult', result],
  ['OrderKey', orderKeys],
  ['ItemEventFrame item/created', createdFrame],
  ['ItemEventFrame item/updated', updatedFrame],
  ['ItemEventFrame capability/attached', attachedFrame],
  ['ItemEventFrame capability/detached', detachedFrame],
  ['StoredEvent item/created', storedCreated],
  ['StoredEvent item/updated', storedUpdated],
  ['StoredEvent capability/attached', storedAttached],
  ['StoredEvent capability/detached', storedDetached],
  ['EventPage', eventPage],
]

describe('wire DTOs', () => {
  it('round-trip every wire shape through JSON without losing data', () => {
    for (const [name, value] of fixtures) {
      const roundTrip: unknown = JSON.parse(JSON.stringify(value))
      expect(roundTrip, name).toEqual(value)
      assertJsonSafe(value, name)
    }
  })

  it('keeps capability descriptors free of derive functions', () => {
    expect('derive' in descriptor).toBe(false)
    expect(Object.keys(descriptor)).toEqual(['id', 'label', 'description', 'fields', 'dependsOn', 'version'])
    assertJsonSafe(descriptor, 'CapabilityDescriptor')
  })

  it('carries the event kind as type on event frames', () => {
    for (const frame of [createdFrame, updatedFrame, attachedFrame, detachedFrame]) {
      expect(frame).toHaveProperty('type')
      expect(frame).not.toHaveProperty('kind')
      expect(frame.payload.actor).toBe('user:owner')
    }
  })

  it('keeps kind and seq on stored events in an events page', () => {
    expect(eventPage.next).toBe(4)
    for (const event of eventPage.events) {
      expect(event).toHaveProperty('kind')
      expect(event).toHaveProperty('seq')
      expect(event.payload.actor).toBe('user:owner')
    }
  })
})
