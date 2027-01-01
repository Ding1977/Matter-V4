import { describe, expect, it } from 'vitest'
import { isItemError } from '../src/errors.ts'
import type { EventSink, ItemEventKind } from '../src/events.ts'
import { CapabilityRegistry } from '../src/registry.ts'
import { ItemService, type ItemServiceOptions } from '../src/service.ts'
import { MemoryItemStore } from '../src/store.ts'
import { ALLOWED_TRANSITIONS, ITEM_STATUSES, type Capability, type ItemStatus } from '../src/types.ts'

const CHILDREN: Capability = {
  id: 'children',
  label: 'Children',
  fields: {},
  version: 1,
  derive: (item, ctx) => ({ count: ctx.list({ parentId: item.id }).items.length }),
}

const CYCLE: Capability = {
  id: 'cycle',
  label: 'Cycle',
  fields: {
    start: { type: 'date' },
    end: { type: 'date' },
    label: { type: 'string' },
  },
  version: 1,
}

const PROGRESS: Capability = {
  id: 'progress',
  label: 'Progress',
  dependsOn: ['children'],
  fields: {
    percent: { type: 'number' },
    note: { type: 'string' },
  },
  version: 1,
  derive: (item, ctx) => ({ children: ctx.list({ parentId: item.id }).items.length }),
}

const BOOM: Capability = {
  id: 'boom',
  label: 'Boom',
  fields: {},
  version: 1,
  derive: () => {
    throw new Error('boom')
  },
}

interface RecordedEvent {
  readonly kind: ItemEventKind
  readonly payload: unknown
}

function setup(options: Partial<ItemServiceOptions> = {}) {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry({ attachedItemIds: id => store.attachedItemIds(id) })
  registry.register(CHILDREN)
  registry.register(CYCLE)
  registry.register(PROGRESS)
  registry.register(BOOM)
  const events: RecordedEvent[] = []
  const sink: EventSink = {
    emit(kind, payload) {
      events.push({ kind, payload })
    },
  }
  let now = 100
  const service = new ItemService({
    store,
    registry,
    events: sink,
    now: () => now,
    ...options,
  })
  return {
    store,
    registry,
    events,
    service,
    tick(value: number) {
      now = value
    },
  }
}

function codeOf(fn: () => unknown): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

