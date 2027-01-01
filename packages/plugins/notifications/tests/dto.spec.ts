import { describe, expect, it } from 'vitest'
import type {
  AdapterSendInput,
  Notification,
  NotificationAdapter,
  NotificationPage,
  NotificationQuery,
} from '../src/types.ts'
import { notificationOf } from './helpers.ts'

type Assert<T extends true> = T
type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false
type _NotificationKeys = Assert<
  keyof Notification extends
    'id' | 'decisionItemId' | 'kind' | 'channel' | 'status' | 'createdAt' | 'ackAt' | 'error'
    ? true
    : false
>
type _QueryKeys = Assert<keyof NotificationQuery extends 'limit' | 'cursor' ? true : false>
type _QueryNoActor = Assert<HasKey<NotificationQuery, 'actor'> extends false ? true : false>
type _AdapterKeys = Assert<keyof NotificationAdapter extends 'channel' | 'send' ? true : false>
type _SendInputKeys = Assert<
  keyof AdapterSendInput extends 'notification' | 'decisionItemId' | 'itemTitle' ? true : false
>

function isJsonSafe(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return false
  if (ancestors.has(value)) return false
  ancestors.add(value)
  const ok = Object.values(value as Record<string, unknown>).every(item => isJsonSafe(item, ancestors))
  ancestors.delete(value)
  return ok
}

describe('Notification wire DTOs', () => {
  it('round-trips Notification, list pages, and adapter inputs through JSON', () => {
    const delivered: Notification = notificationOf()
    const failed: Notification = notificationOf({
      id: 'NTF-2',
      decisionItemId: 'ITM-2',
      channel: 'custom',
      status: 'failed',
      error: 'channel down',
    })
    const acked: Notification = notificationOf({ ackAt: 2_000 })
    const page: NotificationPage = { notifications: [delivered, failed, acked], next: 'cursor-1' }
    const barePage: NotificationPage = { notifications: [] }
    const sendInput: AdapterSendInput = {
      notification: delivered,
      decisionItemId: delivered.decisionItemId,
      itemTitle: 'Decision ITM-1',
    }
    const payload = { delivered, failed, acked, page, barePage, sendInput }
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload)
    expect(isJsonSafe(payload)).toBe(true)
  })

  it('keeps request queries to limit and cursor only', () => {
    const query: NotificationQuery = { limit: 10, cursor: 'next-cursor' }
    const payload = { query }
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload)
    expect(query).not.toHaveProperty('actor')
    expect(query).not.toHaveProperty('owner')
    expect(isJsonSafe(payload)).toBe(true)
  })
})
