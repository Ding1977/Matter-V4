import { describe, expect, it } from 'vitest'
import { ItemError, isItemError } from '@matter/item'
import { assignBot } from '../src/assign.ts'
import { BotError, isBotError } from '../src/errors.ts'
import { MemoryBotStore, MemoryRunStore } from '../src/memory.ts'
import { RunService } from '../src/run-service.ts'
import type { Run } from '../src/types.ts'
import { createBot, createClock, createDomain } from './helpers.ts'

function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isBotError(error) || isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

function assignedItem(domain: ReturnType<typeof createDomain>, title = 'Task', botId = 'BOT-1') {
  return domain.items.create({
    title,
    capabilities: ['assignment'],
    fields: { assignment: { assignee: botId } },
    actor: 'user:owner',
  })
}

function sampleRun(overrides: Partial<Run> & Pick<Run, 'id'>): Run {
  return {
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'queued',
    attempts: 0,
    maxAttempts: 2,
    evidence: [],
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  }
}

describe('assignBot', () => {
  it('attaches assignment when missing and reassigns with setFields', () => {
    const domain = createDomain()
    const first = createBot(domain.botService, 'First')
    const second = createBot(domain.botService, 'Second')
    const item = domain.items.create({ title: 'Task', actor: 'user:owner' })
    const attached = assignBot(domain.items, domain.bots, {
      itemId: item.id,
      botId: first.id,
      actor: 'user:owner',
    })
    expect(attached.capabilities).toEqual(['assignment'])
    expect(attached.fields.assignment).toEqual({ assignee: 'BOT-1' })
    expect(attached.rev).toBe(2)
    expect(domain.itemEvents.at(-1)).toMatchObject({ kind: 'capability/attached', payload: { actor: 'user:owner' } })

    const reassigned = assignBot(domain.items, domain.bots, {
      itemId: item.id,
      botId: second.id,
      actor: 'user:owner',
    })
    expect(reassigned.fields.assignment).toEqual({ assignee: 'BOT-2' })
    expect(reassigned.rev).toBe(3)
    expect(domain.itemEvents.at(-1)).toMatchObject({
      kind: 'item/updated',
      payload: { actor: 'user:owner', changed: ['fields.assignment'] },
    })
  })

  it('rejects missing Items and Bots', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const item = domain.items.create({ title: 'Task', actor: 'user:owner' })
    expect(codeOf(() => assignBot(domain.items, domain.bots, { itemId: 'ITM-9', botId: 'BOT-1', actor: 'user:owner' })))
      .toEqual({ code: 'item/not-found', details: { itemId: 'ITM-9' } })
    expect(codeOf(() => assignBot(domain.items, domain.bots, { itemId: item.id, botId: 'BOT-9', actor: 'user:owner' })))
      .toEqual({ code: 'bot/not-found', details: { botId: 'BOT-9' } })
  })
})

