/**
 * Cordis host entry for the Notifications plugin.
 *
 * Publishes the in-memory `NotificationService` as `ctx.matterNotifications`,
 * mounts the `matterNotifications` Remote service, registers the built-in
 * `memory` adapter, and starts the read-only decision watcher. The plugin
 * never registers member actions even when `matterAccess` is present, so
 * members cannot read or acknowledge notifications. Disposal clears the poll
 * timer, removes registered adapters, and releases the service and Remote
 * namespace.
 *
 * @module @matter/plugin-notifications/host
 */
import type { Context } from '@deepseek-ai/cordis'
import { memoryAdapter } from './adapters.ts'
import { NotificationRemoteService, resolveCaller } from './remote.ts'
import { NotificationService } from './service.ts'
import { MemoryNotificationStore } from './store.ts'
import { DecisionWatcher, type DecisionItemSource } from './watcher.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-process Notification domain service published by this plugin. */
    matterNotifications: NotificationService
  }
}

/** Loader label. */
export const name = 'matter-plugin-notifications'

/** Services required before this plugin may mount. */
export const inject = ['item'] as const

/** Plugin configuration. */
export interface Config {
  /** Clock for notification timestamps; defaults to `Date.now`. */
  readonly now?: () => number
  /** Poll interval in milliseconds for new kernel events; defaults to 100. */
  readonly pollIntervalMs?: number
}

/**
 * Mount the Notification domain service, the `matterNotifications` Remote
 * service, the built-in `memory` adapter, and the decision watcher.
 * @param ctx - owning context with the Item service available.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const item = ctx.get('item') as DecisionItemSource
  const store = new MemoryNotificationStore()
  const service = new NotificationService({
    store,
    ...(config.now === undefined ? {} : { now: config.now }),
  })
  ctx.provide('matterNotifications', service)
  void new NotificationRemoteService(ctx, { notifications: service, resolveCaller })
  ctx.effect(
    () => service.registerAdapter(memoryAdapter),
    'matter-plugin-notifications: memory adapter',
  )
  const watcher = new DecisionWatcher({
    item,
    notifications: service,
    ...(config.pollIntervalMs === undefined ? {} : { pollIntervalMs: config.pollIntervalMs }),
  })
  ctx.effect(() => {
    void watcher.start()
    return () => {
      watcher.dispose()
      service.dispose()
    }
  }, 'matter-plugin-notifications: decision watcher')
}
