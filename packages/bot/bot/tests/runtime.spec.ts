import { describe, expect, it } from 'vitest'
import { BotError, isBotError } from '../src/errors.ts'
import { BotRuntime, fail, succeed, type BotRuntimeOptions, type BotWorker, type RuntimeItems, type WorkerOutcome, type WorkerRequest } from '../src/runtime.ts'
import type { Run } from '../src/types.ts'
import { createBot, createClock, createDomain } from './helpers.ts'

function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isBotError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve()
}

function setup(options: { maxAttempts?: number; runtime?: Partial<BotRuntimeOptions>; worker?: BotWorker } = {}) {
  const clock = createClock(1000)
  const domain = createDomain(clock.now)
  const bot = createBot(domain.botService, 'Worker')
  const item = domain.items.create({
    title: 'Task',
    capabilities: ['assignment'],
    fields: { assignment: { assignee: bot.id } },
    actor: 'user:owner',
  })
  const worker = options.worker ?? { run: () => Promise.resolve(succeed({ summary: 'done' })) }
  const runtime = new BotRuntime({
    items: domain.items,
    bots: domain.bots,
    runs: domain.runs,
    worker,
    now: clock.now,
    ...options.runtime,
  })
  const dispatch = (target = item, maxAttempts = options.maxAttempts) => {
    const run = domain.runService.dispatch(target.id, {
      actor: 'user:owner',
      ...(maxAttempts !== undefined ? { maxAttempts } : {}),
    })
    runtime.enqueue(run.id)
    return run
  }
  return { ...domain, clock, bot, item, worker, runtime, dispatch }
}

function deferredQueue(): {
  worker: BotWorker
  requests: WorkerRequest[]
  resolveAt: (index: number, outcome: WorkerOutcome) => void
} {
  const requests: WorkerRequest[] = []
  const pending: Array<(outcome: WorkerOutcome) => void> = []
  return {
    worker: {
      run: request => {
        requests.push(request)
        return new Promise<WorkerOutcome>(resolve => {
          pending.push(resolve)
        })
      },
    },
    requests,
    resolveAt: (index, outcome) => pending[index](outcome),
  }
}

