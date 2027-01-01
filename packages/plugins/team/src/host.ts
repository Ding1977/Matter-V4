/**
 * Cordis host entry for the Team plugin.
 *
 * Publishes the in-memory `TeamService` as `ctx.matterTeams` and mounts the
 * `matterTeams` Remote service. When DSH's `matterAccess` service is present,
 * the plugin registers the member read-only actions `matterTeams/getTeam` and
 * `matterTeams/listTeams`; without it the plugin still activates owner-only.
 * Disposal releases the service, Remote namespace, and any member actions.
 *
 * @module @matter/plugin-team/host
 */
import type { Context } from '@deepseek-ai/cordis'
import { resolveCaller, TeamRemoteService } from './remote.ts'
import { TeamService } from './service.ts'
import { MemoryTeamStore } from './store.ts'

/** Minimal `matterAccess` member-action registry used when the access plugin is present. */
export interface MatterAccessActions {
  /**
   * Register member-allowed actions; returns a disposer that removes them.
   * @param actions - `<namespace>/<method>` action names.
   * @returns disposer removing this registration.
   */
  registerMemberActions(actions: readonly string[]): () => void
}

const MEMBER_ACTIONS = ['matterTeams/getTeam', 'matterTeams/listTeams'] as const

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-process Team domain service published by this plugin. */
    matterTeams: TeamService
  }
}

/** Loader label. */
export const name = 'matter-plugin-team'

/** Services required before this plugin may mount. */
export const inject = [] as const

/** Plugin configuration. */
export interface Config {
  /** Clock for team timestamps; defaults to `Date.now`. */
  readonly now?: () => number
}

/**
 * Mount the Team domain service, the `matterTeams` Remote service, and the
 * optional member-action registration.
 * @param ctx - owning context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const store = new MemoryTeamStore()
  const service = new TeamService({
    store,
    ...(config.now === undefined ? {} : { now: config.now }),
  })
  ctx.provide('matterTeams', service)
  void new TeamRemoteService(ctx, { teams: service, resolveCaller })
  ctx.inject(['matterAccess'], (scope) => {
    const access = scope.get('matterAccess') as MatterAccessActions
    scope.effect(() => access.registerMemberActions(MEMBER_ACTIONS), 'matter-plugin-team: member actions')
  })
}
