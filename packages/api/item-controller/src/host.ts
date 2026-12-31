/**
 * Cordis host entry for the Item Remote surface.
 *
 * Local mode assembles the in-memory kernel (`MemoryItemStore`, built-in
 * capabilities, `EventBus`, `ItemService`), publishes it as `ctx.item`, and
 * registers the `matterItems` Remote service. When a DSH webserver is present
 * the plugin also mounts the SSE route (`GET /api/v1/events`); without one the
 * plugin still activates and only the SSE route is absent. No remote provider
 * exists in M2a.
 *
 * @module @matter/item-controller/host
 */
import type { Context } from '@deepseek-ai/cordis'
import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
} from '@matter/item'
import { resolveCaller } from './actor.ts'
import { ItemRemoteService } from './remote.ts'
import { registerSseRoute, type SseWebServer } from './sse.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-process Item kernel service published by this plugin. */
    item: ItemService
  }
}

/** Loader label. */
export const name = 'matter-item-controller'

/** Services required before this plugin may mount. */
export const inject = [] as const

/**
 * Publish the Item kernel service, the Item Remote service, and the SSE route.
 * @param ctx - owning context.
 */
export function apply(ctx: Context): void {
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  const store = new MemoryItemStore()
  const events = new EventBus()
  const service = new ItemService({ store, registry, events })
  ctx.provide('item', service)
  void new ItemRemoteService(ctx, service, registry, resolveCaller)
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.get('webServer') as SseWebServer
    webCtx.effect(
      () => registerSseRoute({ store }, webServer),
      'matter-item-controller: SSE route',
    )
  })
}