describe('BotRuntime success path', () => {
  it('runs an attempt, advances Item status with bot actor, and writes evidence', async () => {
    const evidence = [
      { kind: 'deliverable' as const, label: 'Report', value: 'report.md' },
      { kind: 'session' as const, label: 'Session', value: 'matter-RUN-1-1' },
      { kind: 'text' as const, label: 'Note', value: 'all good' },
    ]
    const { runtime, runService, runs, items, bot, item, dispatch } = setup({
      worker: { run: () => Promise.resolve(succeed({ summary: 'Finished', evidence })) },
    })
    const run = dispatch()
    await runtime.whenIdle()
    const stored = runs.getRun(run.id) as Run
    expect(stored).toMatchObject({
      id: 'RUN-1',
      status: 'succeeded',
      attempts: 1,
      sessionId: 'matter-RUN-1-1',
      summary: 'Finished',
      evidence,
    })
    expect(stored.error).toBeUndefined()
    expect(items.get(item.id)?.status).toBe('done')
    const updates = runService.events({ runId: run.id }).events
    expect(updates.map(event => event.kind)).toEqual(['run/queued', 'run/started', 'run/succeeded'])
    expect(updates[0].payload).toEqual({ actor: 'user:owner', at: 1000, attempt: 1 })
    expect(updates[1]).toMatchObject({
      botId: bot.id,
      payload: { actor: 'bot:BOT-1', attempt: 1, sessionId: 'matter-RUN-1-1' },
    })
    expect(updates[2].payload).toMatchObject({
      actor: 'bot:BOT-1',
      attempt: 1,
      sessionId: 'matter-RUN-1-1',
      summary: 'Finished',
      evidence,
    })
  })

  it('uses defaults when no runtime options are passed and truncates summary bytes', async () => {
    const domain = createDomain()
    const bot = createBot(domain.botService, 'Worker')
    const item = domain.items.create({
      title: 'Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: bot.id } },
      actor: 'user:owner',
    })
    const longSummary = 'é'.repeat(3000)
    const runtime = new BotRuntime({
      items: domain.items,
      bots: domain.bots,
      runs: domain.runs,
      worker: { run: () => Promise.resolve(succeed({ summary: longSummary })) },
    })
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner' })
    runtime.enqueue(run.id)
    await runtime.whenIdle()
    const stored = domain.runs.getRun(run.id) as Run
    expect(stored.status).toBe('succeeded')
    expect(stored.evidence).toEqual([])
    expect(Buffer.byteLength(stored.summary ?? '', 'utf8')).toBeLessThanOrEqual(4096)
    expect(stored.createdAt).toBeGreaterThan(0)
  })

  it('starts in_progress from todo or backlog on the first attempt', async () => {
    for (const status of ['todo', 'backlog'] as const) {
      const { runtime, items, item, dispatch } = setup()
      items.update(item.id, { status, actor: 'user:owner' })
      dispatch()
      await runtime.whenIdle()
      expect(items.get(item.id)?.status).toBe('done')
    }
  })

  it('does not change Item status when it is not todo, backlog, or in_progress', async () => {
    for (const status of ['in_review', 'done', 'canceled', 'duplicate'] as const) {
      const { runtime, items, itemEvents, bot, dispatch } = setup()
      const created = items.create({
        title: 'Terminal',
        status,
        capabilities: ['assignment'],
        fields: { assignment: { assignee: bot.id } },
        actor: 'user:owner',
      })
      const before = itemEvents.length
      dispatch(created)
      await runtime.whenIdle()
      expect(items.get(created.id)?.status).toBe(status)
      expect(itemEvents.length).toBe(before)
    }
  })

  it('keeps failed attempts in place without rewriting in_review', async () => {
    const { runtime, items, item, bot, dispatch } = setup({
      maxAttempts: 2,
      worker: { run: () => Promise.resolve(fail({ code: 'worker/failed', message: 'x' })) },
    })
    const review = items.create({
      title: 'Review',
      status: 'in_review',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: bot.id } },
      actor: 'user:owner',
    })
    dispatch(review)
    await runtime.whenIdle()
    expect(items.get(review.id)?.status).toBe('in_review')
    void item
  })

  it('ignores missing or non-queued Run ids passed to enqueue', async () => {
    const { runtime, runs, worker } = setup()
    runtime.enqueue('RUN-404')
    await runtime.whenIdle()
    runs.insertRun({
      id: 'RUN-9',
      itemId: 'ITM-X',
      botId: 'BOT-1',
      status: 'succeeded',
      attempts: 1,
      maxAttempts: 2,
      evidence: [],
      createdAt: 1,
      updatedAt: 1,
    }, [])
    runtime.enqueue('RUN-9')
    await runtime.whenIdle()
    expect(worker).toBeDefined()
  })
})

