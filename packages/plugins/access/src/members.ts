/**
 * Member principal, token helpers, and principal-to-actor resolution.
 *
 * The `member` principal kind is merged into DSH's `PrincipalMap` here; every
 * runtime principal carries only `kind` and `id`, never a token. Tokens are
 * 32-byte random values with a `mat_` prefix; only their SHA-256 hex digest is
 * indexed by the member store.
 *
 * @module @matter/plugin-access/members
 */
import { createHash, randomBytes } from 'node:crypto'

/** Member limits shared by validation and the wire contract. */
export const MEMBER_LIMITS = {
  /** Maximum member name length in characters after trimming. */
  nameMaxLength: 64,
} as const

/** Valid member id format. */
export const MEMBER_ID_PATTERN = /^MEM-[1-9]\d*$/

/** Token prefix for member bearer credentials. */
export const MEMBER_TOKEN_PREFIX = 'mat_'

/** Valid member token format: `mat_` plus 43 base64url characters. */
export const MEMBER_TOKEN_PATTERN = /^mat_[A-Za-z0-9_-]{43}$/

/** Number of random bytes in a member token. */
export const MEMBER_TOKEN_BYTES = 32

/** Owner actor used for the deployment owner and for in-process calls. */
export const OWNER_ACTOR = 'user:owner'

/** Member record managed by the access plugin; never carries a token or hash. */
export interface Member {
  /** Identifier assigned by the service, `MEM-<n>`. */
  readonly id: string
  /** Display name, 1–64 characters after trimming; duplicates allowed. */
  readonly name: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Revocation time, epoch milliseconds; absent while the member is active. */
  readonly revokedAt?: number
}

/** Caller identity of one member authenticated through the Bearer provider. */
export interface MemberPrincipal {
  /** Principal kind fixed by the Host. */
  readonly kind: 'member'
  /** Member identifier fixed by the Host. */
  readonly id: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** One member of this Matter deployment, active or tracked after revocation. */
    member: MemberPrincipal
  }
}

/** Minimal principal fields read by the caller resolver. */
export interface PrincipalView {
  /** Principal kind fixed by the Host; the built-in kind is `owner`. */
  readonly kind: string
  /** Member identifier carried by the `member` kind. */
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

/** Error raised when a principal cannot be mapped to an access actor. */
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
 * - The `member` principal maps to `user:<id>` when it carries a non-empty id.
 * - Any unknown kind, or a member without an id, throws
 *   {@link UnknownPrincipalError} instead of degrading to the owner.
 * @param invocation - `ctx.invocation`, `undefined` outside a Remote call.
 * @returns the actor string for diagnostics and audit events.
 */
export function resolveCaller(invocation: InvocationView | undefined): string {
  const principal = invocation?.peer.principal
  if (principal === undefined) return OWNER_ACTOR
  if (principal.kind === 'owner') return OWNER_ACTOR
  if (principal.kind === 'member') return `user:${principalId(principal)}`
  throw new UnknownPrincipalError(
    principal.kind,
    `principal kind "${principal.kind}" is not supported by the access plugin`,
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

/**
 * Generate a fresh 32-byte base64url member token with the `mat_` prefix.
 * @returns plaintext token shown only in the `createMember` response.
 */
export function generateMemberToken(): string {
  return `${MEMBER_TOKEN_PREFIX}${randomBytes(MEMBER_TOKEN_BYTES).toString('base64url')}`
}

/**
 * Hash a plaintext member token to its hex SHA-256 digest.
 * @param token - plaintext member token.
 * @returns lowercase hex digest used as the store index key.
 */
export function hashMemberToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
