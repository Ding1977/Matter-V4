import { describe, expect, it } from 'vitest'
import { NotificationError } from '../src/errors.ts'
import { MemoryNotificationStore } from '../src/store.ts'
import { notificationOf } from './helpers.ts'

function failureOf(run: () => unknown): NotificationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(NotificationError)
    return error as NotificationError
  }
  throw new Error('expected a NotificationError')
}

function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function seed(
  store: MemoryNotificationStore,
  id: string,
  decisionItemId: string,
  createdAt: number,
  channel = 'memory',
): void {
  store.insertNotification(notificationOf({ id, decisionItemId, channel, createdAt }))
}

describe('MemoryNotificationStore', () => {
  it('allocates NTF-<n> ids, inserts, reads, checks pairs, and updates ackAt', () => {
    const store = new MemoryNotificationStore()
    expect(store.allocateNotificationId()).toBe('NTF-1')
    expect(store.allocateNotificationId()).toBe('NTF-2')
    expect(store.allocateNotificationId()).toBe('NTF-3')

    const first = notificationOf()
    store.insertNotification(first)
    expect(store.getNotification('NTF-1')).toEqual(first)
    expect(store.getNotification('NTF-404')).toBeUndefined()
    expect(store.hasNotification('ITM-1', 'memory')).toBe(true)
    expect(store.hasNotification('ITM-1', 'custom')).toBe(false)
    expect(store.hasNotification('ITM-2', 'memory')).toBe(false)

    const acked = store.ackNotification('NTF-1', 2_000)
    expect(acked).toEqual({ ...first, ackAt: 2_000 })
    expect(store.getNotification('NTF-1')).toEqual(acked)
    expect(() => store.ackNotification('NTF-404', 2_000)).toThrow('Notification NTF-404 does not exist')
  })

  it('rejects duplicate ids and duplicate decision/channel pairs', () => {
    const store = new MemoryNotificationStore()
    const first = notificationOf()
    store.insertNotification(first)
    expect(() => store.insertNotification(first)).toThrow('Notification NTF-1 already exists')
    expect(() =>
      store.insertNotification(notificationOf({ id: 'NTF-2', decisionItemId: 'ITM-1', channel: 'memory' })),
    ).toThrow('decision ITM-1 already notified on channel memory')

    store.insertNotification(notificationOf({ id: 'NTF-2', decisionItemId: 'ITM-1', channel: 'custom' }))
    store.insertNotification(notificationOf({ id: 'NTF-3', decisionItemId: 'ITM-2', channel: 'memory' }))
    expect(store.hasNotification('ITM-1', 'custom')).toBe(true)
    expect(store.hasNotification('ITM-2', 'memory')).toBe(true)
  })

  it('sorts, filters, and pages notifications ascending without gaps or duplicates', () => {
    const store = new MemoryNotificationStore()
    seed(store, 'NTF-3', 'ITM-3', 2_000)
    seed(store, 'NTF-1', 'ITM-1', 1_000)
    seed(store, 'NTF-10', 'ITM-10', 1_000)
    seed(store, 'NTF-2', 'ITM-2', 1_500)

    expect(store.listNotifications().notifications.map(item => item.id)).toEqual([
      'NTF-1',
      'NTF-10',
      'NTF-2',
      'NTF-3',
    ])
    expect(store.listNotifications({ limit: 4 }).next).toBeUndefined()
    const first = store.listNotifications({ limit: 2 })
    expect(first.notifications.map(item => item.id)).toEqual(['NTF-1', 'NTF-10'])
    expect(first.next).toBeTypeOf('string')
    const second = store.listNotifications({ limit: 2, cursor: first.next })
    expect(second.notifications.map(item => item.id)).toEqual(['NTF-2', 'NTF-3'])
    expect(second.next).toBeUndefined()

    const tieFirst = store.listNotifications({ limit: 1 })
    expect(tieFirst.notifications.map(item => item.id)).toEqual(['NTF-1'])
    expect(tieFirst.next).toBeTypeOf('string')
    const tieSecond = store.listNotifications({ limit: 1, cursor: tieFirst.next })
    expect(tieSecond.notifications.map(item => item.id)).toEqual(['NTF-10'])
    expect(tieSecond.next).toBeTypeOf('string')
  })

  it('applies the default list page size of 100 and caps explicit limits at 500', () => {
    const store = new MemoryNotificationStore()
    for (let index = 1; index <= 505; index += 1) {
      seed(store, `NTF-${String(index)}`, `ITM-${String(index)}`, index)
    }
    const defaults = store.listNotifications()
    expect(defaults.notifications).toHaveLength(100)
    expect(defaults.next).toBeTypeOf('string')
    const max = store.listNotifications({ limit: 500 })
    expect(max.notifications).toHaveLength(500)
    expect(max.next).toBeTypeOf('string')
    const last = store.listNotifications({ limit: 500, cursor: max.next })
    expect(last.notifications.map(item => item.id)).toEqual(['NTF-501', 'NTF-502', 'NTF-503', 'NTF-504', 'NTF-505'])
    expect(last.next).toBeUndefined()
  })

  it('rejects invalid list limits and cursors with notification/invalid', () => {
    const store = new MemoryNotificationStore()
    seed(store, 'NTF-1', 'ITM-1', 1_000)

    for (const limit of [0, 501, 1.5, 'ten' as never]) {
      const error = failureOf(() => store.listNotifications({ limit }))
      expect(error.code).toBe('notification/invalid')
      expect(error.details).toEqual({
        field: 'limit',
        reason: 'limit must be an integer between 1 and 500',
      })
    }

    const badMalformed = Buffer.from('not json', 'utf8').toString('base64url')
    const cases: readonly [string, string][] = [
      [badMalformed, 'cursor is not valid base64url JSON'],
      [encodeCursor({}), 'cursor must encode a [createdAt, id] array'],
      [encodeCursor([1]), 'cursor must encode exactly two values'],
      [encodeCursor(['x', 'NTF-1']), 'cursor createdAt must be a finite number'],
      [Buffer.from('[1e400,"NTF-1"]', 'utf8').toString('base64url'), 'cursor createdAt must be a finite number'],
      [encodeCursor([1, 2]), 'cursor id must be a string'],
    ]
    for (const [cursor, reason] of cases) {
      const error = failureOf(() => store.listNotifications({ cursor }))
      expect(error.code).toBe('notification/invalid')
      expect(error.details).toEqual({ field: 'cursor', reason })
    }
  })
})
