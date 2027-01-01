import { describe, expect, it } from 'vitest'
import type {
  Bot,
  CapabilityDescriptor,
  ExternalExecutor,
  ExternalStoredEvent,
  ExternalTask,
  Item,
  ItemView,
  Run,
} from '../src/client/contract/index.ts'
import {
  createMockBotsClient,
  createMockExternalClient,
  createMockItemClient,
} from '../src/client/domain/index.ts'

describe('createMockItemClient', () => {
  it('seeds seven sample Items covering all statuses, assignment, schedule, and progress', async () => {
    const client = createMockItemClient()
    const result = await client.list({ include: ['progress'] })
    expect(result.items).toHaveLength(7)
    expect(new Set(result.items.map(item => item.status))).toEqual(new Set([
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      'done',
      'canceled',
      'duplicate',
    ]))
    const parent = result.items.find(item => item.id === 'ITM-1')
    expect(parent?.capabilities).toContain('children')
    expect(parent?.capabilities).toContain('milestone')
    expect(parent?.capabilities).toContain('schedule')
    expect(parent?.fields.schedule).toEqual({ start: '2027-01-02', end: '2027-01-08' })
    expect(parent?.derived?.progress).toEqual({ done: 1, total: 2, ratio: 0.5 })
    const children = result.items.filter(item => item.parentId === 'ITM-1')
    expect(children).toHaveLength(2)
    expect(children.some(child => child.status === 'done')).toBe(true)
    const assigned = result.items.find(item => item.id === 'ITM-3')
    expect(assigned?.capabilities).toContain('assignment')
    expect(assigned?.fields.assignment).toEqual({ assignee: 'BOT-1' })
    expect(result.items.map(item => item.fields.priority?.level).filter(level => level !== undefined))
      .toEqual(['urgent', 'high', 'medium', 'low', 'none'])
  })

  it('exposes all thirteen built-in capability descriptors', async () => {
    const client = createMockItemClient()
    const descriptors = await client.capabilities()
    expect(descriptors.map(descriptor => descriptor.id)).toEqual([
      'children',
      'cycle',
      'phase',
      'milestone',
      'acceptance',
      'progress',
      'decision',
      'document',
      'dependency',
      'geo',
      'schedule',
      'assignment',
      'priority',
    ])
    const progress = descriptors.find(descriptor => descriptor.id === 'progress')
    expect(progress?.dependsOn).toEqual(['children'])
    expect(progress?.version).toBe(1)
    const document = descriptors.find(descriptor => descriptor.id === 'document')
    expect(document?.fields).toEqual({ blocks: { type: 'string' } })
    const assignment = descriptors.find(descriptor => descriptor.id === 'assignment')
    expect(assignment).toEqual({
      id: 'assignment',
      label: '指派',
      description: '该 Item 当前归哪个 Bot 负责',
      fields: { assignee: { type: 'string' } },
      version: 1,
    })
    const priority = descriptors.find(descriptor => descriptor.id === 'priority')
    expect(priority).toEqual({
      id: 'priority',
      label: '优先级',
      description: '事项的优先级',
      fields: {
        level: { type: 'enum', enum: ['none', 'low', 'medium', 'high', 'urgent'], default: 'none' },
      },
      version: 1,
    })
  })

  it('attaches derived progress when include requests it', async () => {
    const client = createMockItemClient()
    const result = await client.list({ include: ['progress'] })
    const parent = result.items.find(item => item.id === 'ITM-1') as ItemView
    expect(parent.derived?.progress).toEqual({ done: 1, total: 2, ratio: 0.5 })
    const single = await client.get('ITM-1', { include: ['progress'] })
    expect(single?.derived?.progress).toEqual({ done: 1, total: 2, ratio: 0.5 })
  })

  it('filters list by parentId, status, capability, where, and orderBy', async () => {
    const client = createMockItemClient()
    expect((await client.list({ parentId: null })).items.map(item => item.id))
      .toEqual(['ITM-1', 'ITM-4', 'ITM-5', 'ITM-6', 'ITM-7'])
    expect((await client.list({ parentId: 'ITM-1' })).items.map(item => item.id)).toEqual(['ITM-2', 'ITM-3'])
    expect((await client.list({ status: 'done' })).items.map(item => item.id)).toEqual(['ITM-2'])
    expect((await client.list({ capability: ['children', 'milestone'] })).items.map(item => item.id))
      .toEqual(['ITM-1'])
    expect((await client.list({
      where: [
        { path: 'status', op: 'in', value: ['todo', 'in_review'] },
        { path: 'schedule.end', op: 'gte', value: '2027-01-15' },
      ],
    })).items.map(item => item.id)).toEqual(['ITM-5'])
    expect((await client.list({ orderBy: [{ path: 'title', dir: 'asc' }] })).items[0]?.title).toBe('Client shell')
    expect((await client.list({ orderBy: [{ path: 'status', dir: 'asc' }] })).items
      .map(item => item.id))
      .toEqual(['ITM-4', 'ITM-6', 'ITM-2', 'ITM-7', 'ITM-1', 'ITM-5', 'ITM-3'])
  })

  it('supports create, update, attach, setFields, and detach', async () => {
    const client = createMockItemClient()
    const created = await client.create({
      title: 'New item',
      capabilities: ['milestone'],
      fields: { milestone: { title: 'Launch' } },
      actor: 'system',
    })
    expect(created.id).toBe('ITM-8')
    expect(created.status).toBe('todo')
    expect(created.rev).toBe(1)

    const updated = await client.update(created.id, { title: 'Renamed', status: 'in_progress', actor: 'system' })
    expect(updated.title).toBe('Renamed')
    expect(updated.status).toBe('in_progress')
    expect(updated.rev).toBe(2)
    await expect(client.update(created.id, {
      title: 'Stale',
      expectedRev: 1,
      actor: 'system',
    })).rejects.toThrow()

    const withCycle = await client.attach(created.id, 'cycle', {
      values: { start: '2026-01-01' },
      actor: 'system',
    })
    expect(withCycle.capabilities).toContain('cycle')

    const withFields = await client.setFields(created.id, 'milestone', {
      values: { targetDate: '2026-02-01' },
      actor: 'system',
    })
    expect(withFields.fields.milestone).toEqual({ title: 'Launch', targetDate: '2026-02-01' })

    const detached = await client.detach(created.id, 'cycle', { actor: 'system' })
    expect(detached.capabilities).not.toContain('cycle')
    expect(detached.fields.cycle).toBeUndefined()
  })

  it('enforces capability dependencies and derives progress', async () => {
    const client = createMockItemClient({ items: [], capabilities: undefined })
    const parent = await client.create({ title: 'Parent', capabilities: ['children'], actor: 'system' })
    await expect(client.attach(parent.id, 'progress', { actor: 'system' })).resolves.toMatchObject({
      capabilities: ['children', 'progress'],
    })
    const child = await client.create({
      title: 'Child',
      parentId: parent.id,
      status: 'done',
      actor: 'system',
    })
    expect(await client.derive(parent.id, 'progress')).toEqual({ done: 1, total: 1, ratio: 1 })
    await expect(client.detach(parent.id, 'children', { actor: 'system' })).rejects.toThrow()
    expect(await client.get('missing')).toBeUndefined()
  })
})

