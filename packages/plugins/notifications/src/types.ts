/**
 * Notification domain types and wire request DTOs.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only. Request DTOs carry only pagination input; ack state
 * and delivery metadata are derived server-side.
 *
 * @module @matter/plugin-notifications/types
 */

/** Notification limits shared by validation, pagination defaults, and the wire contract. */
export const NOTIFICATION_LIMITS = {
  /** Default page size for notification listings. */
  listDefaultLimit: 100,
  /** Maximum page size for notification listings. */
  maxLimit: 500,
} as const

/** Valid notification id format. */
export const NOTIFICATION_ID_PATTERN = /^NTF-[1-9]\d*$/

/** Notification kinds produced by the notification plugin. */
export const NOTIFICATION_KINDS = ['decision-open'] as const

/** One notification kind. */
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** Delivery outcome recorded for one notification attempt. */
export const NOTIFICATION_STATUSES = ['delivered', 'failed'] as const

/** One notification status. */
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number]

/** Notification record managed by the notifications plugin. */
export interface Notification {
  /** Identifier assigned by the store, `NTF-<n>`. */
  readonly id: string
  /** Item carrying the open decision this notification refers to. */
  readonly decisionItemId: string
  /** Notification kind, currently always `decision-open`. */
  readonly kind: NotificationKind
  /** Delivery channel name matching a registered adapter. */
  readonly channel: string
  /** Delivery outcome: `delivered` on success, `failed` when the adapter throws. */
  readonly status: NotificationStatus
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Acknowledgment time, epoch milliseconds; absent until acked. */
  readonly ackAt?: number
  /** Adapter failure message when status is `failed`. */
  readonly error?: string
}

/** Input passed to one notification adapter delivery attempt. */
export interface AdapterSendInput {
  /** Notification record being delivered; its id is allocated before send. */
  readonly notification: Notification
  /** Item carrying the open decision. */
  readonly decisionItemId: string
  /** Title of the decision Item snapshot read during discovery. */
  readonly itemTitle: string
}

/** Channel adapter that receives open decision notifications. */
export interface NotificationAdapter {
  /** Unique channel name; registering a duplicate is rejected. */
  readonly channel: string
  /**
   * Deliver one notification; throwing marks the record `failed` without
   * retrying or blocking kernel writes.
   * @param input - notification record and decision Item metadata.
   */
  send(input: AdapterSendInput): Promise<void> | void
}

/** Request for `matterNotifications/list`. */
export interface NotificationQuery {
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Opaque base64url cursor from the previous page. */
  readonly cursor?: string
}

/** One page of notifications, ascending by `createdAt` then `id`. */
export interface NotificationPage {
  /** Notifications in the requested page. */
  readonly notifications: readonly Notification[]
  /** Cursor for the next page when more notifications exist. */
  readonly next?: string
}
