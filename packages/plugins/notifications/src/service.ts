/**
 * Notification domain service: listing, acknowledgment, adapter registration,
 * and per-channel delivery for open decisions.
 *
 * Delivery deduplicates by `(decisionItemId, channel)`, guards concurrent
 * attempts for the same pair, allocates a notification record before calling
 * the adapter, and persists the final `delivered` or `failed` outcome without
 * retrying or throwing adapter failures.
 *
 * @module @matter/plugin-notifications/service
 */
import {
  deliverViaAdapter,
  NotificationAdapterRegistry,
} from './adapters.ts'
import { NotificationError } from './errors.ts'
import type { NotificationStore } from './store.ts'
import {
  NOTIFICATION_ID_PATTERN,
  type Notification,
  type NotificationAdapter,
  type NotificationPage,
  type NotificationQuery,
} from './types.ts'

/** Dependencies for {@link NotificationService}. */
export interface NotificationServiceOptions {
  /** Store persisting notification records. */
  readonly store: NotificationStore
  /** Adapter registry; defaults to a fresh registry owned by the service. */
  readonly adapters?: NotificationAdapterRegistry
  /** Clock used for `createdAt` and `ackAt`; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Minimal open-decision snapshot delivered to channel adapters. */
export interface DecisionNotice {
  /** Decision Item id. */
  readonly id: string
  /** Decision Item title. */
  readonly title: string
}

/** Lists notifications, acknowledges them, and delivers open decisions to adapters. */
export class NotificationService {
  private readonly store: NotificationStore
  private readonly adapters: NotificationAdapterRegistry
  private readonly now: () => number
  private readonly inflight = new Set<string>()

  /**
   * @param options - store, optional adapter registry, and optional clock.
   */
  constructor(options: NotificationServiceOptions) {
    this.store = options.store
    this.adapters = options.adapters ?? new NotificationAdapterRegistry()
    this.now = options.now ?? Date.now
  }

  /**
   * List notifications ascending by `createdAt` then `id`.
   * @param query - optional limit and opaque cursor.
   * @returns one page of notifications.
   */
  list(query: NotificationQuery = {}): NotificationPage {
    return this.store.listNotifications(query)
  }

  /**
   * Acknowledge a notification; already-acknowledged records are returned unchanged.
   * @param notificationId - notification id.
   * @returns the acknowledged notification.
   */
  ack(notificationId: string): Notification {
    const id = typeof notificationId === 'string' ? notificationId : String(notificationId)
    if (!NOTIFICATION_ID_PATTERN.test(id)) {
      throw new NotificationError('notification/not-found', { notificationId: id })
    }
    const existing = this.store.getNotification(id)
    if (existing === undefined) {
      throw new NotificationError('notification/not-found', { notificationId: id })
    }
    if (existing.ackAt !== undefined) return existing
    return this.store.ackNotification(id, this.now())
  }

  /**
   * Register a channel adapter; duplicate channels are rejected.
   * @param adapter - adapter to register.
   * @returns an idempotent disposer removing this registration.
   */
  registerAdapter(adapter: NotificationAdapter): () => void {
    return this.adapters.register(adapter)
  }

  /** Remove all registered adapters from this service. */
  dispose(): void {
    this.adapters.dispose()
  }

  /**
   * Deliver one open decision to every currently registered channel adapter.
   * @param decision - open decision Item id and title.
   */
  async deliverOpenDecision(decision: DecisionNotice): Promise<void> {
    for (const adapter of this.adapters.list()) {
      await this.deliverToChannel(decision, adapter)
    }
  }

  private async deliverToChannel(
    decision: DecisionNotice,
    adapter: NotificationAdapter,
  ): Promise<void> {
    const channel = adapter.channel
    const key = `${decision.id}\u0000${channel}`
    if (this.inflight.has(key) || this.store.hasNotification(decision.id, channel)) return
    this.inflight.add(key)
    try {
      const notification: Notification = {
        id: this.store.allocateNotificationId(),
        decisionItemId: decision.id,
        kind: 'decision-open',
        channel,
        status: 'delivered',
        createdAt: this.now(),
      }
      const outcome = await deliverViaAdapter(adapter, {
        notification,
        decisionItemId: decision.id,
        itemTitle: decision.title,
      })
      if (outcome.status === 'delivered') {
        this.store.insertNotification(notification)
      } else {
        this.store.insertNotification({
          ...notification,
          status: 'failed',
          error: outcome.error,
        })
      }
    } finally {
      this.inflight.delete(key)
    }
  }
}
