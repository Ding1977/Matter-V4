/**
 * Storage port and in-memory provider for Notification records.
 *
 * The store allocates `NTF-<n>` ids, rejects duplicate ids and duplicate
 * `(decisionItemId, channel)` pairs, updates `ackAt` in place, and pages
 * notifications ascending by `createdAt` then `id` with an opaque cursor.
 *
 * @module @matter/plugin-notifications/store
 */
import { NotificationError } from './errors.ts'
import {
  NOTIFICATION_LIMITS,
  type Notification,
  type NotificationPage,
  type NotificationQuery,
} from './types.ts'

/** Storage port for Notification records. */
export interface NotificationStore {
  /**
   * Allocate the next notification id.
   * @returns a fresh `NTF-<n>` id.
   */
  allocateNotificationId(): string
  /**
   * Insert one notification; reject duplicate ids and duplicate decision/channel pairs.
   * @param notification - fully built notification record.
   */
  insertNotification(notification: Notification): void
  /**
   * Read one notification by id.
   * @param notificationId - notification id.
   * @returns the notification, or `undefined` when absent.
   */
  getNotification(notificationId: string): Notification | undefined
  /**
   * Check whether a decision has already been recorded for one channel.
   * @param decisionItemId - decision Item id.
   * @param channel - delivery channel.
   * @returns whether a record exists for the pair.
   */
  hasNotification(decisionItemId: string, channel: string): boolean
  /**
   * Write `ackAt` on an existing notification.
   * @param notificationId - notification id.
   * @param ackAt - acknowledgment time, epoch milliseconds.
   * @returns the updated notification.
   */
  ackNotification(notificationId: string, ackAt: number): Notification
  /**
   * Sort ascending by `createdAt` then `id` and page notifications.
   * @param query - optional limit and opaque cursor.
   * @returns one page of notifications.
   */
  listNotifications(query?: NotificationQuery): NotificationPage
}

type CursorKey = readonly [createdAt: number, id: string]

function invalid(field: string, reason: string): NotificationError<'notification/invalid'> {
  return new NotificationError('notification/invalid', { field, reason })
}

function validateLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback
  if (!Number.isInteger(limit) || limit < 1 || limit > NOTIFICATION_LIMITS.maxLimit) {
    throw invalid(
      'limit',
      `limit must be an integer between 1 and ${String(NOTIFICATION_LIMITS.maxLimit)}`,
    )
  }
  return limit
}

function decodeCursor(cursor: string): CursorKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalid('cursor', 'cursor is not valid base64url JSON')
  }
  if (!Array.isArray(parsed)) throw invalid('cursor', 'cursor must encode a [createdAt, id] array')
  if (parsed.length !== 2) throw invalid('cursor', 'cursor must encode exactly two values')
  const createdAt: unknown = parsed[0]
  const id: unknown = parsed[1]
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw invalid('cursor', 'cursor createdAt must be a finite number')
  }
  if (typeof id !== 'string') throw invalid('cursor', 'cursor id must be a string')
  return [createdAt, id]
}

function encodeCursor(notification: Notification): string {
  return Buffer.from(
    JSON.stringify([notification.createdAt, notification.id]),
    'utf8',
  ).toString('base64url')
}

/** Compare notifications ascending by `createdAt` then `id`. */
function compareNotifications(left: Notification, right: Notification): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Positive when `notification` sorts after `cursor` in ascending order. */
function compareNotificationToCursor(notification: Notification, cursor: CursorKey): number {
  if (notification.createdAt !== cursor[0]) return notification.createdAt - cursor[0]
  return notification.id.localeCompare(cursor[1])
}

/** In-memory notification store with `NTF-<n>` id allocation and cursor paging. */
export class MemoryNotificationStore implements NotificationStore {
  private readonly notifications = new Map<string, Notification>()
  private nextNumber = 1

  /** Allocate the next `NTF-<n>` id from a monotonic per-store counter. */
  allocateNotificationId(): string {
    const id = `NTF-${String(this.nextNumber)}`
    this.nextNumber += 1
    return id
  }

  /** Insert one notification; reject duplicate ids and duplicate decision/channel pairs. */
  insertNotification(notification: Notification): void {
    if (this.notifications.has(notification.id)) {
      throw new Error(`Notification ${notification.id} already exists`)
    }
    if (this.hasNotification(notification.decisionItemId, notification.channel)) {
      throw new Error(
        `decision ${notification.decisionItemId} already notified on channel ${notification.channel}`,
      )
    }
    this.notifications.set(notification.id, notification)
  }

  /** Read one notification by id. */
  getNotification(notificationId: string): Notification | undefined {
    return this.notifications.get(notificationId)
  }

  /** Check whether a decision has already been recorded for one channel. */
  hasNotification(decisionItemId: string, channel: string): boolean {
    for (const notification of this.notifications.values()) {
      if (notification.decisionItemId === decisionItemId && notification.channel === channel) {
        return true
      }
    }
    return false
  }

  /** Write `ackAt` on an existing notification. */
  ackNotification(notificationId: string, ackAt: number): Notification {
    const existing = this.notifications.get(notificationId)
    if (existing === undefined) throw new Error(`Notification ${notificationId} does not exist`)
    const updated: Notification = { ...existing, ackAt }
    this.notifications.set(notificationId, updated)
    return updated
  }

  /** Sort ascending by `createdAt` then `id` and page notifications. */
  listNotifications(query: NotificationQuery = {}): NotificationPage {
    const limit = validateLimit(query.limit, NOTIFICATION_LIMITS.listDefaultLimit)
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const matching: Notification[] = [...this.notifications.values()]
    matching.sort(compareNotifications)
    const remaining = cursor === undefined
      ? matching
      : matching.filter(notification => compareNotificationToCursor(notification, cursor) > 0)
    const page = remaining.slice(0, limit)
    if (remaining.length > limit) {
      const last = page[page.length - 1]
      return { notifications: page, next: encodeCursor(last) }
    }
    return { notifications: page }
  }
}