describe('createMockItemClient construction and views', () => {
  it('breaks createdAt ties by id when listing and supports multi-key orderBy', async () => {
    const items: Item[] = [
      { id: 'ITM-B', title: 'B', status: 'todo', rev: 1, createdAt: 5, updatedAt: 5, parentId: null, capabilities: [], fields: {} },
      { id: 'ITM-A', title: 'A', status: 'todo', rev: 1, createdAt: 5, updatedAt: 5, parentId: null, capabilities: [], fields: {} },
    ]
    const client = createMockItemClient({ items })
    expect((await client.list()).items.map(item => item.id)).toEqual(['ITM-A', 'ITM-B'])
    expect((await client.list({
      orderBy: [{ path: 'createdAt', dir: 'asc' }, { path: 'title', dir: 'desc' }],
    })).items.map(item => item.id)).toEqual(['ITM-B', 'ITM-A'])
  })

  it('orders equal and missing sort values deterministically by id', async () => {
    const make = (id: string, start?: string): Item => ({
      id,
      title: id,
      status: 'todo',
      rev: 1,
      createdAt: 1,
      updatedAt: 1,
      parentId: null,
      capabilities: start === undefined ? [] : ['schedule'],
      fields: start === undefined ? {} : { schedule: { start } },
    })
    const client = createMockItemClient({
      items: [make('ITM-B', '2027-01-01'), make('ITM-A'), make('ITM-C', '2027-01-01'), make('ITM-D', '2026-12-01'), make('ITM-E')],
    })
    expect((await client.list({ orderBy: [{ path: 'schedule.start', dir: 'asc' }] })).items.map(item => item.id))
      .toEqual(['ITM-D', 'ITM-B', 'ITM-C', 'ITM-A', 'ITM-E'])
    expect((await client.list({ orderBy: [{ path: 'status', dir: 'desc' }] })).items.map(item => item.id))
      .toEqual(['ITM-A', 'ITM-B', 'ITM-C', 'ITM-D', 'ITM-E'])
  })

  it('replays idempotent creates by requestId and rejects mismatched reuse', async () => {
    const client = createMockItemClient({ items: [] })
    const first = await client.create({ title: 'A', actor: 'system', requestId: 'req-1' })
    const second = await client.create({ title: 'A', actor: 'system', requestId: 'req-1' })
    expect(second.id).toBe(first.id)
    expect((await client.list()).items).toHaveLength(1)
    await expect(client.create({ title: 'B', actor: 'system', requestId: 'req-1' }))
      .rejects.toMatchObject({ code: 'item/conflict', details: { itemId: first.id, rev: 1 } })
    const plain = await client.create({ title: 'Plain', actor: 'system' })
    expect(plain.id).toBe('ITM-2')
  })

  it('surfaces kernel error codes on writes and allows same-status updates', async () => {
    const client = createMockItemClient()
    await expect(client.update('ITM-1', { title: 'Stale', expectedRev: 99, actor: 'system' }))
      .rejects.toMatchObject({ code: 'item/conflict', details: { itemId: 'ITM-1', rev: 1 } })
    await expect(client.update('ITM-3', { status: 'done', actor: 'system' }))
      .rejects.toMatchObject({ code: 'item/transition-invalid', details: { itemId: 'ITM-3', from: 'todo', to: 'done' } })
    await expect(client.update('ITM-404', { title: 'X', actor: 'system' }))
      .rejects.toMatchObject({ code: 'item/not-found', details: { itemId: 'ITM-404' } })
    await expect(client.create({ title: 'X', status: 'nope' as never, actor: 'system' }))
      .rejects.toMatchObject({ code: 'item/invalid' })
    await expect(client.create({ title: '   ', actor: 'system' }))
      .rejects.toMatchObject({ code: 'item/invalid' })
    await expect(client.list({ limit: 0 })).rejects.toMatchObject({ code: 'item/invalid' })
    const same = await client.update('ITM-1', { status: 'in_progress', actor: 'system' })
    expect(same.status).toBe('in_progress')
    expect(same.rev).toBe(2)
    const moved = await client.update('ITM-3', { status: 'in_progress', expectedRev: 1, actor: 'system' })
    expect(moved.status).toBe('in_progress')
    expect(moved.rev).toBe(2)
  })

  it('applies descriptor defaults and enforces required fields', async () => {
    const capabilities: CapabilityDescriptor[] = [
      {
        id: 'task',
        label: 'Task',
        fields: {
          note: { type: 'string', default: 'none' },
          tags: { type: 'string[]', default: ['a'] },
          owner: { type: 'string', required: true },
        },
        version: 1,
      },
    ]
    const client = createMockItemClient({ items: [], capabilities })
    await expect(client.create({ title: 'Missing', capabilities: ['task'], actor: 'system' }))
      .rejects.toThrow('field task.owner is required')
    const created = await client.create({
      title: 'Task',
      capabilities: ['task'],
      fields: { task: { owner: 'me' } },
      actor: 'system',
    })
    expect(created.fields.task).toEqual({ owner: 'me', note: 'none', tags: ['a'] })
  })

  it('returns the item without derived values when get has no options', async () => {
    const client = createMockItemClient()
    const view = await client.get('ITM-1')
    expect(view?.id).toBe('ITM-1')
    expect(view?.derived).toBeUndefined()
  })

  it('ignores non-derivable capabilities in include and derives children', async () => {
    const client = createMockItemClient()
    const view = await client.get('ITM-1', { include: ['milestone', 'children'] })
    expect(view?.derived?.milestone).toBeUndefined()
    expect(view?.derived?.children).toHaveLength(2)
  })

  it('derives zero progress when an Item has no children', async () => {
    const client = createMockItemClient({ items: [] })
    const leaf = await client.create({
      title: 'Leaf',
      capabilities: ['children', 'progress'],
      actor: 'system',
    })
    expect(await client.derive(leaf.id, 'progress')).toEqual({ done: 0, total: 0, ratio: 0 })
  })
})

