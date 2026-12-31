import { describe, expect, it } from 'vitest'
import { isItemError } from '../src/errors.ts'
import type { FieldPredicate } from '../src/query.ts'
import { MemoryItemStore, type NewEvent, type StoredEvent } from '../src/store.ts'
import type { Item } from '../src/types.ts'

function makeItem(id: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    title: id,
    status: 'open',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: [],
    fields: {},
    ...overrides,
  }
}

function makeEvent(itemId: string, kind: NewEvent['kind'] = 'item/created'): NewEvent {
  if (kind === 'item/created') {
    return {
      kind,
      itemId,
      payload: { item: makeItem(itemId), actor: 'system', at: 1 },
    }
  }
  if (kind === 'item/updated') {
    return {
      kind,
      itemId,
      payload: { item: makeItem(itemId), changed: ['title'], actor: 'system', at: 1 },
    }
  }
  return {
    kind,
    itemId,
    payload: { itemId, capabilityId: 'cycle', actor: 'system', at: 1 },
  }
}

function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

function seed(): MemoryItemStore {
  const store = new MemoryItemStore()
  store.insert(makeItem('ITM-1', { createdAt: 10, title: 'a' }), [makeEvent('ITM-1')])
  store.insert(makeItem('ITM-2', { createdAt: 20, title: 'b', parentId: 'ITM-1', status: 'in_progress', capabilities: ['cycle'] }), [makeEvent('ITM-2')])
  store.insert(makeItem('ITM-3', { createdAt: 30, title: 'c', status: 'done', capabilities: ['cycle', 'progress'] }), [makeEvent('ITM-3')])
  store.insert(
    makeItem('ITM-4', {
      createdAt: 40,
      title: 'd',
      fields: { cycle: { start: '2026-01-01', count: 5, tags: ['x', 'y'], label: 'alpha' } },
    }),
    [makeEvent('ITM-4')],
  )
  return store
}