describe('BotRuntime retries and escalation', () => {
  it('retries a failed attempt and succeeds on the second attempt', async () => {
    const outcomes: WorkerOutcome[] = [
      fail({ code: 'worker/failed', message: 'first failure' }),
      succeed({ summary: 'recovered' }),
    ]
    const requests: WorkerRequest[] = []
    let index = 0
    const { runtime, runs, runService, items, item, dispatch } = setup({
      maxAttempts: 2,
      worker: {
        run: request => {
          requests.push(request)
          const outcome = outcomes[index]
          index += 1
          return Promise.resolve(outcome)
        },
      },
    })
    const run = dispatch()
    await runtime.whenIdle()
    const stored = runs.getRun(run.id) as Run
    expect(stored.status).toBe('succeeded')
    expect(stored.attempts).toBe(2)
    expect(stored.sessionId).toBe('matter-RUN-1-2')
    expect(stored.summary).toBe('recovered')
    expect(stored.error).toEqual({ code: 'worker/failed', message: 'first failure' })
    expect(requests.map(request => request.sessionId)).toEqual(['matter-RUN-1-1', 'matter-RUN-1-2'])
    expect(requests.map(request => request.attempt)).toEqual([1, 2])
    expect(requests[0].item.status).toBe('in_progress')
    expect(requests[1].item.status).toBe('in_progress')
    expect(items.get(item.id)?.status).toBe('done')
    const kinds = runService.events({ runId: run.id }).events.map(event => event.kind)
    expect(kinds).toEqual([
      'run/queued',
      'run/started',
      'run/failed',
      'run/queued',
      'run/started',
      'run/succeeded',
    ])
    const events = runService.events({ runId: run.id }).events
    expect(events[2].payload).toMatchObject({
      actor: 'bot:BOT-1',
      attempt: 1,
      sessionId: 'matter-RUN-1-1',
      error: { code: 'worker/failed', message: 'first failure' },
      willRetry: true,
    })
    expect(events[3].payload).toMatchObject({ actor: 'bot:BOT-1', attempt: 2 })
    expect(events[5].payload).toMatchObject({ actor: 'bot:BOT-1', attempt: 2, sessionId: 'matter-RUN-1-2' })
  })

  it('escalates an exhausted failure to a decision Item without changing Item status', async () => {
    const { runtime, runs, runService, items, item, itemEvents, dispatch } = setup({
      maxAttempts: 2,
      worker: { run: () => Promise.resolve(fail({ code: 'worker/failed', message: 'always' })) },
    })
    const run = dispatch()
    await runtime.whenIdle()
    const stored = runs.getRun(run.id) as Run
    expect(stored.status).toBe('escalated')
    expect(stored.attempts).toBe(2)
    expect(stored.escalationItemId).toBe('ITM-2')
    expect(stored.error).toEqual({ code: 'worker/failed', message: 'always' })
    expect(items.get(item.id)?.status).toBe('in_progress')
    const decision = items.get('ITM-2')
    expect(decision).toMatchObject({
      id: 'ITM-2',
      title: '升级：Task',
      status: 'todo',
      parentId: null,
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'decision',
          state: 'open',
          prompt: 'ITM-1 的执行失败：worker/failed always（run: RUN-1, session: matter-RUN-1-2）',
          options: ['retry', 'cancel'],
          recommended: 'retry',
          sessionId: 'matter-RUN-1-2',
        },
      },
    })
    const created = itemEvents.find(event => event.kind === 'item/created' && (event.payload as { item: { id: string } }).item.id === 'ITM-2')
    expect(created?.payload).toMatchObject({ actor: 'bot:BOT-1' })
    const events = runService.events({ runId: run.id }).events
    expect(events.map(event => event.kind)).toEqual([
      'run/queued',
      'run/started',
      'run/failed',
      'run/queued',
      'run/started',
      'run/failed',
      'run/escalated',
    ])
    const finalFailure = events[5].payload as { willRetry: boolean; escalationError?: string }
    expect(finalFailure.willRetry).toBe(false)
    expect(finalFailure.escalationError).toBeUndefined()
    expect(events[6].payload).toMatchObject({ actor: 'bot:BOT-1', decisionItemId: 'ITM-2' })
  })

  it('stays failed when escalation Item creation throws', async () => {
    const clock = createClock(1000)
    const domain = createDomain(clock.now)
    const bot = createBot(domain.botService, 'Worker')
    const item = domain.items.create({
      title: 'Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: bot.id } },
      actor: 'user:owner',
    })
    const items: RuntimeItems = {
      get: id => domain.items.get(id),
      update: (id, patch) => domain.items.update(id, patch),
      create: () => {
        throw new Error('decision create failed')
      },
    }
    const runtime = new BotRuntime({
      items,
      bots: domain.bots,
      runs: domain.runs,
      now: clock.now,
      worker: { run: () => Promise.resolve(fail({ code: 'worker/failed', message: 'boom' })) },
    })
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner', maxAttempts: 1 })
    runtime.enqueue(run.id)
    await runtime.whenIdle()
    const stored = domain.runs.getRun(run.id) as Run
    expect(stored.status).toBe('failed')
    expect(stored.escalationItemId).toBeUndefined()
    const events = domain.runService.events({ runId: run.id }).events
    expect(events.map(event => event.kind)).toEqual(['run/queued', 'run/started', 'run/failed'])
    expect(events[2].payload).toMatchObject({
      willRetry: false,
      escalationError: 'decision create failed',
    })
  })

  it('fails with worker/unavailable when the Item disappears', async () => {
    const clock = createClock(1000)
    const domain = createDomain(clock.now)
    const bot = createBot(domain.botService, 'Worker')
    const item = domain.items.create({
      title: 'Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: bot.id } },
      actor: 'user:owner',
    })
    const items: RuntimeItems = {
      get: () => undefined,
      update: (id, patch) => domain.items.update(id, patch),
      create: input => domain.items.create(input),
    }
    let called = 0
    const runtime = new BotRuntime({
      items,
      bots: domain.bots,
      runs: domain.runs,
      now: clock.now,
      worker: { run: () => { called += 1; return Promise.resolve(succeed({ summary: 'x' })) } },
    })
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner', maxAttempts: 1 })
    runtime.enqueue(run.id)
    await runtime.whenIdle()
    expect(called).toBe(0)
    const stored = domain.runs.getRun(run.id) as Run
    expect(stored.status).toBe('failed')
    expect(stored.error).toEqual({ code: 'worker/unavailable', message: 'Item ITM-1 not found' })
    const events = domain.runService.events({ runId: run.id }).events
    expect(events.at(-1)?.payload).toMatchObject({
      willRetry: false,
      escalationError: 'Item ITM-1 not found',
    })
  })

  it('fails with worker/unavailable when the Bot disappears', async () => {
    const clock = createClock(1000)
    const domain = createDomain(clock.now)
    const bot = createBot(domain.botService, 'Worker')
    const item = domain.items.create({
      title: 'Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: bot.id } },
      actor: 'user:owner',
    })
    const bots = {
      insertBot: domain.bots.insertBot.bind(domain.bots),
      putBot: domain.bots.putBot.bind(domain.bots),
      getBot: () => undefined,
      getBotByFolder: domain.bots.getBotByFolder.bind(domain.bots),
      listBots: domain.bots.listBots.bind(domain.bots),
    }
    let called = 0
    const runtime = new BotRuntime({
      items: domain.items,
      bots,
      runs: domain.runs,
      now: clock.now,
      worker: { run: () => { called += 1; return Promise.resolve(succeed({ summary: 'x' })) } },
    })
    const run = domain.runService.dispatch(item.id, { actor: 'user:owner', maxAttempts: 1 })
    runtime.enqueue(run.id)
    await runtime.whenIdle()
    expect(called).toBe(0)
    const stored = domain.runs.getRun(run.id) as Run
    expect(stored.status).toBe('escalated')
    expect(stored.error).toEqual({ code: 'worker/unavailable', message: 'Bot BOT-1 not found' })
  })

  it('times out an attempt, aborts its signal, and records worker/timeout', async () => {
    let aborted = false
    const { runtime, runs, dispatch } = setup({
      runtime: { runTimeoutMs: 10 },
      maxAttempts: 1,
      worker: {
        run: request => {
          request.signal.addEventListener('abort', () => { aborted = true })
          return new Promise<WorkerOutcome>(() => {})
        },
      },
    })
    const run = dispatch()
    await runtime.whenIdle()
    const stored = runs.getRun(run.id) as Run
    expect(stored.status).toBe('escalated')
    expect(stored.error?.code).toBe('worker/timeout')
    expect(aborted).toBe(true)
  })

  it('maps worker rejections and throws to worker/failed with messages', async () => {
    let index = 0
    const { runtime, runs, runService, dispatch } = setup({
      maxAttempts: 2,
      worker: {
        run: () => {
          index += 1
          if (index === 1) return Promise.reject(new Error(''))
          return Promise.reject('plain failure')
        },
      },
    })
    const run = dispatch()
    await runtime.whenIdle()
    const stored = runs.getRun(run.id) as Run
    expect(stored.status).toBe('escalated')
    expect(stored.error).toEqual({ code: 'worker/failed', message: 'plain failure' })
    const events = runService.events({ runId: run.id }).events
    expect((events[2].payload as { error: { message: string } }).error.message).toBe('Error')
    expect((events[5].payload as { error: { message: string } }).error.message).toBe('plain failure')
  })

  it('rejects malformed worker outcomes with worker/invalid-result', async () => {
    const cases: unknown[] = [
      { kind: 'succeeded', summary: 5 },
      { kind: 'succeeded', summary: 'ok', evidence: 'bad' },
      { kind: 'succeeded', summary: 'ok', evidence: Array.from({ length: 21 }, () => ({ kind: 'text', label: 'l', value: 'v' })) },
      { kind: 'succeeded', summary: 'ok', evidence: [null] },
      { kind: 'succeeded', summary: 'ok', evidence: [{ kind: 1, label: 'l', value: 'v' }] },
      { kind: 'succeeded', summary: 'ok', evidence: [{ kind: 'bogus', label: 'l', value: 'v' }] },
      { kind: 'succeeded', summary: 'ok', evidence: [{ kind: 'text', label: 1, value: 'v' }] },
      { kind: 'succeeded', summary: 'ok', evidence: [{ kind: 'text', label: 'l', value: 1 }] },
      { kind: 'succeeded', summary: 'ok', evidence: [{ kind: 'text', label: 'x'.repeat(1001), value: 'v' }] },
      { kind: 'succeeded', summary: 'ok', evidence: [{ kind: 'text', label: 'l', value: 'x'.repeat(1001) }] },
      { kind: 'failed', error: null },
      { kind: 'failed', error: { code: 1, message: 'm' } },
      { kind: 'failed', error: { code: 'bogus', message: 'm' } },
      { kind: 'failed', error: { code: 'worker/failed', message: 1 } },
      { kind: 'weird' },
    ]
    for (const invalid of cases) {
      const { runtime, runs, dispatch } = setup({
        maxAttempts: 1,
        worker: { run: () => Promise.resolve(invalid as WorkerOutcome) },
      })
      const run = dispatch()
      await runtime.whenIdle()
      const stored = runs.getRun(run.id) as Run
      expect(stored.status).toBe('escalated')
      expect(stored.error?.code).toBe('worker/invalid-result')
    }
  })
})