describe('createMockItemClient list filters and limits', () => {
  it('filters by status array and single capability', async () => {
    const client = createMockItemClient()
    expect((await client.list({ status: ['todo', 'done'] })).items.map(item => item.id))
      .toEqual(['ITM-2', 'ITM-3'])
    expect((await client.list({ capability: 'children' })).items.map(item => item.id))
      .toEqual(['ITM-1'])
  })

  it('limits list results and validates limit', async () => {
    const client = createMockItemClient()
    expect((await client.list({ limit: 2 })).items.map(item => item.id)).toEqual(['ITM-1', 'ITM-2'])
    for (const limit of [0, 501, 1.5]) {
      await expect(client.list({ limit })).rejects.toThrow('limit must be an integer between 1 and 500')
    }
  })
})

describe('createMockItemClient validation errors', () => {
  it('validates titles on create and update', async () => {
    const client = createMockItemClient()
    await expect(client.create({ title: '   ', actor: 'system' }))
      .rejects.toThrow('title must be a non-empty string')
    await expect(client.create({ title: 123 as never, actor: 'system' }))
      .rejects.toThrow('title must be a non-empty string')
    await expect(client.create({ title: 'x'.repeat(501), actor: 'system' }))
      .rejects.toThrow('title must be at most 500 characters')
    await expect(client.update('ITM-1', { title: '', actor: 'system' }))
      .rejects.toThrow('title must be a non-empty string')
    await expect(client.update('ITM-1', { title: 'x'.repeat(501), actor: 'system' }))
      .rejects.toThrow('title must be at most 500 characters')
  })

  it('rejects invalid create requests', async () => {
    const client = createMockItemClient()
    const created = await client.create({ title: 'Explicit', status: 'in_progress', actor: 'system' })
    expect(created.status).toBe('in_progress')
    await expect(client.create({ title: 'Bad', status: 'nope' as never, actor: 'system' }))
      .rejects.toThrow('unknown status nope')
    await expect(client.create({ title: 'Orphan', parentId: 'ITM-9', actor: 'system' }))
      .rejects.toThrow('parent Item ITM-9 does not exist')
    await expect(client.create({ title: 'Unknown', capabilities: ['missing'], actor: 'system' }))
      .rejects.toThrow('unknown capability missing')
    await expect(client.create({ title: 'Dep', capabilities: ['progress'], actor: 'system' }))
      .rejects.toThrow('capability progress requires children')
    await expect(client.create({ title: 'Unbound', fields: { cycle: { start: '2026-01-01' } }, actor: 'system' }))
      .rejects.toThrow('capability cycle is not attached')
  })

  it('validates number bounds and finite values for geo coordinates', async () => {
    const client = createMockItemClient()
    const withGeo = await client.create({
      title: 'Geo item',
      capabilities: ['geo'],
      fields: { geo: { lat: -90, lng: 180, label: 'corner' } },
      actor: 'system',
    })
    expect(withGeo.fields.geo).toEqual({ lat: -90, lng: 180, label: 'corner' })
    const updated = await client.setFields(withGeo.id, 'geo', {
      values: { lat: 90, lng: -180 },
      actor: 'system',
    })
    expect(updated.fields.geo).toMatchObject({ lat: 90, lng: -180 })

    await expect(client.setFields(withGeo.id, 'geo', { values: { lat: 91 }, actor: 'system' }))
      .rejects.toThrow('field geo.lat must be <= 90')
    await expect(client.setFields(withGeo.id, 'geo', { values: { lat: -91 }, actor: 'system' }))
      .rejects.toThrow('field geo.lat must be >= -90')
    await expect(client.setFields(withGeo.id, 'geo', { values: { lng: 181 }, actor: 'system' }))
      .rejects.toThrow('field geo.lng must be <= 180')
    await expect(client.setFields(withGeo.id, 'geo', { values: { lng: -181 }, actor: 'system' }))
      .rejects.toThrow('field geo.lng must be >= -180')
    await expect(client.setFields(withGeo.id, 'geo', { values: { lat: '10' }, actor: 'system' }))
      .rejects.toThrow('field geo.lat must be a finite number')
    await expect(client.setFields(withGeo.id, 'geo', { values: { lat: Number.NaN }, actor: 'system' }))
      .rejects.toThrow('field geo.lat must be a finite number')
  })

  it('checks one-sided bounds and skips undefined optional values', async () => {
    const capabilities: CapabilityDescriptor[] = [
      {
        id: 'score',
        label: 'Score',
        fields: {
          lower: { type: 'number', min: 0 },
          upper: { type: 'number', max: 10 },
          free: { type: 'number' },
          note: { type: 'string' },
        },
        version: 1,
      },
    ]
    const client = createMockItemClient({ items: [], capabilities })
    const created = await client.create({
      title: 'Scores',
      capabilities: ['score'],
      fields: { score: { lower: 0, upper: 10, free: 5, note: undefined } },
      actor: 'system',
    })
    expect(created.fields.score).toEqual({ lower: 0, upper: 10, free: 5 })
    await expect(client.create({
      title: 'Low',
      capabilities: ['score'],
      fields: { score: { lower: -1 } },
      actor: 'system',
    })).rejects.toThrow('field score.lower must be >= 0')
    await expect(client.create({
      title: 'High',
      capabilities: ['score'],
      fields: { score: { upper: 11 } },
      actor: 'system',
    })).rejects.toThrow('field score.upper must be <= 10')
  })

  it('rejects undeclared fields and copies array values', async () => {
    const client = createMockItemClient()
    await expect(client.create({
      title: 'Bad field',
      capabilities: ['milestone'],
      fields: { milestone: { nope: 1 } },
      actor: 'system',
    })).rejects.toThrow('field milestone.nope is not declared')
    const accepted = await client.create({
      title: 'Acceptance',
      capabilities: ['acceptance'],
      fields: { acceptance: { criteria: ['a', 'b'] } },
      actor: 'system',
    })
    expect(accepted.fields.acceptance).toEqual({ criteria: ['a', 'b'] })
  })
})

