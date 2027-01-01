/**
 * Cordis host entry for the Integration example plugin.
 *
 * Publishes the in-memory `IntegrationService` as `ctx.matterIntegrations`,
 * mounts the `matterIntegrations` Remote service, and registers the built-in
 * `example` provider configured from the plugin row. The plugin never
 * registers member actions even when `matterAccess` is present. Disposal
 * unregisters the provider and releases the service and Remote namespace.
 *
 * @module @matter/plugin-integration/host
 */
import type { Context } from '@deepseek-ai/cordis'
import { createExampleProvider } from './providers.ts'
import { IntegrationRemoteService, resolveCaller } from './remote.ts'
import { IntegrationService, type IntegrationItemSource } from './service.ts'
import { MemoryIntegrationStore } from './store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-process Integration domain service published by this plugin. */
    matterIntegrations: IntegrationService
  }
}

/** Loader label. */
export const name = 'matter-plugin-integration'

/** Services required before this plugin may mount. */
export const inject = ['item'] as const

/** Plugin configuration. */
export interface Config {
  /** Loopback endpoint base URL used by the built-in `example` provider. */
  readonly exampleEndpoint?: string
  /** Timeout in milliseconds for one example sync request; defaults to 5000. */
  readonly syncTimeoutMs?: number
  /** Clock for link timestamps; defaults to `Date.now`. */
  readonly now?: () => number
}

/**
 * Mount the Integration domain service, the `matterIntegrations` Remote
 * service, and the built-in `example` provider.
 * @param ctx - owning context with the Item service available.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const item = ctx.get('item') as IntegrationItemSource
  const store = new MemoryIntegrationStore()
  const service = new IntegrationService({
    store,
    item,
    ...(config.now === undefined ? {} : { now: config.now }),
  })
  ctx.provide('matterIntegrations', service)
  void new IntegrationRemoteService(ctx, { integrations: service, resolveCaller })
  ctx.effect(
    () => service.registerProvider(createExampleProvider({
      ...(config.exampleEndpoint === undefined ? {} : { exampleEndpoint: config.exampleEndpoint }),
      ...(config.syncTimeoutMs === undefined ? {} : { syncTimeoutMs: config.syncTimeoutMs }),
    })),
    'matter-plugin-integration: example provider',
  )
  ctx.effect(() => () => service.dispose(), 'matter-plugin-integration: service')
}
