import { describe, expect, it } from 'vitest'
import { memoryAdapter } from '../src/adapters.ts'
import { NotificationError } from '../src/errors.ts'
import { NotificationService } from '../src/service.ts'
import { MemoryNotificationStore } from '../src/store.ts'
import type { AdapterSendInput, NotificationAdapter } from '../src/types.ts'
import { createClock, notificationOf, queryOf } from './helpers.ts'

function failureOf(run: () => unknown): NotificationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(NotificationError)
    return error as NotificationError
  }
  throw new Error('expected a NotificationError')
}

function createService(options: {
  now?: () => number
  store?: MemoryNotificationStore
} = {}): {
  service: NotificationService
  store: MemoryNotificationStore
  clock: ReturnType<typeof createClock>
} {
  const store = options.store ?? new MemoryNotificationStore()
  const clock = createClock()
  const service = new NotificationService({
    store,
    now: options.now ?? clock.read,
  })
  return { service, store, clock }
}

describe('NotificationService', () => {
  it('lists notifications, acknowledges idempotently, and rejects unknown or malformed ids', () => {
    const { service, store, clock } = createService()
    const first = notificationOf()
    store.insertNotification(first)

    expect(service.list()).toEqual({ notifications: [first] })
    expect(service.list(queryOf({ limit: 10 }))).toEqual({ notifications: [first] })

    const acked = service.ack('NTF-1')
    expect(acked).toEqual({ ...first, ackAt: 1_000 })
    expect(service.list().notifications[0]?.ackAt).toBe(1_000)

    clock.value = 2_000
    expect(service.ack('NTF-1')).toEqual(acked)
    expect(service.list().notifications[0]?.ackAt).toBe(1_000)

    const missing = failureOf(() => service.ack('NTF-404'))
    expect(missing.code).toBe('notification/not-found')
    expect(missing.details).toEqual({ notificationId: 'NTF-404' })

    const malformed = failureOf(() => service.ack('CMT-1'))
    expect(malformed.code).toBe('notification/not-found')
    expect(malformed.details).toEqual({ notificationId: 'CMT-1' })

    const nonString = failureOf(() => service.ack(42 as never))
    expect(nonString.code).toBe('notification/not-found')
    expect(nonString.details).toEqual({ notificationId: '42' })
  })

  it('registers adapters, rejects duplicate channels, and clears adapters on dispose', () => {
    const { service } = createService()
    const disposeMemory = service.registerAdapter(memoryAdapter)
    expect(service.list()).toEqual({ notifications: [] })
    const custom: NotificationAdapter = { channel: 'custom', send: () => undefined }
    const disposeCustom = service.registerAdapter(custom)

    const duplicate = failureOf(() => service.registerAdapter(memoryAdapter))
    expect(duplicate.code).toBe('notification/invalid')
    expect(duplicate.details).toEqual({ field: 'channel', reason: 'channel memory is already registered' })

    disposeCustom()
    disposeMemory()
    disposeCustom()

    service.registerAdapter(memoryAdapter)
    service.dispose()
    expect(() => service.registerAdapter(memoryAdapter)).not.toThrow()
  })

  it('delivers each open decision once per registered channel and records adapter metadata', async () => {
    const { service, store } = createService()
    const seen: AdapterSendInput[] = []
    service.registerAdapter(memoryAdapter)
    service.registerAdapter({
      channel: 'custom',
      send: (input) => {
        seen.push(input)
      },
    })

    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual({
      notification: {
        id: 'NTF-2',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'custom',
        status: 'delivered',
        createdAt: 1_000,
      },
      decisionItemId: 'ITM-1',
      itemTitle: 'Decision ITM-1',
    })
    expect(service.list().notifications).toEqual([
      {
        id: 'NTF-1',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'memory',
        status: 'delivered',
        createdAt: 1_000,
      },
      seen[0]?.notification,
    ])
    expect(store.hasNotification('ITM-1', 'memory')).toBe(true)
    expect(store.hasNotification('ITM-1', 'custom')).toBe(true)

    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(seen).toHaveLength(1)
    expect(service.list().notifications).toHaveLength(2)

    await service.deliverOpenDecision({ id: 'ITM-2', title: 'Second decision' })
    expect(seen).toHaveLength(2)
    expect(service.list().notifications.map(item => item.id)).toEqual(['NTF-1', 'NTF-2', 'NTF-3', 'NTF-4'])
  })

  it('records failed deliveries without retrying or blocking other channels', async () => {
    const { service, store, clock } = createService()
    let failCalls = 0
    service.registerAdapter({
      channel: 'failing',
      send: () => {
        failCalls += 1
        throw new Error('channel down')
      },
    })
    service.registerAdapter(memoryAdapter)

    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(failCalls).toBe(1)
    expect(service.list().notifications).toEqual([
      {
        id: 'NTF-1',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'failing',
        status: 'failed',
        createdAt: 1_000,
        error: 'channel down',
      },
      {
        id: 'NTF-2',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'memory',
        status: 'delivered',
        createdAt: 1_000,
      },
    ])

    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(failCalls).toBe(1)
    expect(service.list().notifications).toHaveLength(2)

    clock.value = 2_000
    await service.deliverOpenDecision({ id: 'ITM-2', title: 'Second decision' })
    expect(failCalls).toBe(2)
    expect(store.listNotifications().notifications).toHaveLength(4)
  })

  it('records non-Error throws and isolates async rejection failures', async () => {
    const { service } = createService()
    service.registerAdapter({
      channel: 'string-throw',
      send: () => {
        throw 'plain failure'
      },
    })
    service.registerAdapter({
      channel: 'async-reject',
      send: () => Promise.reject(new Error('async down')),
    })

    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(service.list().notifications).toEqual([
      {
        id: 'NTF-1',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'string-throw',
        status: 'failed',
        createdAt: 1_000,
        error: 'plain failure',
      },
      {
        id: 'NTF-2',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'async-reject',
        status: 'failed',
        createdAt: 1_000,
        error: 'async down',
      },
    ])
  })

  it('deduplicates concurrent deliveries for the same decision and channel', async () => {
    const { service } = createService()
    let release: (() => void) | undefined
    let calls = 0
    service.registerAdapter({
      channel: 'slow',
      send: () => {
        calls += 1
        return new Promise<void>(resolve => {
          release = resolve
        })
      },
    })

    const first = service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    const second = service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(calls).toBe(1)
    release?.()
    await Promise.all([first, second])
    expect(service.list().notifications).toHaveLength(1)
    expect(calls).toBe(1)
  })

  it('uses Date.now by default for createdAt and ackAt', async () => {
    const store = new MemoryNotificationStore()
    const service = new NotificationService({ store })
    service.registerAdapter(memoryAdapter)
    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    const created = service.list().notifications[0]
    expect(created?.createdAt).toBeGreaterThan(0)
    expect(Number.isFinite(created?.createdAt)).toBe(true)
    if (created === undefined) throw new Error('expected notification')
    const acked = service.ack(created.id)
    expect(acked.ackAt).toBeGreaterThan(0)
  })

  it('delivers nothing when no adapters are registered', async () => {
    const { service } = createService()
    await service.deliverOpenDecision({ id: 'ITM-1', title: 'Decision ITM-1' })
    expect(service.list().notifications).toEqual([])
  })
})
