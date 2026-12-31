/**
 * Cordis host entry for the Item Remote surface.
 *
 * Local mode assembles the in-memory kernel (`MemoryItemStore`, built-in
 * capabilities, `EventBus`, `ItemService`), publishes it as `ctx.item`, and
 * registers the `matterItems` Remote service. No remote provider exists in
 * M2a; SSE route registration belongs to the transport work package.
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
 * Publish the Item kernel service and the Item Remote service.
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
}
