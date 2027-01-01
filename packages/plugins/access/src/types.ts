/**
 * Wire DTOs for the `matterAccess` Remote namespace.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only. Request DTOs never carry the caller actor or owner;
 * the caller is derived from the invocation principal by the Remote layer.
 * Member metadata never includes a token or token hash.
 *
 * @module @matter/plugin-access/types
 */
import type { Member } from './members.ts'

export type { Member, MemberPrincipal } from './members.ts'

/** Wire namespace of the member access Remote surface. */
export const ACCESS_NAMESPACE = 'matterAccess' as const

/** Cordis service key holding the `matterAccess` Remote service. */
export const ACCESS_SERVICE_KEY = 'matterAccessRemote' as const

/** Request body for `matterAccess/createMember`. */
export interface CreateMemberRequest {
  /** Display name, 1–64 characters after trimming; duplicates allowed. */
  readonly name: string
}

/** Response of `matterAccess/createMember`; the only place the plaintext token appears. */
export interface CreateMemberResponse {
  /** Created member metadata without token or hash. */
  readonly member: Member
  /** Plaintext bearer token, `mat_` plus 43 base64url characters. */
  readonly token: string
}

/** Request body for `matterAccess/revokeMember`. */
export interface RevokeMemberRequest {
  /** Member id to revoke. */
  readonly memberId: string
}

/** Result of `matterAccess/whoami` for the owner or a member principal. */
export interface WhoamiResult {
  /** Derived actor: `user:owner` or `user:<memberId>`. */
  readonly actor: string
  /** Principal kind the Host fixed for this call. */
  readonly kind: 'owner' | 'member'
  /** Member id, present only for the `member` kind. */
  readonly id?: string
}