describe('MemoryItemStore', () => {
  it('inserts and gets an Item', () => {
    const store = new MemoryItemStore()
    const item = makeItem('ITM-1')
    store.insert(item, [])
    expect(store.get('ITM-1')).toEqual(item)
    expect(store.get('missing')).toBeUndefined()
  })

  it('overwrites an existing Item on insert', () => {
    const store = new MemoryItemStore()
    store.insert(makeItem('ITM-1', { title: 'old' }), [])
    store.insert(makeItem('ITM-1', { title: 'new', rev: 2 }), [])
    expect(store.get('ITM-1')?.title).toBe('new')
  })

  it('updates an existing Item on put when rev advances', () => {
    const store = new MemoryItemStore()
    store.insert(makeItem('ITM-1', { rev: 1 }), [])
    const updated = makeItem('ITM-1', { rev: 2, title: 'updated' })
    store.put(updated, [makeEvent('ITM-1', 'item/updated')])
    expect(store.get('ITM-1')?.title).toBe('updated')
    expect(store.readEvents().events).toHaveLength(1)
  })

  it('rejects put when rev does not advance and appends no events', () => {
    const store = new MemoryItemStore()
    store.insert(makeItem('ITM-1', { rev: 2 }), [])
    for (const rev of [1, 2]) {
      const { code, details } = codeOf(() => store.put(makeItem('ITM-1', { rev }), [makeEvent('ITM-1', 'item/updated')]))
      expect(code).toBe('item/conflict')
      expect(details).toEqual({ itemId: 'ITM-1', rev: 2 })
    }
    expect(store.readEvents().events).toHaveLength(0)
  })

  it('filters by parentId null and concrete parent', () => {
    const store = seed()
    expect(store.query({ parentId: null }).items.map(i => i.id)).toEqual(['ITM-1', 'ITM-3', 'ITM-4'])
    expect(store.query({ parentId: 'ITM-1' }).items.map(i => i.id)).toEqual(['ITM-2'])
    expect(store.query().items).toHaveLength(4)
  })

  it('filters by status single and array', () => {
    const store = seed()
    expect(store.query({ status: 'done' }).items.map(i => i.id)).toEqual(['ITM-3'])
    expect(store.query({ status: ['open', 'in_progress'] }).items.map(i => i.id)).toEqual(['ITM-1', 'ITM-2', 'ITM-4'])
  })

  it('filters by capability single and array requiring all', () => {
    const store = seed()
    expect(store.query({ capability: 'cycle' }).items.map(i => i.id)).toEqual(['ITM-2', 'ITM-3'])
    expect(store.query({ capability: ['cycle', 'progress'] }).items.map(i => i.id)).toEqual(['ITM-3'])
  })

  it('applies every where operator', () => {
    const store = seed()
    const idsFor = (where: readonly FieldPredicate[]) =>
      store.query({ where }).items.map(i => i.id)

    expect(idsFor([{ path: 'status', op: 'eq', value: 'done' }])).toEqual(['ITM-3'])
    expect(idsFor([{ path: 'status', op: 'ne', value: 'done' }])).toEqual(['ITM-1', 'ITM-2', 'ITM-4'])
    expect(idsFor([{ path: 'cycle.count', op: 'gt', value: 4 }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.count', op: 'gte', value: 5 }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.count', op: 'lt', value: 5 }])).toEqual([])
    expect(idsFor([{ path: 'cycle.count', op: 'lte', value: 5 }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'status', op: 'in', value: ['open', 'done'] }]).length).toBe(3)
    expect(idsFor([{ path: 'cycle.tags', op: 'contains', value: 'x' }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.label', op: 'contains', value: 'lph' }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.count', op: 'gt', value: '4' }])).toEqual([])
    expect(idsFor([{ path: 'cycle.label', op: 'lt', value: 'beta' }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.label', op: 'gt', value: 'alpha' }])).toEqual([])
    expect(idsFor([{ path: 'cycle.label', op: 'gte', value: 'alpha' }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.label', op: 'lte', value: 'alpha' }])).toEqual(['ITM-4'])
    expect(idsFor([{ path: 'cycle.count', op: 'contains', value: 5 }])).toEqual([])
  })

  it('treats unsupported predicate operators as non-matching', () => {
    const store = seed()
    expect(store.query({ where: [{ path: 'status', op: 'like' as never, value: 'd' }] }).items).toEqual([])
  })

  it('treats paths without a dot as missing', () => {
    const store = seed()
    expect(store.query({ where: [{ path: 'nodot', op: 'ne', value: 'x' }] }).items.map(i => i.id))
      .toEqual(['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4'])
  })

  it('defaults to createdAt ascending with id tie-break', () => {
    const store = new MemoryItemStore()
    store.insert(makeItem('ITM-2', { createdAt: 10 }), [])
    store.insert(makeItem('ITM-1', { createdAt: 10 }), [])
    store.insert(makeItem('ITM-3', { createdAt: 5 }), [])
    expect(store.query().items.map(i => i.id)).toEqual(['ITM-3', 'ITM-1', 'ITM-2'])
  })

  it('sorts by built-in and field paths ascending and descending', () => {
    const store = seed()
    expect(store.query({ orderBy: [{ path: 'title', dir: 'desc' }] }).items.map(i => i.id)).toEqual(['ITM-4', 'ITM-3', 'ITM-2', 'ITM-1'])
    expect(store.query({ orderBy: [{ path: 'cycle.count', dir: 'asc' }] }).items.map(i => i.id)).toEqual(['ITM-4', 'ITM-1', 'ITM-2', 'ITM-3'])
    expect(store.query({ orderBy: [{ path: 'cycle.count', dir: 'desc' }] }).items.map(i => i.id)).toEqual(['ITM-4', 'ITM-1', 'ITM-2', 'ITM-3'])
  })

  it('pages with cursor and assembles complete result across pages', () => {
    const store = seed()
    const first = store.query({ limit: 2 })
    expect(first.items.map(i => i.id)).toEqual(['ITM-1', 'ITM-2'])
    expect(first.next).toBeTypeOf('string')
    const second = store.query({ limit: 2, cursor: first.next })
    expect(second.items.map(i => i.id)).toEqual(['ITM-3', 'ITM-4'])
    expect(second.next).toBeUndefined()
    expect([...first.items, ...second.items].map(i => i.id)).toEqual(['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4'])
  })

  it('pages stably with custom orderBy and ties', () => {
    const store = new MemoryItemStore()
    for (const id of ['ITM-3', 'ITM-1', 'ITM-2']) store.insert(makeItem(id, { status: 'open' }), [])
    const first = store.query({ orderBy: [{ path: 'status', dir: 'desc' }], limit: 2 })
    expect(first.items.map(i => i.id)).toEqual(['ITM-1', 'ITM-2'])
    const second = store.query({ orderBy: [{ path: 'status', dir: 'desc' }], limit: 2, cursor: first.next })
    expect(second.items.map(i => i.id)).toEqual(['ITM-3'])
    expect(second.next).toBeUndefined()
  })

  it('pages with a cursor containing boolean sort values', () => {
    const store = new MemoryItemStore()
    store.insert(makeItem('ITM-1', { fields: { flag: { on: true } } }), [])
    store.insert(makeItem('ITM-2', { fields: { flag: { on: false } } }), [])
    const orderBy = [{ path: 'flag.on', dir: 'asc' as const }]
    const first = store.query({ orderBy, limit: 1 })
    expect(first.items.map(i => i.id)).toEqual(['ITM-2'])
    expect(first.next).toBeTypeOf('string')
    const second = store.query({ orderBy, limit: 1, cursor: first.next })
    expect(second.items.map(i => i.id)).toEqual(['ITM-1'])
    expect(second.next).toBeUndefined()
  })

  it('rejects invalid cursors with item/invalid', () => {
    const store = seed()
    const badCursors = [
      '%%%not-base64%%%',
      Buffer.from('not json', 'utf8').toString('base64url'),
      Buffer.from(JSON.stringify({ a: 1 }), 'utf8').toString('base64url'),
      Buffer.from(JSON.stringify([10]), 'utf8').toString('base64url'),
      Buffer.from(JSON.stringify([10, 1]), 'utf8').toString('base64url'),
      Buffer.from(JSON.stringify([{}, 'ITM-1']), 'utf8').toString('base64url'),
    ]
    for (const cursor of badCursors) {
      const { code, details } = codeOf(() => store.query({ cursor }))
      expect(code).toBe('item/invalid')
      expect(details).toMatchObject({ field: 'cursor' })
    }
  })

  it('rejects invalid limits with item/invalid', () => {
    const store = seed()
    for (const limit of [0, -1, 1.5, 501]) {
      const queryResult = codeOf(() => store.query({ limit }))
      expect(queryResult.code).toBe('item/invalid')
      expect(queryResult.details).toMatchObject({ field: 'limit' })
      const eventsResult = codeOf(() => store.readEvents({ limit }))
      expect(eventsResult.code).toBe('item/invalid')
      expect(eventsResult.details).toMatchObject({ field: 'limit' })
    }
  })

  it('reads events with since, limit, itemId, and next', () => {
    const store = new MemoryItemStore()
    store.insert(makeItem('ITM-1'), [makeEvent('ITM-1'), makeEvent('ITM-1', 'item/updated')])
    store.insert(makeItem('ITM-2'), [makeEvent('ITM-2')])

    const all = store.readEvents()
    expect(all.events.map((e: StoredEvent) => e.seq)).toEqual([1, 2, 3])
    expect(all.next).toBeUndefined()

    const after = store.readEvents({ since: 1 })
    expect(after.events.map(e => e.seq)).toEqual([2, 3])

    const page = store.readEvents({ limit: 2 })
    expect(page.events.map(e => e.seq)).toEqual([1, 2])
    expect(page.next).toBe(2)
    const rest = store.readEvents({ since: page.next, limit: 2 })
    expect(rest.events.map(e => e.seq)).toEqual([3])
    expect(rest.next).toBeUndefined()

    const byItem = store.readEvents({ itemId: 'ITM-2' })
    expect(byItem.events.map(e => e.seq)).toEqual([3])
    expect(byItem.events[0].kind).toBe('item/created')
  })

  it('lists attached item ids for a capability', () => {
    const store = seed()
    expect(store.attachedItemIds('cycle')).toEqual(['ITM-2', 'ITM-3'])
    expect(store.attachedItemIds('progress')).toEqual(['ITM-3'])
    expect(store.attachedItemIds('missing')).toEqual([])
  })

  it('returns ItemViews without derived values', () => {
    const store = seed()
    const result = store.query({ limit: 1 })
    expect(result.items[0].derived).toBeUndefined()
    expect(result.items[0].capabilities).toBeDefined()
  })
})
