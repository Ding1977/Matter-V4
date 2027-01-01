import { afterEach, describe, expect, it, vi } from 'vitest'
import { NotificationService } from '../src/service.ts'
import { MemoryNotificationStore } from '../src/store.ts'
import {
  DEFAULT_POLL_INTERVAL_MS,
  DecisionWatcher,
  OPEN_DECISION_WHERE,
  WATCHED_EVENT_KINDS,
  isOpenDecision,
  isWatchedEventKind,
} from '../src/watcher.ts'
import {
  FakeDecisionSource,
  answeredDecisionOf,
  createClock,
  openDecisionOf,
  plainItemOf,
} from './helpers.ts'

function createWatcher(options: {
  pollIntervalMs?: number
  onError?: (error: unknown) => void
} = {}): {
  source: FakeDecisionSource
  service: NotificationService
  watcher: DecisionWatcher
  clock: ReturnType<typeof createClock>
} {
  const source = new FakeDecisionSource()
  const store = new MemoryNotificationStore()
  const clock = createClock()
  const service = new NotificationService({ store, now: clock.read })
  service.registerAdapter({
    channel: 'memory',
    send: () => undefined,
  })
  const watcher = new DecisionWatcher({
    item: source,
    notifications: service,
    ...(options.pollIntervalMs === undefined ? {} : { pollIntervalMs: options.pollIntervalMs }),
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  })
  return { source, service, watcher, clock }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('decision watcher predicates', () => {
  it('detects open decisions and watched event kinds', () => {
    expect(DEFAULT_POLL_INTERVAL_MS).toBe(100)
    expect(WATCHED_EVENT_KINDS).toEqual(['item/created', 'item/updated', 'capability/attached'])
    expect(OPEN_DECISION_WHERE).toEqual([{ path: 'decision.state', op: 'eq', value: 'open' }])
    expect(isOpenDecision(openDecisionOf())).toBe(true)
    expect(isOpenDecision(answeredDecisionOf())).toBe(false)
    expect(isOpenDecision(plainItemOf())).toBe(false)
    expect(isOpenDecision({
      id: 'ITM-2',
      title: 'No fields',
      capabilities: ['decision'],
      fields: {},
    })).toBe(false)
    expect(isWatchedEventKind('item/created')).toBe(true)
    expect(isWatchedEventKind('item/updated')).toBe(true)
    expect(isWatchedEventKind('capability/attached')).toBe(true)
    expect(isWatchedEventKind('capability/detached')).toBe(false)
    expect(isWatchedEventKind('other')).toBe(false)
  })
})

describe('DecisionWatcher', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('scans existing open decisions on mount with the query shape and pagination', async () => {
    const { source, service, watcher } = createWatcher()
    source.put(openDecisionOf('ITM-1'))
    source.put(openDecisionOf('ITM-2'))
    source.put(plainItemOf('ITM-3'))
    source.put(answeredDecisionOf('ITM-4'))
    source.listPageSize = 1

    await watcher.start()
    expect(source.listQueries).toHaveLength(2)
    expect(source.listQueries[0]).toMatchObject({
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      limit: 500,
    })
    expect(source.listQueries[0]).not.toHaveProperty('cursor')
    expect(source.listQueries[1]?.cursor).toBeTypeOf('string')
    expect(service.list().notifications.map(item => item.decisionItemId)).toEqual(['ITM-1', 'ITM-2'])
    expect(source.getCalls).toEqual(['ITM-1', 'ITM-2'])
    watcher.dispose()
  })

  it('anchors the cursor at mount tail and skips pre-mount events during polling', async () => {
    const { source, service, watcher } = createWatcher()
    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    source.emit('item/updated', 'ITM-1')
    source.eventPageSize = 1

    await watcher.start()
    expect(service.list().notifications).toHaveLength(1)
    expect(source.readQueries.length).toBeGreaterThanOrEqual(3)
    source.getCalls.length = 0
    await watcher.step()
    expect(source.getCalls).toEqual([])
    expect(service.list().notifications).toHaveLength(1)
    watcher.dispose()
  })

  it('discovers open decisions from created, updated, and capability/attached events', async () => {
    const { source, service, watcher } = createWatcher()
    await watcher.start()

    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    await watcher.step()
    expect(service.list().notifications.map(item => item.decisionItemId)).toEqual(['ITM-1'])

    source.put(openDecisionOf('ITM-2'))
    source.emit('item/updated', 'ITM-2')
    await watcher.step()
    expect(service.list().notifications.map(item => item.decisionItemId)).toEqual(['ITM-1', 'ITM-2'])

    source.put(plainItemOf('ITM-3'))
    source.emit('item/created', 'ITM-3')
    await watcher.step()
    expect(service.list().notifications).toHaveLength(2)

    source.put(openDecisionOf('ITM-3'))
    source.emit('capability/attached', 'ITM-3')
    await watcher.step()
    expect(service.list().notifications.map(item => item.decisionItemId)).toEqual(['ITM-1', 'ITM-2', 'ITM-3'])
    watcher.dispose()
  })

  it('ignores detached events, missing items, answered decisions, and non-open updates', async () => {
    const { source, service, watcher } = createWatcher()
    await watcher.start()

    source.put(openDecisionOf('ITM-1'))
    source.emit('capability/detached', 'ITM-1')
    source.emit('item/created', 'ITM-404')
    source.put(answeredDecisionOf('ITM-2'))
    source.emit('item/created', 'ITM-2')
    source.put(plainItemOf('ITM-3'))
    source.emit('item/updated', 'ITM-3')
    await watcher.step()
    expect(service.list().notifications).toEqual([])

    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    source.emit('item/updated', 'ITM-1')
    await watcher.step()
    expect(service.list().notifications).toHaveLength(1)
    expect(source.getCalls.filter(id => id === 'ITM-1')).toHaveLength(1)

    source.put(answeredDecisionOf('ITM-1'))
    source.emit('item/updated', 'ITM-1')
    await watcher.step()
    expect(service.list().notifications).toHaveLength(1)
    watcher.dispose()
  })

  it('does not deliver an answered decision created and answered before a poll', async () => {
    const { source, service, watcher } = createWatcher()
    await watcher.start()

    source.put(answeredDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    source.emit('item/updated', 'ITM-1')
    await watcher.step()
    expect(service.list().notifications).toEqual([])
    watcher.dispose()
  })

  it('deduplicates repeated events and later scans for the same decision', async () => {
    const { source, service, watcher } = createWatcher()
    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')

    await watcher.start()
    await watcher.step()
    await watcher.scan()
    source.emit('item/updated', 'ITM-1')
    await watcher.step()
    expect(service.list().notifications).toHaveLength(1)
    watcher.dispose()
  })

  it('reads event pages incrementally during polling', async () => {
    const { source, service, watcher } = createWatcher()
    await watcher.start()
    source.eventPageSize = 1

    source.put(openDecisionOf('ITM-1'))
    source.put(openDecisionOf('ITM-2'))
    source.emit('item/created', 'ITM-1')
    source.emit('item/updated', 'ITM-2')
    const before = source.readQueries.length
    await watcher.step()
    expect(source.readQueries.length - before).toBeGreaterThanOrEqual(2)
    expect(service.list().notifications.map(item => item.decisionItemId)).toEqual(['ITM-1', 'ITM-2'])
    watcher.dispose()
  })

  it('polls on the configured interval and stops after dispose', async () => {
    vi.useFakeTimers()
    const { source, service, watcher } = createWatcher({ pollIntervalMs: 50 })
    await watcher.start()
    await watcher.start()

    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    await vi.advanceTimersByTimeAsync(50)
    await flush()
    expect(service.list().notifications).toHaveLength(1)

    watcher.dispose()
    watcher.dispose()
    source.put(openDecisionOf('ITM-2'))
    source.emit('item/created', 'ITM-2')
    await vi.advanceTimersByTimeAsync(200)
    await flush()
    expect(service.list().notifications).toHaveLength(1)
  })

  it('uses the default poll interval when no override is provided', async () => {
    vi.useFakeTimers()
    const { source, service, watcher } = createWatcher()
    await watcher.start()
    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    await vi.advanceTimersByTimeAsync(99)
    await flush()
    expect(service.list().notifications).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await flush()
    expect(service.list().notifications).toHaveLength(1)
    watcher.dispose()
  })

  it('isolates scan, read, and item lookup failures and reports them', async () => {
    const errors: unknown[] = []
    const { source, service, watcher } = createWatcher({
      onError: (error) => errors.push(error),
    })

    source.listError = new Error('list failed')
    await watcher.scan()
    expect(errors).toEqual([source.listError])
    source.listError = undefined

    source.readError = new Error('read failed')
    await watcher.step()
    expect(errors[1]).toBe(source.readError)
    source.readError = undefined

    source.put(openDecisionOf('ITM-1'))
    source.put(openDecisionOf('ITM-2'))
    source.emit('item/created', 'ITM-1')
    source.emit('item/created', 'ITM-2')
    const originalGet = source.get.bind(source)
    source.get = (id) => {
      if (id === 'ITM-1') throw new Error('get failed')
      return originalGet(id)
    }
    await watcher.step()
    expect((errors[2] as Error).message).toBe('get failed')
    expect(service.list().notifications.map(item => item.decisionItemId)).toEqual(['ITM-2'])

    const failingScan = createWatcher({ onError: (error) => errors.push(error) })
    failingScan.source.put(openDecisionOf('ITM-4'))
    failingScan.source.get = () => {
      throw new Error('scan get failed')
    }
    await failingScan.watcher.scan()
    expect(errors.some(error => (error as Error).message === 'scan get failed')).toBe(true)
    failingScan.watcher.dispose()
    watcher.dispose()
  })

  it('starts the timer even when cursor initialization fails', async () => {
    vi.useFakeTimers()
    const errors: unknown[] = []
    const { source, service, watcher } = createWatcher({
      onError: (error) => errors.push(error),
      pollIntervalMs: 30,
    })
    source.readError = new Error('cursor failed')
    await watcher.start()
    expect(errors).toEqual([source.readError])
    source.readError = undefined
    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    await vi.advanceTimersByTimeAsync(30)
    await flush()
    expect(errors).toHaveLength(1)
    expect(service.list().notifications).toHaveLength(1)
    watcher.dispose()
  })

  it('discards errors without an onError hook and tolerates a throwing onError', async () => {
    const quiet = createWatcher()
    quiet.source.readError = new Error('quiet failure')
    await quiet.watcher.step()
    quiet.watcher.dispose()

    const loud = createWatcher({
      onError: () => {
        throw new Error('reporter failed')
      },
    })
    loud.source.readError = new Error('read failed')
    await loud.watcher.step()
    loud.watcher.dispose()
  })
})