describe('createMockItemClient update, attach, detach, setFields, derive errors', () => {
  it('rejects updates on missing items, bad status, and invalid transitions', async () => {
    const client = createMockItemClient()
    await expect(client.update('missing', { title: 'x', actor: 'system' })).rejects.toThrow('Item missing not found')
    await expect(client.update('ITM-1', { status: 'nope' as never, actor: 'system' }))
      .rejects.toThrow('unknown status nope')
    await expect(client.update('ITM-3', { status: 'done', actor: 'system' }))
      .rejects.toThrow('invalid status transition todo -> done')
  })

  it('updates parentId and rejects missing parents and cycles', async () => {
    const client = createMockItemClient()
    const moved = await client.update('ITM-3', { parentId: null, actor: 'system' })
    expect(moved.parentId).toBeNull()
    const adopted = await client.update('ITM-3', { parentId: 'ITM-2', actor: 'system' })
    expect(adopted.parentId).toBe('ITM-2')
    await expect(client.update('ITM-3', { parentId: 'ITM-9', actor: 'system' }))
      .rejects.toThrow('parent Item ITM-9 does not exist')
    await expect(client.update('ITM-1', { parentId: 'ITM-2', actor: 'system' }))
      .rejects.toThrow('parent ITM-2 would create a cycle')
  })

  it('stops walking parent chains when an existing cycle is detected', async () => {
    const items: Item[] = [
      { id: 'ITM-1', title: 'A', status: 'todo', rev: 1, createdAt: 1, updatedAt: 1, parentId: 'ITM-2', capabilities: [], fields: {} },
      { id: 'ITM-2', title: 'B', status: 'todo', rev: 1, createdAt: 2, updatedAt: 2, parentId: 'ITM-1', capabilities: [], fields: {} },
      { id: 'ITM-3', title: 'C', status: 'todo', rev: 1, createdAt: 3, updatedAt: 3, parentId: null, capabilities: [], fields: {} },
    ]
    const client = createMockItemClient({ items })
    const adopted = await client.update('ITM-3', { parentId: 'ITM-1', actor: 'system' })
    expect(adopted.parentId).toBe('ITM-1')
  })

  it('rejects invalid attach requests', async () => {
    const client = createMockItemClient()
    await expect(client.attach('missing', 'cycle', { actor: 'system' }))
      .rejects.toThrow('Item missing not found')
    await expect(client.attach('ITM-3', 'missing', { actor: 'system' }))
      .rejects.toThrow('unknown capability missing')
    await expect(client.attach('ITM-1', 'children', { actor: 'system' }))
      .rejects.toThrow('capability children already attached')
    await expect(client.attach('ITM-3', 'progress', { actor: 'system' }))
      .rejects.toThrow('capability progress requires children')
  })

  it('rejects invalid detach and setFields requests', async () => {
    const client = createMockItemClient()
    await expect(client.detach('missing', 'cycle', { actor: 'system' }))
      .rejects.toThrow('Item missing not found')
    await expect(client.detach('ITM-3', 'cycle', { actor: 'system' }))
      .rejects.toThrow('capability cycle not attached')
    await expect(client.setFields('missing', 'cycle', { values: {}, actor: 'system' }))
      .rejects.toThrow('Item missing not found')
    await expect(client.setFields('ITM-3', 'cycle', { values: {}, actor: 'system' }))
      .rejects.toThrow('capability cycle not attached')
  })

  it('rejects setFields when an attached capability has no descriptor', async () => {
    const items: Item[] = [
      { id: 'ITM-1', title: 'Ghost', status: 'todo', rev: 1, createdAt: 1, updatedAt: 1, parentId: null, capabilities: ['ghost'], fields: { ghost: {} } },
    ]
    const client = createMockItemClient({ items })
    await expect(client.setFields('ITM-1', 'ghost', { values: {}, actor: 'system' }))
      .rejects.toThrow('unknown capability ghost')
  })

  it('rejects derive on missing items, unattached capabilities, and non-derivable capabilities', async () => {
    const client = createMockItemClient()
    await expect(client.derive('missing', 'progress')).rejects.toThrow('Item missing not found')
    await expect(client.derive('ITM-3', 'progress')).rejects.toThrow('capability progress not attached')
    await expect(client.derive('ITM-1', 'milestone')).rejects.toThrow('capability milestone has no derive')
  })
})