describe('ItemService.create', () => {
  it('applies defaults and emits item/created with actor, at, and requestId', () => {
    const { service, events } = setup()
    const item = service.create({ title: 'Task', actor: 'user:1', requestId: 'req-1' })
    expect(item).toMatchObject({
      id: 'ITM-1',
      title: 'Task',
      status: 'todo',
      rev: 1,
      createdAt: 100,
      updatedAt: 100,
      parentId: null,
      capabilities: [],
      fields: {},
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toEqual({
      kind: 'item/created',
      payload: { item, actor: 'user:1', at: 100, requestId: 'req-1' },
    })
  })

  it('omits requestId from payload when absent and increments ids only on success', () => {
    const { service, events } = setup()
    const first = service.create({ title: 'one', actor: 'system' })
    expect(first.id).toBe('ITM-1')
    expect('requestId' in (events[0].payload as Record<string, unknown>)).toBe(false)
    expect(() => service.create({ title: '   ', actor: 'system' })).toThrow()
    expect(service.create({ title: 'two', actor: 'system' }).id).toBe('ITM-2')
  })

  it('validates title', () => {
    const { service, events } = setup()
    for (const title of ['', '   ', 'x'.repeat(501), 1 as never]) {
      const { code, details } = codeOf(() => service.create({ title, actor: 'system' }))
      expect(code).toBe('item/invalid')
      expect(details).toMatchObject({ field: 'title' })
    }
    expect(events).toHaveLength(0)
  })

  it('rejects invalid status', () => {
    const { service } = setup()
    const { code, details } = codeOf(() => service.create({ title: 'x', status: 'nope' as never, actor: 'system' }))
    expect(code).toBe('item/invalid')
    expect(details).toMatchObject({ field: 'status' })
  })

  it('rejects a missing parent', () => {
    const { service } = setup()
    const { code, details } = codeOf(() => service.create({ title: 'x', parentId: 'ITM-9', actor: 'system' }))
    expect(code).toBe('item/parent-not-found')
    expect(details).toEqual({ parentId: 'ITM-9' })
  })

  it('accepts an existing parent and creates children', () => {
    const { service } = setup()
    const parent = service.create({ title: 'parent', actor: 'system' })
    const child = service.create({ title: 'child', parentId: parent.id, actor: 'system' })
    expect(child.parentId).toBe(parent.id)
  })

  it('rejects unknown capabilities and missing dependencies', () => {
    const { service } = setup()
    expect(codeOf(() => service.create({ title: 'x', capabilities: ['missing'], actor: 'system' }))).toEqual({
      code: 'capability/unknown',
      details: { capabilityId: 'missing' },
    })
    expect(codeOf(() => service.create({ title: 'x', capabilities: ['progress'], actor: 'system' }))).toEqual({
      code: 'capability/dependency-missing',
      details: { capabilityId: 'progress', missing: ['children'] },
    })
  })

  it('deduplicates capabilities in order and fills fields', () => {
    const { service } = setup()
    const item = service.create({
      title: 'x',
      capabilities: ['cycle', 'cycle'],
      fields: { cycle: { start: '2026-01-01' } },
      actor: 'system',
    })
    expect(item.capabilities).toEqual(['cycle'])
    expect(item.fields).toEqual({ cycle: { start: '2026-01-01' } })

    const parent = service.create({
      title: 'parent',
      capabilities: ['progress', 'children'],
      fields: { children: {}, progress: { percent: 50 } },
      actor: 'system',
    })
    expect(parent.capabilities).toEqual(['progress', 'children'])
    expect(parent.fields).toEqual({ progress: { percent: 50 }, children: {} })
  })

  it('rejects fields for unattached capabilities and invalid field values', () => {
    const { service, events } = setup()
    const unbound = codeOf(() =>
      service.create({ title: 'x', fields: { cycle: { start: '2026-01-01' } }, actor: 'system' }),
    )
    expect(unbound.code).toBe('item/invalid')
    expect(unbound.details).toMatchObject({ field: 'fields' })

    const invalid = codeOf(() =>
      service.create({ title: 'x', capabilities: ['cycle'], fields: { cycle: { start: 'bad' } }, actor: 'system' }),
    )
    expect(invalid.code).toBe('item/field-invalid')
    expect(invalid.details).toMatchObject({ capabilityId: 'cycle', field: 'start' })
    expect(events).toHaveLength(0)

    const nonRecord = codeOf(() =>
      service.create({ title: 'x', capabilities: ['cycle'], fields: { cycle: 'bad' as never }, actor: 'system' }),
    )
    expect(nonRecord.code).toBe('item/invalid')
    expect(nonRecord.details).toEqual({ field: 'fields', reason: 'fields for cycle must be an object' })
  })
})

describe('ItemService.create idempotency', () => {
  it('returns the first item for the same requestId and signature without writing again', () => {
    const { service, events } = setup()
    const input = { title: 'x', capabilities: ['cycle'], fields: { cycle: { start: '2026-01-01' } }, actor: 'system', requestId: 'r1' }
    const first = service.create(input)
    const second = service.create({ fields: { cycle: { start: '2026-01-01' } }, capabilities: ['cycle'], title: 'x', actor: 'system', requestId: 'r1' })
    expect(second).toBe(first)
    expect(events).toHaveLength(1)
    expect(service.create({ title: 'y', actor: 'system' }).id).toBe('ITM-2')
  })

  it('rejects a reused requestId with a different signature', () => {
    const { service, events } = setup()
    const first = service.create({ title: 'x', actor: 'system', requestId: 'r1' })
    const { code, details } = codeOf(() => service.create({ title: 'y', actor: 'system', requestId: 'r1' }))
    expect(code).toBe('item/conflict')
    expect(details).toEqual({ itemId: first.id, rev: 1 })
    expect(events).toHaveLength(1)
  })

  it('evicts the oldest requestId beyond requestIdCap', () => {
    const { service, events } = setup({ requestIdCap: 2 })
    const first = service.create({ title: 'x', actor: 'system', requestId: 'r1' })
    service.create({ title: 'x', actor: 'system', requestId: 'r2' })
    service.create({ title: 'x', actor: 'system', requestId: 'r3' })
    const replayed = service.create({ title: 'x', actor: 'system', requestId: 'r1' })
    expect(replayed.id).not.toBe(first.id)
    expect(events).toHaveLength(4)
    // r2 is still remembered.
    expect(service.create({ title: 'x', actor: 'system', requestId: 'r2' }).title).toBe('x')
  })

  it('serializes undefined capability array entries as null in signatures', () => {
    const { service } = setup()
    const first = service.create({ title: 'x', actor: 'system', requestId: 'r1' })
    const { code, details } = codeOf(() =>
      service.create({ title: 'x', capabilities: [undefined] as never, actor: 'system', requestId: 'r1' }),
    )
    expect(code).toBe('item/conflict')
    expect(details).toEqual({ itemId: first.id, rev: 1 })
  })
})

describe('ItemService.get', () => {
  it('returns undefined for a missing item', () => {
    const { service } = setup()
    expect(service.get('ITM-9')).toBeUndefined()
  })

  it('attaches derived values when include requests them', () => {
    const { service } = setup()
    const parent = service.create({ title: 'parent', capabilities: ['children', 'progress'], fields: { progress: {} }, actor: 'system' })
    service.create({ title: 'child', parentId: parent.id, actor: 'system' })
    const view = service.get(parent.id, { include: ['children', 'progress'] })
    expect(view?.derived).toEqual({ children: { count: 1 }, progress: { children: 1 } })
    expect(view?.id).toBe(parent.id)
  })

  it('omits unattached and non-derive capabilities and derives no key', () => {
    const { service } = setup()
    const item = service.create({ title: 'x', capabilities: ['cycle'], actor: 'system' })
    const withoutDerive = service.get(item.id, { include: ['cycle', 'progress'] })
    expect(withoutDerive).toBeDefined()
    expect('derived' in (withoutDerive as object)).toBe(false)
    expect('derived' in (service.get(item.id) as object)).toBe(false)
  })

  it('reports derive failures', () => {
    const { service } = setup()
    const item = service.create({ title: 'x', capabilities: ['boom'], actor: 'system' })
    const { code, details } = codeOf(() => service.get(item.id, { include: ['boom'] }))
    expect(code).toBe('capability/derive-failed')
    expect(details).toEqual({ itemId: item.id, capabilityId: 'boom', reason: 'boom' })
  })
})

describe('ItemService.list', () => {
  function seeded() {
    const ctx = setup()
    const root = ctx.service.create({ title: 'root', capabilities: ['children'], actor: 'system' })
    const childA = ctx.service.create({
      title: 'alpha',
      parentId: root.id,
      status: 'in_progress',
      capabilities: ['cycle'],
      fields: { cycle: { label: 'b', start: '2026-01-02' } },
      actor: 'system',
    })
    const childB = ctx.service.create({
      title: 'beta',
      parentId: root.id,
      status: 'done',
      capabilities: ['cycle'],
      fields: { cycle: { label: 'a', start: '2026-01-01' } },
      actor: 'system',
    })
    ctx.tick(200)
    return { ...ctx, root, childA, childB }
  }

  it('filters by parentId null and concrete, status, and capability', () => {
    const { service, root, childA, childB } = seeded()
    expect(service.list({ parentId: null }).items.map(i => i.id)).toEqual([root.id])
    expect(service.list({ parentId: root.id }).items.map(i => i.id)).toEqual([childA.id, childB.id])
    expect(service.list({ status: 'done' }).items.map(i => i.id)).toEqual([childB.id])
    expect(service.list({ status: ['todo', 'done'] }).items.map(i => i.id)).toEqual([root.id, childB.id])
    expect(service.list({ capability: 'cycle' }).items.map(i => i.id)).toEqual([childA.id, childB.id])
  })

  it('filters with where operators', () => {
    const { service, childA, childB } = seeded()
    expect(service.list({ where: [{ path: 'cycle.label', op: 'eq', value: 'a' }] }).items.map(i => i.id)).toEqual([childB.id])
    expect(service.list({ where: [{ path: 'cycle.start', op: 'gte', value: '2026-01-02' }] }).items.map(i => i.id)).toEqual([childA.id])
    expect(service.list({ where: [{ path: 'cycle.label', op: 'contains', value: 'b' }] }).items.map(i => i.id)).toEqual([childA.id])
  })

  it('sorts and paginates with cursor', () => {
    const { service, root, childA, childB } = seeded()
    expect(service.list({ orderBy: [{ path: 'title', dir: 'desc' }] }).items.map(i => i.id)).toEqual([root.id, childB.id, childA.id])
    expect(service.list({ orderBy: [{ path: 'cycle.label', dir: 'asc' }] }).items[0].id).toBe(childB.id)

    const first = service.list({ orderBy: [{ path: 'cycle.label', dir: 'asc' }], limit: 2 })
    expect(first.items.map(i => i.id)).toEqual([childB.id, childA.id])
    expect(first.next).toBeTypeOf('string')
    const second = service.list({ orderBy: [{ path: 'cycle.label', dir: 'asc' }], limit: 2, cursor: first.next })
    expect(second.items.map(i => i.id)).toEqual([root.id])
    expect(second.next).toBeUndefined()
  })

  it('attaches derived values for include', () => {
    const { service, root, childA, childB } = seeded()
    const result = service.list({ include: ['children'] })
    const rootView = result.items.find(i => i.id === root.id)
    expect(rootView?.derived).toEqual({ children: { count: 2 } })
    const childView = result.items.find(i => i.id === childA.id)
    expect(childView?.derived).toBeUndefined()
    expect(result.items.map(i => i.id)).toContain(childB.id)
  })

  it('keeps the next cursor when include attaches derived values', () => {
    const { service } = seeded()
    const page = service.list({ include: ['children'], limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.next).toBeTypeOf('string')
  })

  it('rejects invalid limits, paths, operators, and directions', () => {
    const { service } = seeded()
    for (const limit of [0, 501, 1.5]) {
      const { code, details } = codeOf(() => service.list({ limit }))
      expect(code).toBe('item/invalid')
      expect(details).toMatchObject({ field: 'limit' })
    }
    expect(codeOf(() => service.list({ status: 'nope' as never })).details).toMatchObject({ field: 'status' })
    for (const where of [
      { path: 'cycle.nope', op: 'eq', value: 1 },
      { path: 'nope.field', op: 'eq', value: 1 },
      { path: 'nodot', op: 'eq', value: 1 },
      { path: 'cycle.', op: 'eq', value: 1 },
      { path: 123 as never, op: 'eq', value: 1 },
      { path: 'cycle.label', op: 'like', value: 'a' },
    ]) {
      const { code, details } = codeOf(() => service.list({ where: [where as never] }))
      expect(code).toBe('item/invalid')
      expect(details).toMatchObject({ field: 'where' })
    }
    const badOrder = codeOf(() => service.list({ orderBy: [{ path: 'cycle.nope', dir: 'asc' }] }))
    expect(badOrder.code).toBe('item/invalid')
    expect(badOrder.details).toMatchObject({ field: 'orderBy' })
    const badDir = codeOf(() => service.list({ orderBy: [{ path: 'title', dir: 'up' as never }] }))
    expect(badDir.code).toBe('item/invalid')
    expect(badDir.details).toMatchObject({ field: 'orderBy' })
  })
})

describe('ItemService.update', () => {
  it('updates title, status, and parentId, bumps rev, and emits changed', () => {
    const { service, events, tick } = setup()
    const parent = service.create({ title: 'parent', actor: 'system' })
    const child = service.create({ title: 'child', actor: 'system' })
    events.length = 0
    tick(500)
    const updated = service.update(child.id, {
      title: 'renamed',
      status: 'in_progress',
      parentId: parent.id,
      actor: 'bot:1',
    })
    expect(updated).toMatchObject({
      id: child.id,
      title: 'renamed',
      status: 'in_progress',
      parentId: parent.id,
      rev: 2,
      updatedAt: 500,
      createdAt: 100,
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toEqual({
      kind: 'item/updated',
      payload: { item: updated, changed: ['title', 'status', 'parentId'], actor: 'bot:1', at: 500 },
    })
  })

  it('writes even without changes, bumping rev with an empty changed list', () => {
    const { service, events } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    events.length = 0
    const updated = service.update(item.id, { actor: 'system' })
    expect(updated.rev).toBe(2)
    expect((events[0].payload as { changed: string[] }).changed).toEqual([])
  })

  it('reports only the fields that changed', () => {
    const { service, events } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    events.length = 0
    service.update(item.id, { title: 'y', actor: 'system' })
    expect((events[0].payload as { changed: string[] }).changed).toEqual(['title'])
  })

  it('rejects missing items and stale expectedRev', () => {
    const { service } = setup()
    expect(codeOf(() => service.update('ITM-9', { title: 'x', actor: 'system' }))).toEqual({
      code: 'item/not-found',
      details: { itemId: 'ITM-9' },
    })
    const item = service.create({ title: 'x', actor: 'system' })
    const { code, details } = codeOf(() => service.update(item.id, { expectedRev: 2, title: 'y', actor: 'system' }))
    expect(code).toBe('item/conflict')
    expect(details).toEqual({ itemId: item.id, rev: 1 })
    expect(service.update(item.id, { expectedRev: 1, title: 'y', actor: 'system' }).rev).toBe(2)
  })

  it('rejects an unknown status on update', () => {
    const { service } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    const { code, details } = codeOf(() =>
      service.update(item.id, { status: 'nope' as never, actor: 'system' }),
    )
    expect(code).toBe('item/invalid')
    expect(details).toEqual({ field: 'status', reason: 'unknown status nope' })
  })

  it('stops walking an existing cyclic parent chain when reparenting', () => {
    const { service, store } = setup()
    const a = service.create({ title: 'a', actor: 'system' })
    const b = service.create({ title: 'b', actor: 'system' })
    const c = service.create({ title: 'c', actor: 'system' })
    store.put({ ...a, parentId: b.id, rev: a.rev + 1 }, [])
    store.put({ ...b, parentId: a.id, rev: b.rev + 1 }, [])
    const updated = service.update(c.id, { parentId: a.id, actor: 'system' })
    expect(updated.parentId).toBe(a.id)
  })

  it('lists the seven statuses in canonical order and defaults new Items to todo', () => {
    expect(ITEM_STATUSES).toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    const { service } = setup()
    expect(service.create({ title: 'default', actor: 'system' }).status).toBe('todo')
    for (const status of ITEM_STATUSES) {
      expect(service.create({ title: status, status, actor: 'system' }).status).toBe(status)
    }
  })

  it('rejects unknown statuses on create and update', () => {
    const { service } = setup()
    expect(codeOf(() => service.create({ title: 'x', status: 'nope' as ItemStatus, actor: 'system' }))).toEqual({
      code: 'item/invalid',
      details: { field: 'status', reason: 'unknown status nope' },
    })
    const item = service.create({ title: 'x', actor: 'system' })
    expect(codeOf(() => service.update(item.id, { status: 'nope' as ItemStatus, actor: 'system' }))).toEqual({
      code: 'item/invalid',
      details: { field: 'status', reason: 'unknown status nope' },
    })
  })

  it('enforces the full 7x7 transition matrix', () => {
    for (const from of ITEM_STATUSES) {
      for (const to of ITEM_STATUSES) {
        const { service } = setup()
        const item = service.create({ title: `${from}->${to}`, status: from, actor: 'system' })
        if (from === to) {
          const updated = service.update(item.id, { status: to, actor: 'system' })
          expect(updated.status).toBe(from)
          expect(updated.rev).toBe(item.rev + 1)
        } else if (ALLOWED_TRANSITIONS[from].includes(to)) {
          const updated = service.update(item.id, { status: to, actor: 'system' })
          expect(updated.status).toBe(to)
        } else {
          expect(codeOf(() => service.update(item.id, { status: to, actor: 'system' }))).toEqual({
            code: 'item/transition-invalid',
            details: { itemId: item.id, from, to },
          })
        }
      }
    }
  })

  it('supports terminal-state reopening and todo pause transitions', () => {
    const { service } = setup()
    const done = service.create({ title: 'done', status: 'done', actor: 'system' })
    expect(service.update(done.id, { status: 'todo', actor: 'system' }).status).toBe('todo')
    const done2 = service.create({ title: 'done2', status: 'done', actor: 'system' })
    expect(service.update(done2.id, { status: 'in_progress', actor: 'system' }).status).toBe('in_progress')
    const canceled = service.create({ title: 'canceled', status: 'canceled', actor: 'system' })
    expect(service.update(canceled.id, { status: 'backlog', actor: 'system' }).status).toBe('backlog')
    const canceled2 = service.create({ title: 'canceled2', status: 'canceled', actor: 'system' })
    expect(service.update(canceled2.id, { status: 'todo', actor: 'system' }).status).toBe('todo')
    const duplicate = service.create({ title: 'duplicate', status: 'duplicate', actor: 'system' })
    expect(service.update(duplicate.id, { status: 'todo', actor: 'system' }).status).toBe('todo')
    const inProgress = service.create({ title: 'paused', status: 'in_progress', actor: 'system' })
    expect(service.update(inProgress.id, { status: 'todo', actor: 'system' }).status).toBe('todo')
  })

  it('rejects a missing parent and parent cycles', () => {
    const { service } = setup()
    const a = service.create({ title: 'a', actor: 'system' })
    const b = service.create({ title: 'b', parentId: a.id, actor: 'system' })
    expect(codeOf(() => service.update(a.id, { parentId: 'ITM-9', actor: 'system' }))).toEqual({
      code: 'item/parent-not-found',
      details: { parentId: 'ITM-9' },
    })
    expect(codeOf(() => service.update(a.id, { parentId: b.id, actor: 'system' }))).toEqual({
      code: 'item/cycle',
      details: { itemId: a.id, parentId: b.id },
    })
    expect(codeOf(() => service.update(a.id, { parentId: a.id, actor: 'system' }))).toEqual({
      code: 'item/cycle',
      details: { itemId: a.id, parentId: a.id },
    })
    expect(service.update(b.id, { parentId: null, actor: 'system' }).parentId).toBeNull()
  })
})

describe('ItemService.attach', () => {
  it('attaches with validated values and emits capability/attached', () => {
    const { service, events, tick } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    events.length = 0
    tick(300)
    const attached = service.attach(item.id, 'cycle', {
      values: { start: '2026-01-01' },
      actor: 'user:1',
    })
    expect(attached.capabilities).toEqual(['cycle'])
    expect(attached.fields).toEqual({ cycle: { start: '2026-01-01' } })
    expect(attached.rev).toBe(2)
    expect(attached.updatedAt).toBe(300)
    expect(events).toEqual([
      {
        kind: 'capability/attached',
        payload: { itemId: item.id, capabilityId: 'cycle', actor: 'user:1', at: 300 },
      },
    ])
  })

  it('rejects invalid attach values without writing', () => {
    const { service, events, store } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    events.length = 0
    const { code, details } = codeOf(() =>
      service.attach(item.id, 'cycle', { values: { start: 'nope' }, actor: 'system' }),
    )
    expect(code).toBe('item/field-invalid')
    expect(details).toMatchObject({ capabilityId: 'cycle', field: 'start' })
    expect(events).toHaveLength(0)
    expect(store.get(item.id)?.capabilities).toEqual([])
  })

  it('rejects unknown, duplicate, and dependency-missing attaches', () => {
    const { service } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    expect(codeOf(() => service.attach('ITM-9', 'cycle', { actor: 'system' }))).toEqual({
      code: 'item/not-found',
      details: { itemId: 'ITM-9' },
    })
    expect(codeOf(() => service.attach(item.id, 'missing', { actor: 'system' }))).toEqual({
      code: 'capability/unknown',
      details: { capabilityId: 'missing' },
    })
    service.attach(item.id, 'cycle', { actor: 'system' })
    expect(codeOf(() => service.attach(item.id, 'cycle', { actor: 'system' }))).toEqual({
      code: 'capability/already-attached',
      details: { itemId: item.id, capabilityId: 'cycle' },
    })
    expect(codeOf(() => service.attach(item.id, 'progress', { actor: 'system' }))).toEqual({
      code: 'capability/dependency-missing',
      details: { capabilityId: 'progress', missing: ['children'] },
    })
    service.attach(item.id, 'children', { actor: 'system' })
    expect(service.attach(item.id, 'progress', { actor: 'system' }).capabilities).toEqual(['cycle', 'children', 'progress'])
  })
})

describe('ItemService.detach', () => {
  it('detaches, clears fields, and emits capability/detached', () => {
    const { service, events, tick } = setup()
    const item = service.create({ title: 'x', capabilities: ['cycle'], fields: { cycle: { start: '2026-01-01' } }, actor: 'system' })
    events.length = 0
    tick(400)
    const detached = service.detach(item.id, 'cycle', { actor: 'user:2' })
    expect(detached.capabilities).toEqual([])
    expect('cycle' in detached.fields).toBe(false)
    expect(detached.rev).toBe(2)
    expect(detached.updatedAt).toBe(400)
    expect(events).toEqual([
      {
        kind: 'capability/detached',
        payload: { itemId: item.id, capabilityId: 'cycle', actor: 'user:2', at: 400 },
      },
    ])
  })

  it('rejects missing items, unattached capabilities, and in-use capabilities', () => {
    const { service } = setup()
    const item = service.create({ title: 'x', capabilities: ['children', 'progress'], fields: { progress: {} }, actor: 'system' })
    expect(codeOf(() => service.detach('ITM-9', 'cycle', { actor: 'system' }))).toEqual({
      code: 'item/not-found',
      details: { itemId: 'ITM-9' },
    })
    expect(codeOf(() => service.detach(item.id, 'cycle', { actor: 'system' }))).toEqual({
      code: 'capability/not-attached',
      details: { itemId: item.id, capabilityId: 'cycle' },
    })
    expect(codeOf(() => service.detach(item.id, 'children', { actor: 'system' }))).toEqual({
      code: 'capability/in-use',
      details: { capabilityId: 'children', usedBy: ['progress'] },
    })
    expect(service.detach(item.id, 'progress', { actor: 'system' }).capabilities).toEqual(['children'])
    expect(service.detach(item.id, 'children', { actor: 'system' }).capabilities).toEqual([])
  })
})

describe('ItemService.setFields', () => {
  it('merges values, validates, and emits item/updated with fields.<capability>', () => {
    const { service, events, tick } = setup()
    const item = service.create({ title: 'x', capabilities: ['cycle'], fields: { cycle: { start: '2026-01-01' } }, actor: 'system' })
    events.length = 0
    tick(600)
    const updated = service.setFields(item.id, 'cycle', { values: { end: '2026-02-01' }, actor: 'bot:2' })
    expect(updated.fields).toEqual({ cycle: { start: '2026-01-01', end: '2026-02-01' } })
    expect(updated.rev).toBe(2)
    expect(updated.updatedAt).toBe(600)
    expect(events).toEqual([
      {
        kind: 'item/updated',
        payload: { item: updated, changed: ['fields.cycle'], actor: 'bot:2', at: 600 },
      },
    ])
  })

  it('rejects missing items, unattached capabilities, unknown keys, and invalid values', () => {
    const { service, events } = setup()
    expect(codeOf(() => service.setFields('ITM-9', 'cycle', { values: {}, actor: 'system' }))).toEqual({
      code: 'item/not-found',
      details: { itemId: 'ITM-9' },
    })
    const item = service.create({ title: 'x', actor: 'system' })
    expect(codeOf(() => service.setFields(item.id, 'cycle', { values: {}, actor: 'system' }))).toEqual({
      code: 'capability/not-attached',
      details: { itemId: item.id, capabilityId: 'cycle' },
    })
    service.attach(item.id, 'cycle', { actor: 'system' })
    events.length = 0
    expect(codeOf(() => service.setFields(item.id, 'cycle', { values: { nope: 1 }, actor: 'system' }))).toEqual({
      code: 'item/field-unknown',
      details: { capabilityId: 'cycle', field: 'nope' },
    })
    const invalid = codeOf(() => service.setFields(item.id, 'cycle', { values: { start: 1 }, actor: 'system' }))
    expect(invalid.code).toBe('item/field-invalid')
    expect(invalid.details).toMatchObject({ capabilityId: 'cycle', field: 'start' })
    expect(events).toHaveLength(0)
  })

  it('rejects setFields for an attached capability missing from the registry', () => {
    const { service, store } = setup()
    const item = service.create({ title: 'x', actor: 'system' })
    store.insert({ ...item, capabilities: ['ghost'], fields: { ghost: {} } }, [])
    const { code, details } = codeOf(() =>
      service.setFields(item.id, 'ghost', { values: {}, actor: 'system' }),
    )
    expect(code).toBe('capability/unknown')
    expect(details).toEqual({ capabilityId: 'ghost' })
  })
})

describe('ItemService.derive', () => {
  it('returns derived values without writing', () => {
    const { service, events, store } = setup()
    const parent = service.create({ title: 'parent', capabilities: ['children'], actor: 'system' })
    service.create({ title: 'child', parentId: parent.id, actor: 'system' })
    events.length = 0
    expect(service.derive(parent.id, 'children')).toEqual({ count: 1 })
    expect(events).toHaveLength(0)
    expect(store.get(parent.id)?.rev).toBe(1)
  })

  it('reports non-Error and empty-message Error reasons as derive failures', () => {
    const { service, registry } = setup()
    const stringCap: Capability = {
      id: 'string-error',
      label: 'String error',
      fields: {},
      version: 1,
      derive: () => {
        throw 'plain'
      },
    }
    const emptyCap: Capability = {
      id: 'empty-error',
      label: 'Empty error',
      fields: {},
      version: 1,
      derive: () => {
        throw new Error('')
      },
    }
    registry.register(stringCap)
    registry.register(emptyCap)
    const item = service.create({
      title: 'x',
      capabilities: ['string-error', 'empty-error'],
      actor: 'system',
    })
    expect(codeOf(() => service.derive(item.id, 'string-error'))).toEqual({
      code: 'capability/derive-failed',
      details: { itemId: item.id, capabilityId: 'string-error', reason: 'plain' },
    })
    expect(codeOf(() => service.derive(item.id, 'empty-error'))).toEqual({
      code: 'capability/derive-failed',
      details: { itemId: item.id, capabilityId: 'empty-error', reason: 'Error' },
    })
  })

  it('exposes paginated list results to derive capabilities', () => {
    const { service, registry } = setup()
    registry.register({
      id: 'paged',
      label: 'Paged',
      fields: {},
      version: 1,
      derive: (item, ctx) => ctx.list({ parentId: item.id, limit: 1 }),
    })
    const parent = service.create({
      title: 'parent',
      capabilities: ['children', 'paged'],
      actor: 'system',
    })
    const first = service.create({ title: 'child 1', parentId: parent.id, actor: 'system' })
    service.create({ title: 'child 2', parentId: parent.id, actor: 'system' })
    const result = service.derive(parent.id, 'paged') as {
      items: { id: string }[]
      next?: string
    }
    expect(result.items.map(i => i.id)).toEqual([first.id])
    expect(result.next).toBeTypeOf('string')
  })

  it('exposes the item lookup to derive capabilities', () => {
    const { service, registry } = setup()
    registry.register({
      id: 'lookup',
      label: 'Lookup',
      fields: {},
      version: 1,
      derive: (item, ctx) => ctx.get(item.id),
    })
    const item = service.create({ title: 'x', capabilities: ['lookup'], actor: 'system' })
    expect(service.derive(item.id, 'lookup')).toEqual(item)
  })

  it('rejects missing items, unattached capabilities, missing derives, and derive errors', () => {
    const { service } = setup()
    expect(codeOf(() => service.derive('ITM-9', 'children'))).toEqual({
      code: 'item/not-found',
      details: { itemId: 'ITM-9' },
    })
    const item = service.create({ title: 'x', actor: 'system' })
    expect(codeOf(() => service.derive(item.id, 'children'))).toEqual({
      code: 'capability/not-attached',
      details: { itemId: item.id, capabilityId: 'children' },
    })
    service.attach(item.id, 'cycle', { actor: 'system' })
    expect(codeOf(() => service.derive(item.id, 'cycle'))).toEqual({
      code: 'capability/no-derive',
      details: { capabilityId: 'cycle' },
    })
    service.attach(item.id, 'boom', { actor: 'system' })
    expect(codeOf(() => service.derive(item.id, 'boom'))).toEqual({
      code: 'capability/derive-failed',
      details: { itemId: item.id, capabilityId: 'boom', reason: 'boom' },
    })
  })

  it('reads event pages through the store', () => {
    const { service } = setup()
    const first = service.create({ title: 'first', actor: 'user:1' })
    service.update(first.id, { title: 'renamed', actor: 'user:2' })
    const page = service.readEvents({ itemId: first.id, limit: 1 })
    expect(page.events.map(event => event.seq)).toEqual([1])
    expect(page.next).toBe(1)
    expect(service.readEvents().events.map(event => event.seq)).toEqual([1, 2])
  })
})
