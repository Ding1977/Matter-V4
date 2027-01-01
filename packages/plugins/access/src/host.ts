/**
 * Cordis host entry for the Access plugin.
 *
 * Publishes `MatterAccessService` as `ctx.matterAccess`, mounts the
 * `matterAccess` Remote service, registers the Bearer `mat_` authentication
 * provider on `connection:authentication`, and registers the `member`
 * remote-access policy on `remoteAccess`. Disposal releases the service, the
 * Remote namespace, the provider registration, the policy, and every cached
 * member Peer.
 *
 * @module @matter/plugin-access/host
 */
import type { Context } from '@deepseek-ai/cordis'
import { resolveCaller, type MemberPrincipal } from './members.ts'
import type { MemberAccessPolicy } from './policy.ts'
import { createMemberPolicy } from './policy.ts'
import {
  createMemberAuthenticationProvider,
  type MemberAuthenticationProvider,
  type MemberPeerConnection,
} from './provider.ts'
import { AccessRemoteService } from './remote.ts'
import { MatterAccessService } from './service.ts'
import { MemoryMemberStore } from './store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-process member access domain service published by this plugin. */
    matterAccess: MatterAccessService
  }
}

/** Loader label. */
export const name = 'matter-plugin-access'

/** Services required before this plugin may mount. */
export const inject = ['connection', 'connection:authentication', 'remoteAccess'] as const

/** Plugin configuration. */
export interface Config {
  /** Clock for member timestamps; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Structural slice of DSH's `connection:authentication` registry. */
export interface MemberAuthenticationRegistry {
  /**
   * Add the member verifier after existing providers; the calling scope also
   * withdraws it on unload.
   * @param provider - member Bearer authentication provider.
   * @returns disposer withdrawing this registration.
   */
  register(provider: MemberAuthenticationProvider): () => void | Promise<void>
}

/** Structural slice of DSH's `remoteAccess` service. */
export interface MemberRemoteAccess {
  /**
   * Register the `member` policy in the calling scope.
   * @param kind - principal kind served by the policy.
   * @param policy - member policy.
   * @returns disposer removing the policy.
   */
  registerPolicy(kind: 'member', policy: MemberAccessPolicy): () => void
  /**
   * Recompute access snapshots for one principal, or all principals when omitted.
   * @param principal - affected principal.
   */
  invalidate(principal?: MemberPrincipal): void
}

/**
 * Mount the member directory service, the `matterAccess` Remote service, the
 * Bearer authentication provider, the `member` policy, and Peer cleanup.
 * @param ctx - owning context with connection, authentication, and remote access.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const connection = ctx.get('connection') as MemberPeerConnection
  const authentication = ctx.get('connection:authentication') as MemberAuthenticationRegistry
  const remoteAccess = ctx.get('remoteAccess') as MemberRemoteAccess
  const store = new MemoryMemberStore()
  let provider!: MemberAuthenticationProvider
  const service = new MatterAccessService({
    store,
    ...(config.now === undefined ? {} : { now: config.now }),
    onActionsChanged: () => {
      remoteAccess.invalidate()
    },
    onMemberRevoked: (member) => {
      void provider.disposePeer(member.id)
      remoteAccess.invalidate({ kind: 'member', id: member.id })
    },
  })
  provider = createMemberAuthenticationProvider(service, connection)
  const policy = createMemberPolicy(service)
  ctx.provide('matterAccess', service)
  void new AccessRemoteService(ctx, { access: service, resolveCaller })
  ctx.effect(() => () => provider.dispose(), 'matter-plugin-access: member peers')
  ctx.effect(() => authentication.register(provider), 'matter-plugin-access: authentication provider')
  ctx.effect(() => remoteAccess.registerPolicy('member', policy), 'matter-plugin-access: member policy')
}
