/**
 * Remote surface for notifications and caller principal derivation.
 *
 * Two `@Remote` methods expose notification listing and acknowledgment over
 * the `matterNotifications` namespace. Both validate the invocation principal
 * through `resolveCaller` but store no owner field; member access is denied by
 * the Gateway because this plugin registers no member actions. Notification
 * failures map onto `RemoteError`; other failures pass through for the Gateway.
 *
 * @module @matter/plugin-notifications/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { notificationRemoteErrorOf } from './errors.ts'
import type { NotificationService } from './service.ts'
import type {
  Notification,
  NotificationPage,
  NotificationQuery,
} from './types.ts'

/** Owner actor used for the deployment owner and for in-process calls. */
export const OWNER_ACTOR = 'user:owner'

/** Minimal principal fields read by the caller resolver. */
export interface PrincipalView {
  /** Principal kind fixed by the Host; the built-in kind is `owner`. */
  readonly kind: string
  /** Account or bot identifier carried by reserved non-owner kinds. */
  readonly id?: string
}

/** Minimal invocation view read by the caller resolver; `ctx.invocation` satisfies it. */
export interface InvocationView {
  /** Peer that speaks for the call. */
  readonly peer: {
    /** Caller identity fixed when the Host created the Peer. */
    readonly principal: PrincipalView
  }
}

/** Error raised when a principal cannot be mapped to a notification actor. */
export class UnknownPrincipalError extends Error {
  /** Stable failure code for diagnostics. */
  readonly code = 'identity/unknown-principal'
  /** Principal kind that could not be mapped. */
  readonly principalKind: string

  /**
   * @param principalKind - principal kind that could not be mapped.
   * @param message - human-readable reason; never parsed.
   */
  constructor(principalKind: string, message: string) {
    super(message)
    this.name = 'UnknownPrincipalError'
    this.principalKind = principalKind
  }
}

/**
 * Resolve the actor for one Remote invocation.
 *
 * - No invocation (in-process call or tests) and the `owner` principal map to
 *   `user:owner`.
 * - Reserved `member` and `bot` principals map to `user:<id>` and `bot:<id>`
 *   when they carry a non-empty `id`.
 * - Any unknown kind, or a reserved kind without an id, throws
 *   {@link UnknownPrincipalError} instead of degrading to the owner.
 * @param invocation - `ctx.invocation`, `undefined` outside a Remote call.
 * @returns the actor string used for principal validation.
 */
export function resolveCaller(invocation: InvocationView | undefined): string {
  const principal = invocation?.peer.principal
  if (principal === undefined) return OWNER_ACTOR
  if (principal.kind === 'owner') return OWNER_ACTOR
  if (principal.kind === 'member') return `user:${principalId(principal)}`
  if (principal.kind === 'bot') return `bot:${principalId(principal)}`
  throw new UnknownPrincipalError(
    principal.kind,
    `principal kind "${principal.kind}" is not supported by the notifications plugin`,
  )
}

function principalId(principal: PrincipalView): string {
  if (principal.id === undefined || principal.id === '') {
    throw new UnknownPrincipalError(
      principal.kind,
      `principal kind "${principal.kind}" is missing an id`,
    )
  }
  return principal.id
}

/** Resolves the actor for one Remote invocation. */
export type NotificationCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface NotificationRemoteDeps {
  /** Notification domain service. */
  readonly notifications: NotificationService
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: NotificationCallerResolver
}

/** Remote namespace for notifications. */
export class NotificationRemoteService extends TypertRemoteService {
  private readonly notifications: NotificationService
  private readonly resolveCaller: NotificationCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - notification service and caller resolver.
   */
  constructor(ctx: Context, deps: NotificationRemoteDeps) {
    super(ctx, 'matterNotificationsRemote', { namespace: 'matterNotifications' })
    this.notifications = deps.notifications
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * List notifications ascending by `createdAt` then `id`.
   * @param request - optional limit and opaque cursor.
   * @returns one page of notifications.
   */
  @Remote('list')
  async list(request?: NotificationQuery): Promise<NotificationPage> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.notifications.list(request)
    })
  }

  /**
   * Acknowledge one notification; already-acknowledged records are idempotent.
   * @param notificationId - notification id.
   * @returns the acknowledged notification.
   */
  @Remote('ack')
  async ack(notificationId: string): Promise<Notification> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.notifications.ack(notificationId)
    })
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw notificationRemoteErrorOf(error)
  }
}