describe('createMockBotsClient', () => {
  const bot = (overrides: Partial<Bot>): Bot => ({
    id: 'BOT-1',
    name: '店员 Bot',
    owner: 'user:owner',
    folder: 'clerk',
    preset: 'default',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  })
  const run = (overrides: Partial<Run>): Run => ({
    id: 'RUN-1',
    itemId: 'ITM-3',
    botId: 'BOT-1',
    status: 'queued',
    attempts: 0,
    maxAttempts: 2,
    evidence: [],
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  })

  it('seeds two bots matching the default assignment seed and sorts by createdAt then id', async () => {
    const client = createMockBotsClient()
    const bots = await client.listBots()
    expect(bots.map(entry => entry.id)).toEqual(['BOT-1', 'BOT-2'])
    expect(bots[0]?.name).toBe('店员 Bot')
    expect(bots[0]?.folder).toBe('clerk')
    const sorted = await createMockBotsClient({
      bots: [
        bot({ id: 'BOT-9', createdAt: 5 }),
        bot({ id: 'BOT-3', createdAt: 5 }),
        bot({ id: 'BOT-1', createdAt: 1 }),
      ],
    }).listBots()
    expect(sorted.map(entry => entry.id)).toEqual(['BOT-1', 'BOT-3', 'BOT-9'])
  })

  it('assigns existing and unassigned items and reports missing bots or items', async () => {
    const items = createMockItemClient()
    const client = createMockBotsClient({ items, now: () => 100 })
    const assignedExisting = await client.assign('ITM-3', { botId: 'BOT-2' })
    expect(assignedExisting.fields.assignment).toEqual({ assignee: 'BOT-2' })
    const assignedFresh = await client.assign('ITM-1', { botId: 'BOT-1' })
    expect(assignedFresh.capabilities).toContain('assignment')
    expect(assignedFresh.fields.assignment).toEqual({ assignee: 'BOT-1' })
    await expect(client.assign('ITM-1', { botId: 'BOT-404' })).rejects.toMatchObject({ code: 'bot/not-found' })
    await expect(client.assign('ITM-404', { botId: 'BOT-1' })).rejects.toMatchObject({ code: 'item/not-found' })
  })

  it('dispatches, rejects invalid dispatch states, lists runs, and advances to succeeded', async () => {
    const items = createMockItemClient()
    const client = createMockBotsClient({ items, now: () => 50 })
    await expect(client.dispatch('ITM-404')).rejects.toMatchObject({ code: 'item/not-found' })
    await expect(client.dispatch('ITM-1')).rejects.toMatchObject({ code: 'bot/not-assigned' })
    await items.setFields('ITM-3', 'assignment', { values: { assignee: '' }, actor: 'user:local' })
    await expect(client.dispatch('ITM-3')).rejects.toMatchObject({ code: 'bot/not-assigned' })
    await items.setFields('ITM-3', 'assignment', { values: { assignee: 5 }, actor: 'user:local' })
    await expect(client.dispatch('ITM-3')).rejects.toMatchObject({ code: 'bot/not-assigned' })
    await items.setFields('ITM-3', 'assignment', { values: { assignee: 'BOT-404' }, actor: 'user:local' })
    await expect(client.dispatch('ITM-3')).rejects.toMatchObject({ code: 'bot/not-found' })
    await items.setFields('ITM-3', 'assignment', { values: { assignee: 'BOT-1' }, actor: 'user:local' })

    const dispatched = await client.dispatch('ITM-3', { instructions: 'go', maxAttempts: 3 })
    expect(dispatched).toMatchObject({
      id: 'RUN-1',
      itemId: 'ITM-3',
      botId: 'BOT-1',
      status: 'queued',
      attempts: 0,
      maxAttempts: 3,
      instructions: 'go',
      createdAt: 50,
    })
    await expect(client.dispatch('ITM-3')).rejects.toMatchObject({
      code: 'bot/run-active',
      details: { itemId: 'ITM-3', runId: 'RUN-1' },
    })
    expect(await client.getRun('RUN-1')).toMatchObject({ id: 'RUN-1', status: 'queued' })
    expect(await client.getRun('RUN-404')).toBeNull()

    const running = await client.advanceRun('RUN-1')
    expect(running).toMatchObject({ status: 'running', attempts: 1, sessionId: 'matter-RUN-1-1' })
    expect((await items.get('ITM-3'))?.status).toBe('in_progress')
    await expect(client.dispatch('ITM-3')).rejects.toMatchObject({ code: 'bot/run-active' })
    const succeeded = await client.advanceRun('RUN-1')
    expect(succeeded).toMatchObject({
      status: 'succeeded',
      attempts: 1,
      sessionId: 'matter-RUN-1-1',
      summary: 'Mock run completed',
    })
    expect(succeeded.evidence).toEqual([{ kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' }])
    expect((await items.get('ITM-3'))?.status).toBe('done')
    expect(await client.advanceRun('RUN-1')).toMatchObject({ status: 'succeeded' })
    await expect(client.advanceRun('RUN-404')).rejects.toMatchObject({ code: 'bot/run-not-found' })

    const events = await client.events({ itemId: 'ITM-3' })
    expect(events.events.map(event => event.kind)).toEqual(['run/queued', 'run/started', 'run/succeeded'])
    expect(events.events[0]?.payload).toMatchObject({ actor: 'user:local', attempt: 1 })
    expect(events.events[1]?.payload).toMatchObject({ actor: 'bot:BOT-1', sessionId: 'matter-RUN-1-1' })
    expect(events.events[2]?.payload).toMatchObject({ actor: 'bot:BOT-1', attempt: 1 })

    const page = await client.listRuns({ itemId: 'ITM-3', botId: 'BOT-1', status: 'succeeded' })
    expect(page.runs.map(entry => entry.id)).toEqual(['RUN-1'])
  })

  it('starts a backlog Item on the first run attempt and leaves terminal Items unchanged', async () => {
    const items = createMockItemClient({
      items: [
        {
          id: 'ITM-B1',
          title: 'Backlog',
          status: 'backlog',
          rev: 1,
          createdAt: 1,
          updatedAt: 1,
          parentId: null,
          capabilities: ['assignment'],
          fields: { assignment: { assignee: 'BOT-1' } },
        },
        {
          id: 'ITM-D1',
          title: 'Done',
          status: 'done',
          rev: 1,
          createdAt: 2,
          updatedAt: 2,
          parentId: null,
          capabilities: ['assignment'],
          fields: { assignment: { assignee: 'BOT-1' } },
        },
      ],
    })
    const client = createMockBotsClient({ items, now: () => 60 })
    await client.dispatch('ITM-B1')
    await client.advanceRun('RUN-1')
    expect((await items.get('ITM-B1'))?.status).toBe('in_progress')
    await client.dispatch('ITM-D1')
    await client.advanceRun('RUN-2')
    expect((await items.get('ITM-D1'))?.status).toBe('done')
  })

  it('filters and paginates runs and events', async () => {
    const client = createMockBotsClient({
      bots: [bot({}), bot({ id: 'BOT-2', createdAt: 2 })],
      runs: [
        run({ id: 'RUN-1', itemId: 'ITM-1', botId: 'BOT-1', status: 'queued', createdAt: 10 }),
        run({ id: 'BOT-2-RUN', itemId: 'ITM-2', botId: 'BOT-2', status: 'succeeded', createdAt: 10 }),
        run({ id: 'RUN-3', itemId: 'ITM-2', botId: 'BOT-1', status: 'running', createdAt: 20 }),
        run({ id: 'RUN-x', itemId: 'ITM-3', botId: 'BOT-1', status: 'failed', createdAt: 5 }),
      ],
      now: () => 7,
    })
    const all = await client.listRuns()
    expect(all.runs.map(entry => entry.id)).toEqual(['RUN-3', 'RUN-1', 'BOT-2-RUN', 'RUN-x'])
    expect((await client.listRuns({ itemId: 'ITM-2' })).runs.map(entry => entry.id))
      .toEqual(['RUN-3', 'BOT-2-RUN'])
    expect((await client.listRuns({ botId: 'BOT-2' })).runs.map(entry => entry.id))
      .toEqual(['BOT-2-RUN'])
    expect((await client.listRuns({ status: 'failed' })).runs.map(entry => entry.id)).toEqual(['RUN-x'])
    expect((await client.listRuns({ limit: 1 })).runs.map(entry => entry.id)).toEqual(['RUN-3'])

    await client.assign('ITM-3', { botId: 'BOT-1' })
    await client.dispatch('ITM-3')
    await client.advanceRun('RUN-4')
    const firstPage = await client.events({ limit: 1 })
    expect(firstPage.events).toHaveLength(1)
    expect(firstPage.next).toBe(1)
    const secondPage = await client.events({ since: 1, limit: 10 })
    expect(secondPage.events.map(event => event.kind)).toEqual(['run/started'])
    const dispatchedEvents = await client.events({ runId: 'RUN-4' })
    expect(dispatchedEvents.events.map(event => event.kind)).toEqual(['run/queued', 'run/started'])
    expect((await client.events({ botId: 'BOT-99' })).events).toEqual([])
    expect((await client.events({ itemId: 'ITM-99' })).events).toEqual([])
    const empty = await client.events({ since: 99 })
    expect(empty).toEqual({ events: [] })
    const paged = await client.events()
    expect(paged.events).toHaveLength(2)
    expect(paged.next).toBeUndefined()
  })

  it('advances seeded runs without items and omits missing session ids', async () => {
    const client = createMockBotsClient({
      runs: [
        run({ id: 'RUN-1', itemId: 'ITM-404', status: 'queued' }),
        run({ id: 'RUN-2', itemId: 'ITM-404', status: 'running', attempts: 1 }),
        run({ id: 'RUN-3', itemId: 'ITM-3', status: 'running', attempts: 1, sessionId: 'matter-RUN-3-1' }),
      ],
    })
    const started = await client.advanceRun('RUN-1')
    expect(started.status).toBe('running')
    const succeeded = await client.advanceRun('RUN-2')
    expect(succeeded).toMatchObject({
      status: 'succeeded',
      sessionId: 'matter-RUN-2-1',
      summary: 'Mock run completed',
    })
    const done = await client.advanceRun('RUN-3')
    expect(done.status).toBe('succeeded')
  })
})

function externalTask(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    status: 'dispatched',
    deadlineAt: 1000,
    lastReceiptSeq: 0,
    evidence: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function externalExecutor(id: string, name: string, createdAt: number): ExternalExecutor {
  return { id, name, type: 'system', owner: 'user:owner', createdAt, updatedAt: createdAt }
}

describe('createMockExternalClient', () => {
  it('seeds default executors with empty tasks and events', async () => {
    const client = createMockExternalClient()
    expect((await client.listExecutors()).map(executor => executor.id)).toEqual(['EXT-1', 'EXT-2'])
    expect((await client.listExecutors()).map(executor => executor.name)).toEqual(['外部系统', '验收机器人'])
    expect(await client.getTask('TASK-404')).toBeNull()
    expect(await client.listTasks()).toEqual({ tasks: [] })
    expect(await client.events()).toEqual({ events: [] })
    await expect(client.advanceTask('TASK-404')).rejects.toMatchObject({ code: 'external/task-not-found' })
  })

  it('filters, sorts, and paginates seeded executors, tasks, and events, and advances with an injected clock', async () => {
    const events: ExternalStoredEvent[] = [
      {
        seq: 1,
        kind: 'external/dispatched',
        taskId: 'TASK-1',
        itemId: 'ITM-1',
        executorId: 'EXT-1',
        payload: { actor: 'user:owner', at: 1, executorId: 'EXT-1', deadlineAt: 1000 },
      } as ExternalStoredEvent,
      {
        seq: 2,
        kind: 'external/accepted',
        taskId: 'TASK-1',
        itemId: 'ITM-1',
        executorId: 'EXT-1',
        payload: { actor: 'external:EXT-1', at: 2, receiptSeq: 1 },
      } as ExternalStoredEvent,
      {
        seq: 3,
        kind: 'external/progress',
        taskId: 'TASK-2',
        itemId: 'ITM-2',
        executorId: 'EXT-2',
        payload: { actor: 'external:EXT-2', at: 3, receiptSeq: 1, summary: 'working' },
      } as ExternalStoredEvent,
      {
        seq: 4,
        kind: 'external/completed',
        taskId: 'TASK-2',
        itemId: 'ITM-2',
        executorId: 'EXT-2',
        payload: {
          actor: 'external:EXT-2',
          at: 4,
          receiptSeq: 2,
          summary: 'done',
          evidence: [{ kind: 'text', label: 'Report', value: 'ok' }],
        },
      } as ExternalStoredEvent,
    ]
    const client = createMockExternalClient({
      executors: [
        externalExecutor('EXT-2', 'B', 5),
        externalExecutor('EXT-1', 'A', 5),
        externalExecutor('EXT-3', 'C', 9),
      ],
      tasks: [
        externalTask({ id: 'TASK-10', itemId: 'ITM-1', executorId: 'EXT-1', status: 'completed', createdAt: 5 }),
        externalTask({ id: 'TASK-2', itemId: 'ITM-1', executorId: 'EXT-2', status: 'dispatched', createdAt: 5 }),
        externalTask({ id: 'TASK-3', itemId: 'ITM-2', executorId: 'EXT-1', status: 'accepted', createdAt: 9 }),
      ],
      events,
      now: () => 77,
    })
    expect((await client.listExecutors()).map(executor => executor.id)).toEqual(['EXT-1', 'EXT-2', 'EXT-3'])
    expect((await client.listTasks()).tasks.map(task => task.id)).toEqual(['TASK-3', 'TASK-10', 'TASK-2'])
    expect((await client.listTasks({ itemId: 'ITM-1' })).tasks.map(task => task.id))
      .toEqual(['TASK-10', 'TASK-2'])
    expect((await client.listTasks({ executorId: 'EXT-1' })).tasks.map(task => task.id))
      .toEqual(['TASK-3', 'TASK-10'])
    expect((await client.listTasks({ status: 'dispatched' })).tasks.map(task => task.id)).toEqual(['TASK-2'])
    expect((await client.listTasks({ itemId: 'ITM-9' })).tasks).toEqual([])
    expect((await client.listTasks({ limit: 1 })).tasks.map(task => task.id)).toEqual(['TASK-3'])
    expect(await client.getTask('TASK-2')).toMatchObject({ id: 'TASK-2', status: 'dispatched' })

    const allEvents = await client.events()
    expect(allEvents.events.map(event => event.seq)).toEqual([1, 2, 3, 4])
    expect(allEvents.next).toBeUndefined()
    const firstPage = await client.events({ limit: 1 })
    expect(firstPage.events.map(event => event.seq)).toEqual([1])
    expect(firstPage.next).toBe(1)
    expect((await client.events({ since: 1 })).events.map(event => event.seq)).toEqual([2, 3, 4])
    expect((await client.events({ itemId: 'ITM-2' })).events.map(event => event.seq)).toEqual([3, 4])
    expect((await client.events({ executorId: 'EXT-2' })).events.map(event => event.seq)).toEqual([3, 4])
    expect((await client.events({ taskId: 'TASK-1' })).events.map(event => event.seq)).toEqual([1, 2])
    expect((await client.events({ itemId: 'ITM-9' })).events).toEqual([])

    const accepted = await client.advanceTask('TASK-2')
    expect(accepted).toMatchObject({ id: 'TASK-2', status: 'accepted', lastReceiptSeq: 1, updatedAt: 77 })
    const appended = await client.events({ since: 4 })
    expect(appended.events).toHaveLength(1)
    expect(appended.events[0]).toMatchObject({
      seq: 5,
      kind: 'external/accepted',
      taskId: 'TASK-2',
      itemId: 'ITM-1',
      executorId: 'EXT-2',
      payload: { actor: 'external:EXT-2', at: 77, receiptSeq: 1 },
    })
  })

  it('advances tasks through accepted, in_progress, and completed and updates an in-progress Item', async () => {
    const items = createMockItemClient({
      items: [
        {
          id: 'ITM-A',
          title: 'A',
          status: 'in_progress',
          rev: 1,
          createdAt: 1,
          updatedAt: 1,
          parentId: null,
          capabilities: [],
          fields: {},
        },
        {
          id: 'ITM-B',
          title: 'B',
          status: 'todo',
          rev: 1,
          createdAt: 1,
          updatedAt: 1,
          parentId: null,
          capabilities: [],
          fields: {},
        },
      ],
    })
    const client = createMockExternalClient({
      items,
      now: () => 500,
      tasks: [
        externalTask({ id: 'TASK-A', itemId: 'ITM-A', executorId: 'EXT-1', status: 'dispatched' }),
        externalTask({ id: 'TASK-B', itemId: 'ITM-B', executorId: 'EXT-2', status: 'in_progress' }),
        externalTask({ id: 'TASK-C', itemId: 'ITM-404', executorId: 'EXT-1', status: 'in_progress' }),
        externalTask({ id: 'TASK-T', itemId: 'ITM-A', executorId: 'EXT-1', status: 'rejected' }),
      ],
    })
    expect(await client.advanceTask('TASK-A')).toMatchObject({
      status: 'accepted',
      lastReceiptSeq: 1,
      updatedAt: 500,
    })
    expect(await client.advanceTask('TASK-A')).toMatchObject({
      status: 'in_progress',
      lastReceiptSeq: 2,
      summary: 'Mock external task in progress',
      updatedAt: 500,
    })
    const completed = await client.advanceTask('TASK-A')
    expect(completed).toMatchObject({
      status: 'completed',
      lastReceiptSeq: 3,
      summary: 'Mock external task completed',
      updatedAt: 500,
    })
    expect(completed.evidence).toEqual([{ kind: 'text', label: '完成报告', value: 'mock://external/report' }])
    expect((await items.get('ITM-A'))?.status).toBe('done')
    expect((await client.advanceTask('TASK-A')).status).toBe('completed')
    const events = await client.events({ itemId: 'ITM-A' })
    expect(events.events.map(event => event.kind)).toEqual([
      'external/accepted',
      'external/progress',
      'external/completed',
    ])
    expect(events.events.map(event => event.seq)).toEqual([1, 2, 3])
    expect(events.events[0]?.payload).toMatchObject({ actor: 'external:EXT-1', at: 500, receiptSeq: 1 })
    expect(events.events[2]?.payload).toMatchObject({
      actor: 'external:EXT-1',
      at: 500,
      receiptSeq: 3,
      evidence: [{ kind: 'text', label: '完成报告', value: 'mock://external/report' }],
    })

    expect((await client.advanceTask('TASK-B')).status).toBe('completed')
    expect((await items.get('ITM-B'))?.status).toBe('todo')
    expect((await client.advanceTask('TASK-C')).status).toBe('completed')
    const terminal = await client.advanceTask('TASK-T')
    expect(terminal).toMatchObject({ status: 'rejected', lastReceiptSeq: 0 })
  })
})
