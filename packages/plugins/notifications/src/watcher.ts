/**
 * Read-only decision watcher: mount scan plus bounded polling of the kernel
 * event log.
 *
 * On start the watcher records the current tail sequence, scans all existing
 * Items carrying an open `decision` capability, and then polls
 * `ctx.item.readEvents` on an interval for `item/created`, `item/updated`,
 * and `capability/attached` events. Each candidate is re-read through
 * `ctx.item.get` and delivered only when it carries `decision` with
 * `fields.decision.state === 'open'`. Polling failures are reported to the
 * optional error hook and never escape into the host.
 *
 * @module @matter/plugin-notifications/watcher
 */
import type { DecisionNotice } from './service.ts'

/** Default poll interval in milliseconds for new kernel events. */
export const DEFAULT_POLL_INTERVAL_MS = 100

/** Kernel event kinds that may introduce or change an open decision. */
export const WATCHED_EVENT_KINDS = [
  'item/created',
  'item/updated',
  'capability/attached',
] as const

/** Field predicate constraining the mount scan to open decisions. */
export const OPEN_DECISION_WHERE = [
  { path: 'decision.state', op: 'eq', value: 'open' },
] as const

const WATCHED_KINDS = new Set<string>(WATCHED_EVENT_KINDS)
const EVENT_PAGE_LIMIT = 500
const DECISION_SCAN_LIMIT = 500

/** Read-only Item snapshot needed to decide whether an Item is an open decision. */
export interface WatcherItemSnapshot {
  /** Item id. */
  readonly id: string
  /** Item title passed to adapters. */
  readonly title: string
  /** Attached capability ids. */
  readonly capabilities: readonly string[]
  /** Field values keyed by capability id. */
  readonly fields: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

/** Query slice accepted by the watcher's read-only list call. */
export interface WatcherItemQuery {
  /** Required capability id. */
  readonly capability: string
  /** Field predicates combined with AND. */
  readonly where: readonly { readonly path: string; readonly op: 'eq'; readonly value: unknown }[]
  /** Page size, up to 500. */
  readonly limit?: number
  /** Opaque cursor from the previous page. */
  readonly cursor?: string
}

/** One stored kernel event as read by the watcher. */
export interface WatcherEvent {
  /** Monotonic sequence number. */
  readonly seq: number
  /** Kernel event kind. */
  readonly kind: string
  /** Item the event belongs to. */
  readonly itemId: string
}

/** One page of kernel events. */
export interface WatcherEventPage {
  /** Events in ascending sequence order. */
  readonly events: readonly WatcherEvent[]
  /** Sequence number to pass as `since` for the next page. */
  readonly next?: number
}

/** One page of decision candidate snapshots. */
export interface WatcherListPage {
  /** Items in this page. */
  readonly items: readonly WatcherItemSnapshot[]
  /** Opaque cursor for the next page. */
  readonly next?: string
}

/** Structural slice of `ItemService` used by the watcher. */
export interface DecisionItemSource {
  /**
   * Read one Item snapshot.
   * @param id - Item id.
   * @returns the Item snapshot, or `undefined` when absent.
   */
  get(id: string): WatcherItemSnapshot | undefined
  /**
   * Query Items with a capability filter and field predicates.
   * @param query - query slice.
   * @returns one page of Item snapshots.
   */
  list(query: WatcherItemQuery): WatcherListPage
  /**
   * Read kernel events with `seq > since` in ascending order.
   * @param query - event query slice.
   * @returns one page of kernel events.
   */
  readEvents(query: { readonly since?: number; readonly limit?: number }): WatcherEventPage
}

/** Options for {@link DecisionWatcher}. */
export interface DecisionWatcherOptions {
  /** Read-only Item service slice. */
  readonly item: DecisionItemSource
  /** Delivery target for discovered open decisions. */
  readonly notifications: { deliverOpenDecision(decision: DecisionNotice): Promise<void> }
  /** Poll interval in milliseconds; defaults to {@link DEFAULT_POLL_INTERVAL_MS}. */
  readonly pollIntervalMs?: number
  /** Receives polling, scan, and item-lookup failures; defaults to discarding them. */
  readonly onError?: (error: unknown) => void
}

/**
 * Whether a snapshot carries `decision` with `state === 'open'`.
 * @param item - Item snapshot.
 * @returns whether the Item is an open decision.
 */
export function isOpenDecision(item: WatcherItemSnapshot): boolean {
  if (!item.capabilities.includes('decision')) return false
  const decision = item.fields.decision
  return decision?.state === 'open'
}

/**
 * Whether a kernel event kind can introduce or update an open decision.
 * @param kind - kernel event kind.
 * @returns whether the watcher processes this event kind.
 */
export function isWatchedEventKind(kind: string): boolean {
  return WATCHED_KINDS.has(kind)
}

/** Mounts the scan and poll loop and delivers open decisions through the service. */
export class DecisionWatcher {
  private readonly item: DecisionItemSource
  private readonly notifications: { deliverOpenDecision(decision: DecisionNotice): Promise<void> }
  private readonly pollIntervalMs: number
  private readonly onError: ((error: unknown) => void) | undefined
  private cursor = 0
  private timer: ReturnType<typeof setInterval> | null = null