describe('RunService dispatch', () => {
  it('creates a queued Run with defaults and emits run/queued', () => {
    const clock = createClock(2000)
    const domain = createDomain(clock.now)
    createBot(domain.botService, 'First')
    const item = assignedItem(domain)
    const queued: Run[] = []
    const service = new RunService({
      items: domain.items,
      bots: domain.bots,
      runs: domain.runs,
      now: clock.now,
      onQueued: run => queued.push(run),
    })
    const run = service.dispatch(item.id, { actor: 'user:owner' })
    expect(run).toEqual({
      id: 'RUN-1',
      itemId: item.id,
      botId: 'BOT-1',
      status: 'queued',
      attempts: 0,
      maxAttempts: 2,
      evidence: [],
      createdAt: 2000,
      updatedAt: 2000,
    })
    expect(queued).toEqual([run])
    expect(domain.runs.getRun('RUN-1')).toEqual(run)
    expect(service.events({ runId: 'RUN-1' }).events).toEqual([
      {
        seq: 2,
        kind: 'run/queued',
        itemId: item.id,
        runId: 'RUN-1',
        botId: 'BOT-1',
        payload: { actor: 'user:owner', at: 2000, attempt: 1 },
      },
    ])
  })

  it('accepts instructions and maxAttempts boundaries', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const one = assignedItem(domain, 'One')
    const two = assignedItem(domain, 'Two')
    const runOne = domain.runService.dispatch(one.id, { instructions: 'do it', maxAttempts: 1, actor: 'user:owner' })
    expect(runOne.instructions).toBe('do it')
    expect(runOne.maxAttempts).toBe(1)
    const runTwo = domain.runService.dispatch(two.id, {
      instructions: 'x'.repeat(2000),
      maxAttempts: 5,
      actor: 'user:owner',
    })
    expect(runTwo.instructions).toHaveLength(2000)
    expect(runTwo.maxAttempts).toBe(5)
  })

  it('rejects missing Items, missing assignees, missing Bots, and invalid inputs', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const unassigned = domain.items.create({ title: 'Unassigned', actor: 'user:owner' })
    const unassignedCap = domain.items.create({ title: 'Empty', capabilities: ['assignment'], actor: 'user:owner' })
    const orphan = assignedItem(domain, 'Orphan', 'BOT-9')
    const item = assignedItem(domain, 'Valid')

    expect(codeOf(() => domain.runService.dispatch('ITM-99', { actor: 'user:owner' })))
      .toEqual({ code: 'item/not-found', details: { itemId: 'ITM-99' } })
    expect(codeOf(() => domain.runService.dispatch(unassigned.id, { actor: 'user:owner' })))
      .toEqual({ code: 'bot/not-assigned', details: { itemId: unassigned.id } })
    expect(codeOf(() => domain.runService.dispatch(unassignedCap.id, { actor: 'user:owner' })))
      .toEqual({ code: 'bot/not-assigned', details: { itemId: unassignedCap.id } })
    expect(codeOf(() => domain.runService.dispatch(orphan.id, { actor: 'user:owner' })))
      .toEqual({ code: 'bot/not-found', details: { botId: 'BOT-9' } })
    expect(codeOf(() => domain.runService.dispatch(item.id, { instructions: 4 as never, actor: 'user:owner' })).details)
      .toEqual({ field: 'instructions', reason: 'instructions must be a string' })
    expect(codeOf(() => domain.runService.dispatch(item.id, { instructions: 'x'.repeat(2001), actor: 'user:owner' })).details)
      .toMatchObject({ field: 'instructions' })
    expect(codeOf(() => domain.runService.dispatch(item.id, { maxAttempts: 0, actor: 'user:owner' })).details)
      .toMatchObject({ field: 'maxAttempts' })
    expect(codeOf(() => domain.runService.dispatch(item.id, { maxAttempts: 6, actor: 'user:owner' })).details)
      .toMatchObject({ field: 'maxAttempts' })
    expect(codeOf(() => domain.runService.dispatch(item.id, { maxAttempts: 1.5, actor: 'user:owner' })).details)
      .toMatchObject({ field: 'maxAttempts' })
    expect(codeOf(() => domain.runService.dispatch(item.id, { maxAttempts: '2' as never, actor: 'user:owner' })).details)
      .toMatchObject({ field: 'maxAttempts' })
  })

  it('rejects a second dispatch while a queued or running Run is active', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const item = assignedItem(domain)
    const first = domain.runService.dispatch(item.id, { actor: 'user:owner' })
    expect(codeOf(() => domain.runService.dispatch(item.id, { actor: 'user:owner' })))
      .toEqual({ code: 'bot/run-active', details: { itemId: item.id, runId: first.id } })

    const runningDomain = createDomain()
    createBot(runningDomain.botService, 'First')
    const runningItem = assignedItem(runningDomain)
    runningDomain.runs.insertRun(sampleRun({
      id: 'RUN-1',
      itemId: runningItem.id,
      status: 'running',
      attempts: 1,
    }), [])
    expect(codeOf(() => runningDomain.runService.dispatch(runningItem.id, { actor: 'user:owner' })))
      .toEqual({ code: 'bot/run-active', details: { itemId: runningItem.id, runId: 'RUN-1' } })
  })

  it('allocates the next Run id across paged stores and ignores non-RUN ids', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const item = assignedItem(domain)
    for (let n = 1; n <= 501; n += 1) {
      domain.runs.insertRun(sampleRun({ id: `RUN-${n}`, itemId: 'OTHER', createdAt: 100, updatedAt: 100 }), [])
    }
    domain.runs.insertRun(sampleRun({ id: 'LEGACY', itemId: 'OTHER', createdAt: 100, updatedAt: 100 }), [])
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner' })
    expect(run.id).toBe('RUN-502')
  })

  it('sorts dispatching newer ids after existing Runs with lower numbers', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const item = assignedItem(domain)
    domain.runs.insertRun(sampleRun({ id: 'RUN-9', itemId: 'OTHER', createdAt: 50, updatedAt: 50 }), [])
    domain.runs.insertRun(sampleRun({ id: 'RUN-2', itemId: 'OTHER', createdAt: 50, updatedAt: 50 }), [])
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner' })
    expect(run.id).toBe('RUN-10')
  })
})

