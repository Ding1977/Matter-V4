/**
 * Cordis host entry for the Comments plugin.
 *
 * Publishes the in-memory `CommentService` as `ctx.matterComments` and mounts
 * the `matterComments` Remote service. When DSH's `matterAccess` service is
 * present, the plugin registers the member actions `matterComments/add`,
 * `matterComments/list`, and `matterComments/events`; without it the plugin
 * still activates owner-only. Disposal releases the service, Remote namespace,
 * and any member actions.
 *
 * @module @matter/plugin-comments/host
 */
import type { Context } from '@deepseek-ai/cordis'
import { CommentRemoteService, resolveCaller } from './remote.ts'
import { CommentService, type ItemLookup } from './service.ts'
import { MemoryCommentStore } from './store.ts'

/** Minimal `matterAccess` member-action registry used when the access plugin is present. */
export interface MatterAccessActions {
  /**
   * Register member-allowed actions; returns a disposer that removes them.
   * @param actions - `<namespace>/<method>` action names.
   * @returns disposer removing this registration.
   */
  registerMemberActions(actions: readonly string[]): () => void
}

const MEMBER_ACTIONS = [
  'matterComments/add',
  'matterComments/list',
  'matterComments/events',
] as const

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-process Comment domain service published by this plugin. */
    matterComments: CommentService
  }
}

/** Loader label. */
export const name = 'matter-plugin-comments'

/** Services required before this plugin may mount. */
export const inject = ['item'] as const

/** Plugin configuration. */
export interface Config {
  /** Clock for comment timestamps and event times; defaults to `Date.now`. */
  readonly now?: () => number
}

/**
 * Mount the Comment domain service, the `matterComments` Remote service, and
 * the optional member-action registration.
 * @param ctx - owning context with the Item service available.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const item = ctx.get('item') as ItemLookup
  const store = new MemoryCommentStore()
  const service = new CommentService({
    store,
    item,
    ...(config.now === undefined ? {} : { now: config.now }),
  })
  ctx.provide('matterComments', service)
  void new CommentRemoteService(ctx, { comments: service, resolveCaller })
  ctx.inject(['matterAccess'], (scope) => {
    const access = scope.get('matterAccess') as MatterAccessActions
    scope.effect(
      () => access.registerMemberActions(MEMBER_ACTIONS),
      'matter-plugin-comments: member actions',
    )
  })
}