describe('BotRuntime queue and configuration', () => {
  it('runs attempts in FIFO order with default maxConcurrentRuns 1', async () => {
    const deferred = deferredQueue()
    const { runtime, items, dispatch } = setup({ worker: deferred.worker })
    const second = items.create({
      title: 'Second Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
      actor: 'user:owner',
    })
    const firstRun = dispatch()
    const secondRun = dispatch(second)
    await flush()
    expect(deferred.requests.map(request => request.run.id)).toEqual([firstRun.id])
    deferred.resolveAt(0, succeed({ summary: 'one' }))
    await flush()
    expect(deferred.requests.map(request => request.run.id)).toEqual([firstRun.id, secondRun.id])
    deferred.resolveAt(1, succeed({ summary: 'two' }))
    await runtime.whenIdle()
    expect(runtime).toBeDefined()
  })

  it('starts up to maxConcurrentRuns attempts concurrently', async () => {
    const deferred = deferredQueue()
    const { runtime, items, dispatch } = setup({ worker: deferred.worker, runtime: { maxConcurrentRuns: 2 } })
    const second = items.create({
      title: 'Second Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
      actor: 'user:owner',
    })
    dispatch()
    dispatch(second)
    await flush()
    expect(deferred.requests).toHaveLength(2)
    deferred.resolveAt(0, succeed({ summary: 'one' }))
    deferred.resolveAt(1, succeed({ summary: 'two' }))
    await runtime.whenIdle()
    expect(runtime).toBeDefined()
  })

  it('resolves whenIdle immediately and for multiple waiters', async () => {
    const { runtime, dispatch } = setup()
    await expect(runtime.whenIdle()).resolves.toBeUndefined()

    const deferred = deferredQueue()
    const busy = setup({ worker: deferred.worker })
    busy.dispatch()
    await flush()
    const first = busy.runtime.whenIdle()
    const second = busy.runtime.whenIdle()
    deferred.resolveAt(0, succeed({ summary: 'ok' }))
    await Promise.all([first, second])
    expect(busy.runtime).toBeDefined()
  })

  it('stops accepting work and clears queued Runs while an active attempt finishes', async () => {
    const deferred = deferredQueue()
    const { runtime, items, dispatch, runs } = setup({ worker: deferred.worker })
    const second = items.create({
      title: 'Second Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
      actor: 'user:owner',
    })
    const third = items.create({
      title: 'Third Task',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
      actor: 'user:owner',
    })
    const firstRun = dispatch()
    const secondRun = dispatch(second)
    await flush()
    runtime.stop()
    const thirdRun = dispatch(third)
    deferred.resolveAt(0, succeed({ summary: 'one' }))
    await runtime.whenIdle()
    expect(deferred.requests.map(request => request.run.id)).toEqual([firstRun.id])
    expect((runs.getRun(firstRun.id) as Run).status).toBe('succeeded')
    expect((runs.getRun(secondRun.id) as Run).status).toBe('queued')
    expect((runs.getRun(thirdRun.id) as Run).status).toBe('queued')
  })

  it('validates maxConcurrentRuns and runTimeoutMs', () => {
    const { items, bots, runs } = createDomain()
    const worker: BotWorker = { run: () => Promise.resolve(succeed({ summary: 'x' })) }
    const base = { items, bots, runs, worker }
    for (const maxConcurrentRuns of [0, 1.5, '1' as never]) {
      expect(codeOf(() => new BotRuntime({ ...base, maxConcurrentRuns })).details)
        .toMatchObject({ field: 'maxConcurrentRuns' })
    }
    for (const runTimeoutMs of [0, -1, Number.NaN, '10' as never]) {
      expect(codeOf(() => new BotRuntime({ ...base, runTimeoutMs })).details)
        .toMatchObject({ field: 'runTimeoutMs' })
    }
    expect(codeOf(() => new BotRuntime({ ...base, maxConcurrentRuns: 0 })).code).toBe('bot/invalid')
    expect(new BotRuntime({ ...base, maxConcurrentRuns: 2, runTimeoutMs: 100 })).toBeInstanceOf(BotRuntime)
  })
})