describe('RunService queries and event stream', () => {
  it('reads Runs by id and rejects malformed ids', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const item = assignedItem(domain)
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner' })
    expect(domain.runService.getRun(run.id)).toEqual(run)
    expect(domain.runService.getRun('RUN-99')).toBeUndefined()
    expect(codeOf(() => domain.runService.getRun('missing')))
      .toEqual({ code: 'bot/run-not-found', details: { runId: 'missing' } })
    expect(codeOf(() => domain.runService.getRun('RUN-0')))
      .toEqual({ code: 'bot/run-not-found', details: { runId: 'RUN-0' } })
  })

  it('lists Runs through RunService, reads events, and defaults its clock', () => {
    const domain = createDomain()
    createBot(domain.botService, 'First')
    const item = assignedItem(domain)
    const service = new RunService({ items: domain.items, bots: domain.bots, runs: domain.runs })
    const run = service.dispatch(item.id, { actor: 'user:owner' })
    expect(run.createdAt).toBeGreaterThan(0)
    expect(service.listRuns({ itemId: item.id }).runs).toEqual([run])
    expect(service.events().events.length).toBeGreaterThan(0)
  })

  it('filters and paginates Runs newest first with tie-breaking by id', () => {
    const store = new MemoryRunStore()
    store.insertRun(sampleRun({ id: 'RUN-1', itemId: 'ITM-1', botId: 'BOT-1', createdAt: 10, updatedAt: 10 }), [])
    store.insertRun(sampleRun({ id: 'RUN-2', itemId: 'ITM-1', botId: 'BOT-2', status: 'running', createdAt: 20, updatedAt: 20 }), [])
    store.insertRun(sampleRun({ id: 'RUN-3', itemId: 'ITM-2', botId: 'BOT-1', createdAt: 20, updatedAt: 20 }), [])
    store.insertRun(sampleRun({ id: 'RUN-4', itemId: 'ITM-2', botId: 'BOT-1', status: 'succeeded', createdAt: 30, updatedAt: 30 }), [])

    expect(store.listRuns().runs.map(run => run.id)).toEqual(['RUN-4', 'RUN-3', 'RUN-2', 'RUN-1'])
    expect(store.listRuns({ itemId: 'ITM-1' }).runs.map(run => run.id)).toEqual(['RUN-2', 'RUN-1'])
    expect(store.listRuns({ botId: 'BOT-2' }).runs.map(run => run.id)).toEqual(['RUN-2'])
    expect(store.listRuns({ status: 'queued' }).runs.map(run => run.id)).toEqual(['RUN-3', 'RUN-1'])
    expect(store.listRuns({ itemId: 'ITM-X' }).runs).toEqual([])

    const firstPage = store.listRuns({ limit: 2 })
    expect(firstPage.runs.map(run => run.id)).toEqual(['RUN-4', 'RUN-3'])
    expect(firstPage.next).toBeDefined()
    const secondPage = store.listRuns({ limit: 2, cursor: firstPage.next })
    expect(secondPage.runs.map(run => run.id)).toEqual(['RUN-2', 'RUN-1'])
    expect(secondPage.next).toBeUndefined()
    const tieCursor = store.listRuns({ limit: 1 }).next
    const sameTime = new MemoryRunStore()
    sameTime.insertRun(sampleRun({ id: 'RUN-1', createdAt: 5, updatedAt: 5 }), [])
    sameTime.insertRun(sampleRun({ id: 'RUN-2', createdAt: 5, updatedAt: 5 }), [])
    const tiePage = sameTime.listRuns({ limit: 1 })
    expect(tiePage.runs.map(run => run.id)).toEqual(['RUN-2'])
    const tieSecond = sameTime.listRuns({ limit: 1, cursor: tiePage.next })
    expect(tieSecond.runs.map(run => run.id)).toEqual(['RUN-1'])
    expect(tieCursor).toBeDefined()
  })

  it('rejects invalid Run query values and cursors', () => {
    const store = new MemoryRunStore()
    store.insertRun(sampleRun({ id: 'RUN-1' }), [])
    expect(() => store.listRuns({ limit: 0 })).toThrow(BotError)
    expect(() => store.listRuns({ limit: 501 })).toThrow(BotError)
    expect(() => store.listRuns({ limit: 1.5 })).toThrow(BotError)
    expect(() => store.listRuns({ status: 'bogus' as never })).toThrow(BotError)
    const badCursors = [
      'not-base64-json',
      Buffer.from('{}', 'utf8').toString('base64url'),
      Buffer.from('[1]', 'utf8').toString('base64url'),
      Buffer.from('["x","RUN-1"]', 'utf8').toString('base64url'),
      Buffer.from('[null,"RUN-1"]', 'utf8').toString('base64url'),
      Buffer.from('[1e999,"RUN-1"]', 'utf8').toString('base64url'),
      Buffer.from('[1,5]', 'utf8').toString('base64url'),
    ]
    for (const cursor of badCursors) {
      expect(() => store.listRuns({ cursor })).toThrow(BotError)
    }

  })

  it('filters and pages the shared event stream', () => {
    const store = new MemoryRunStore()
    store.appendEvent({ kind: 'bot/created', botId: 'BOT-1', payload: { actor: 'user:owner', at: 1, name: 'One', folder: 'one', preset: 'default' } })
    store.insertRun(sampleRun({ id: 'RUN-1', itemId: 'ITM-1', botId: 'BOT-1' }), [
      { kind: 'run/queued', itemId: 'ITM-1', runId: 'RUN-1', botId: 'BOT-1', payload: { actor: 'user:owner', at: 2, attempt: 1 } },
    ])
    store.insertRun(sampleRun({ id: 'RUN-2', itemId: 'ITM-2', botId: 'BOT-2' }), [
      { kind: 'run/queued', itemId: 'ITM-2', runId: 'RUN-2', botId: 'BOT-2', payload: { actor: 'user:owner', at: 3, attempt: 1 } },
    ])
    store.appendEvent({ kind: 'run/started', itemId: 'ITM-1', runId: 'RUN-1', botId: 'BOT-1', payload: { actor: 'bot:BOT-1', at: 4, attempt: 1, sessionId: 'matter-RUN-1-1' } })

    expect(store.readEvents().events.map(event => event.seq)).toEqual([1, 2, 3, 4])
    expect(store.readEvents({ since: 2 }).events.map(event => event.seq)).toEqual([3, 4])
    expect(store.readEvents({ itemId: 'ITM-1' }).events.map(event => event.seq)).toEqual([2, 4])
    expect(store.readEvents({ botId: 'BOT-2' }).events.map(event => event.seq)).toEqual([3])
    expect(store.readEvents({ runId: 'RUN-1' }).events.map(event => event.seq)).toEqual([2, 4])
    expect(store.readEvents({ itemId: 'ITM-2', botId: 'BOT-1' }).events).toEqual([])
    expect(store.readEvents({ since: 1, itemId: 'ITM-2' }).events.map(event => event.seq)).toEqual([3])
    expect(store.readEvents({ since: 1, botId: 'BOT-2' }).events.map(event => event.seq)).toEqual([3])
    expect(store.readEvents({ since: 1, runId: 'RUN-2' }).events.map(event => event.seq)).toEqual([3])
    expect(store.readEvents({ since: 1, limit: 1 })).toMatchObject({
      events: [{ seq: 2 }],
      next: 2,
    })
    expect(store.readEvents({ limit: 10 }).next).toBeUndefined()
    expect(() => store.readEvents({ since: -1 })).toThrow(BotError)
    expect(() => store.readEvents({ since: 1.5 })).toThrow(BotError)
    expect(() => store.readEvents({ limit: 0 })).toThrow(BotError)
  })

  it('writes Run changes and events atomically and validates event targets', () => {
    const store = new MemoryRunStore()
    const run = sampleRun({ id: 'RUN-1' })
    const event = { kind: 'run/queued' as const, itemId: 'ITM-1', runId: 'RUN-1', botId: 'BOT-1', payload: { actor: 'user:owner', at: 1, attempt: 1 } }
    store.insertRun(run, [event])
    expect(() => store.insertRun(run, [{ ...event, kind: 'run/started' as const, runId: 'RUN-1' }]))
      .toThrow('Run RUN-1 already exists')
    expect(store.readEvents().events).toHaveLength(1)

    expect(() => store.putRun(sampleRun({ id: 'RUN-2' }), [event])).toThrow('Run RUN-2 not found')
    expect(store.readEvents().events).toHaveLength(1)
    expect(() => store.putRun({ ...run, updatedAt: 50 }, [event])).toThrow('Run RUN-1 updatedAt moved backwards')
    expect(store.readEvents().events).toHaveLength(1)

    expect(() => store.putRun({ ...run, updatedAt: 200 }, [{
      ...event,
      kind: 'bot/created',
      payload: { actor: 'user:owner', at: 1, name: 'One', folder: 'one', preset: 'default' },
    }])).toThrow('Run RUN-1 cannot append bot/created')
    expect(() => store.putRun({ ...run, updatedAt: 200 }, [{ ...event, runId: 'RUN-9' }]))
      .toThrow('event run/queued does not target Run RUN-1')
    expect(() => store.putRun({ ...run, updatedAt: 200 }, [{ ...event, botId: 'BOT-9' }]))
      .toThrow('event run/queued does not match Bot BOT-1')
    expect(store.readEvents().events).toHaveLength(1)

    store.putRun({ ...run, status: 'running', updatedAt: 300 }, [{
      kind: 'run/started', itemId: 'ITM-1', runId: 'RUN-1', botId: 'BOT-1',
      payload: { actor: 'bot:BOT-1', at: 300, attempt: 1, sessionId: 'matter-RUN-1-1' },
    }])
    expect(store.readEvents().events.map(e => e.seq)).toEqual([1, 2])
    expect(store.getRun('RUN-1')?.status).toBe('running')
    expect(store.appendEvent({ kind: 'bot/created', botId: 'BOT-1', payload: { actor: 'user:owner', at: 400, name: 'One', folder: 'one', preset: 'default' } }).seq).toBe(3)
  })
})
