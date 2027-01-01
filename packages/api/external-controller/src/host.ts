/**
 * Cordis host entry for the external executor surface.
 *
 * The plugin depends on the Item kernel service (`inject = ['item']`), builds
 * in-memory executor and task stores with `ExecutorService`, `TaskService`,
 * and `ReceiptService`, registers the `matterExternal` Remote service, starts
 * the overdue sweeper, and mounts `POST /api/matterExternal/callback` on
 * `ctx.webServer` when that service is present. Missing webserver or a route
 * registration failure degrades to a warning: the owner RPC surface and the
 * sweeper stay active. Plugin disposal removes the route and stops the timer.
 *
 * @module @matter/external-controller/host
 */
import type { Context } from '@deepseek-ai/cordis'
import {
  EXTERNAL_LIMITS,
  ExecutorService,
  MemoryExternalStore,
  MemoryExternalTaskStore,
  ReceiptService,
  TaskService,
} from '@matter/external'
import type { ItemService } from '@matter/item'
import { resolveCaller } from './actor.ts'
import { registerCallbackRoute, type CallbackWebServer } from './callback.ts'
import { ExternalRemoteService } from './remote.ts'
import { DEFAULT_OVERDUE_SWEEP_MS, startOverdueSweeper } from './sweeper.ts'

/** Loader label. */
export const name = 'matter-external-controller'

/** Services required before this plugin may mount. */
export const inject = ['item'] as const

/** Plugin configuration. */
export interface Config {
  /** Default deadline offset from dispatch time in milliseconds; defaults to 86400000. */
  readonly defaultDeadlineMs?: number
  /** Overdue sweep interval in milliseconds; defaults to 1000. */
  readonly overdueSweepMs?: number
  /** Clock for domain timestamps and overdue checks; defaults to `Date.now`. */
  readonly now?: () => number
}

/**
 * Mount the external executor services, the `matterExternal` Remote service,
 * the callback route, and the overdue sweeper.
 * @param ctx - owning context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const items = ctx.get('item') as ItemService
  const now = config.now ?? Date.now
  const defaultDeadlineMs = config.defaultDeadlineMs ?? EXTERNAL_LIMITS.defaultDeadlineMs
  const overdueSweepMs = config.overdueSweepMs ?? DEFAULT_OVERDUE_SWEEP_MS
  const executorStore = new MemoryExternalStore()
  const taskStore = new MemoryExternalTaskStore()
  const executors = new ExecutorService({ store: executorStore, now })
  const tasks = new TaskService({ items, executors: executorStore, tasks: taskStore, now })
  const receipts = new ReceiptService({ items, tasks: taskStore, now })
  void new ExternalRemoteService(ctx, {
    executors,
    tasks,
    defaultDeadlineMs,
    now,
    resolveCaller,
  })
  ctx.effect(() => startOverdueSweeper({
    receipts,
    intervalMs: overdueSweepMs,
    now,
    onError: (error) => {
      ctx.logger.warn(`matter-external-controller: overdue sweep failed: ${String(error)}`)
    },
  }), 'matter-external-controller: overdue sweeper')
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.get('webServer') as CallbackWebServer
    try {
      const disposeRoute = registerCallbackRoute({ receipts, tasks: taskStore }, webServer)
      webCtx.effect(() => disposeRoute, 'matter-external-controller: callback route')
    } catch (error) {
      webCtx.logger.warn(`matter-external-controller: callback route registration failed: ${String(error)}`)
    }
  })
  if (ctx.get('webServer') === undefined) {
    ctx.logger.warn('matter-external-controller: webServer unavailable; callback route waits for webServer')
  }
}
