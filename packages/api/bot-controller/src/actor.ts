/**
 * Caller principal to Bot actor derivation.
 *
 * The Remote surface never accepts `actor` on the wire: the host derives it
 * from `ctx.invocation.peer.principal`, the identity fixed by the connection
 * layer. M4 serves only the deployment owner, so every admitted call maps to
 * `user:owner`.
 *
 * @module @matter/bot-controller/actor
 */
import type { Actor } from '@matter/item'

/** Owner actor used for the deployment owner and for in-process calls. */
export const OWNER_ACTOR: Actor = 'user:owner'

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

/** Error raised when a principal cannot be mapped to a Bot actor. */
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
 * @returns the actor string recorded on domain events.
 */
export function resolveCaller(invocation: InvocationView | undefined): Actor {
  const principal = invocation?.peer.principal
  if (principal === undefined) return OWNER_ACTOR
  if (principal.kind === 'owner') return OWNER_ACTOR
  if (principal.kind === 'member') return `user:${principalId(principal)}`
  if (principal.kind === 'bot') return `bot:${principalId(principal)}`
  throw new UnknownPrincipalError(
    principal.kind,
    `principal kind "${principal.kind}" is not supported by the bot controller`,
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
