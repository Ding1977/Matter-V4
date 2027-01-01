import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type { Notification, NotificationQuery, NotificationPage } from '../src/types.ts'
import type {
  DecisionItemSource,
  WatcherEvent,
  WatcherEventPage,
  WatcherItemQuery,
  WatcherItemSnapshot,
  WatcherListPage,
} from '../src/watcher.ts'

/** Mutable test clock. */
export interface TestClock {
  value: number
  readonly read: () => number
}

/** Create a deterministic clock starting at `start`. */
export function createClock(start = 1_000): TestClock {
  const clock: TestClock = {
    value: start,
    read: () => clock.value,
  }
  return clock
}

/** Build a Notification record with sensible defaults. */
export function notificationOf(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'NTF-1',
    decisionItemId: 'ITM-1',
    kind: 'decision-open',
    channel: 'memory',
    status: 'delivered',
    createdAt: 1_000,
    ...overrides,
  }
}

/** Build an open decision Item snapshot. */
export function openDecisionOf(
  id = 'ITM-1',
  overrides: Partial<WatcherItemSnapshot> = {},
): WatcherItemSnapshot {
  return {
    id,
    title: `Decision ${id}`,
    capabilities: ['decision'],
    fields: { decision: { kind: 'decision', state: 'open', prompt: 'Approve?' } },
    ...overrides,
  }
}

/** Build an answered decision Item snapshot. */
export function answeredDecisionOf(id = 'ITM-1'): WatcherItemSnapshot {
  return {
    id,
    title: `Decision ${id}`,
    capabilities: ['decision'],
    fields: { decision: { kind: 'decision', state: 'answered', answer: 'yes' } },
  }
}

/** Build a plain Item snapshot without the decision capability. */
export function plainItemOf(id = 'ITM-1'): WatcherItemSnapshot {
  return {
    id,
    title: `Plain ${id}`,
    capabilities: [],
    fields: {},
  }
}

/** In-memory read-only Item source for watcher and host tests. */
export class FakeDecisionSource implements DecisionItemSource {
  readonly items = new Map<string, WatcherItemSnapshot>()
  readonly events: WatcherEvent[] = []
  readonly listQueries: WatcherItemQuery[] = []
  readonly readQueries: { readonly since?: number; readonly limit?: number }[] = []
  readonly getCalls: string[] = []
  listPageSize: number | undefined
  eventPageSize: number | undefined
  listError: unknown
  readError: unknown
  getError: unknown
  private nextSeq = 1
  private cursorCounter = 1
  private readonly cursors = new Map<string, number>()

  /** Store or replace an Item snapshot. */
  put(item: WatcherItemSnapshot): void {
    this.items.set(item.id, item)
  }

  /** Append a synthetic kernel event for an Item. */
  emit(kind: string, itemId: string): WatcherEvent {
    const event: WatcherEvent = { seq: this.nextSeq, kind, itemId }
    this.nextSeq += 1
    this.events.push(event)
    return event
  }

  /** Read one Item snapshot. */
  get(id: string): WatcherItemSnapshot | undefined {
    this.getCalls.push(id)
    if (this.getError !== undefined) throw this.getError
    return this.items.get(id)
  }

  /** Query Items honoring capability, where equality, and paging. */
  list(query: WatcherItemQuery): WatcherListPage {
    this.listQueries.push(query)
    if (this.listError !== undefined) throw this.listError
    const matching = [...this.items.values()].filter(item => {
      if (!item.capabilities.includes(query.capability)) return false
      return query.where.every(predicate => {
        const [capabilityId, field] = predicate.path.split('.')
        const fields = item.fields[capabilityId ?? '']
        return fields?.[field ?? ''] === predicate.value
      })
    })
    const start = query.cursor === undefined ? 0 : (this.cursors.get(query.cursor) ?? 0)
    const pageSize = Math.min(query.limit ?? 100, this.listPageSize ?? 500)
    const page = matching.slice(start, start + pageSize)
    if (start + page.length < matching.length) {
      const token = `cursor-${String(this.cursorCounter)}`
      this.cursorCounter += 1
      this.cursors.set(token, start + page.length)
      return { items: page, next: token }
    }
    return { items: page }
  }

  /** Read kernel events with `seq > since`, honoring paging. */
  readEvents(query: { readonly since?: number; readonly limit?: number }): WatcherEventPage {
    this.readQueries.push(query)
    if (this.readError !== undefined) throw this.readError
    const since = query.since ?? 0
    const matching = this.events.filter(event => event.seq > since)
    const pageSize = Math.min(query.limit ?? 100, this.eventPageSize ?? 500)
    const page = matching.slice(0, pageSize)
    if (matching.length > pageSize) {
      return { events: page, next: page[page.length - 1]?.seq }
    }
    return { events: page }
  }
}

/** Build a minimal RemoteInvocation with the given principal. */
export function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
  const controller = new AbortController()
  const peer = {
    id: 'peer-1',
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none',
    dispose: () => Promise.resolve(),
  }
  return {
    request: { namespace: 'matterNotifications', method: 'list', args: {} },
    service: 'matterNotificationsRemote',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

/** Build a query/page pair for service tests. */
export function queryOf(overrides: Partial<NotificationQuery> = {}): NotificationQuery {
  return { limit: 10, ...overrides }
}

/** Build a page for service tests. */
export function pageOf(notifications: readonly Notification[] = []): NotificationPage {
  return { notifications }
}