  /**
   * @param options - Item source, notification service, poll interval, and error hook.
   */
  constructor(options: DecisionWatcherOptions) {
    this.item = options.item
    this.notifications = options.notifications
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.onError = options.onError
  }

  /**
   * Record the current event tail, start the poll timer, and scan existing
   * open decisions. Calling start on an already-started watcher is a no-op.
   * @returns the mount scan completion promise.
   */
  async start(): Promise<void> {
    if (this.timer !== null) return
    try {
      this.cursor = this.currentSeq()
    } catch (error) {
      this.report(error)
    }
    this.timer = setInterval(() => {
      void this.step()
    }, this.pollIntervalMs)
    await this.scan()
  }

  /** Stop the poll timer; idempotent and safe before start. */
  dispose(): void {
    if (this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }

  /**
   * Scan all existing open-decision Items and deliver them.
   * @returns completion promise for the mount scan batch.
   */
  async scan(): Promise<void> {
    let ids: string[]
    try {
      ids = this.listOpenDecisionIds()
    } catch (error) {
      this.report(error)
      return
    }
    for (const id of ids) {
      try {
        await this.processItem(id)
      } catch (error) {
        this.report(error)
      }
    }
  }

  /**
   * Read new kernel events since the cursor and deliver any open decisions they touch.
   * @returns completion promise for this poll batch.
   */
  async step(): Promise<void> {
    let events: WatcherEvent[]
    try {
      events = this.readNewEvents()
    } catch (error) {
      this.report(error)
      return
    }
    const ids = new Set<string>()
    for (const event of events) {
      if (!isWatchedEventKind(event.kind)) continue
      ids.add(event.itemId)
    }
    for (const id of ids) {
      try {
        await this.processItem(id)
      } catch (error) {
        this.report(error)
      }
    }
  }

  private async processItem(id: string): Promise<void> {
    const item = this.item.get(id)
    if (item === undefined || !isOpenDecision(item)) return
    await this.notifications.deliverOpenDecision({ id: item.id, title: item.title })
  }

  private listOpenDecisionIds(): string[] {
    const ids: string[] = []
    let cursor: string | undefined
    do {
      const page = this.item.list({
        capability: 'decision',
        where: OPEN_DECISION_WHERE,
        limit: DECISION_SCAN_LIMIT,
        ...(cursor === undefined ? {} : { cursor }),
      })
      for (const item of page.items) ids.push(item.id)
      cursor = page.next
    } while (cursor !== undefined)
    return ids
  }

  private currentSeq(): number {
    let tail = 0
    for (;;) {
      const page = this.item.readEvents({ since: tail, limit: EVENT_PAGE_LIMIT })
      const last = page.events[page.events.length - 1]
      if (last === undefined) break
      tail = last.seq
    }
    return tail
  }

  private readNewEvents(): WatcherEvent[] {
    const events: WatcherEvent[] = []
    let cursor = this.cursor
    for (;;) {
      const page = this.item.readEvents({ since: cursor, limit: EVENT_PAGE_LIMIT })
      for (const event of page.events) events.push(event)
      const last = page.events[page.events.length - 1]
      if (last !== undefined) cursor = last.seq
      const next = page.next
      if (next === undefined) break
      cursor = next
    }
    this.cursor = cursor
    return events
  }

  private report(error: unknown): void {
    if (this.onError === undefined) return
    try {
      this.onError(error)
    } catch (_error) {
      // A reporting failure must not break polling or host shutdown.
    }
  }
}
