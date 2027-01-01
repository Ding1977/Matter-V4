/**
 * Member remote-access policy.
 *
 * Every question recomputes from live directory state: an active member gets
 * one binding over the `global` resource whose role lists the fixed read-only
 * actions plus plugin-registered member actions; a missing or revoked member
 * gets no bindings. `explain` names `member-not-found` and `member-revoked`
 * refusals; unlisted actions fall through to the Gateway's `no-allow`.
 *
 * @module @matter/plugin-access/policy
 */
import type { MemberPrincipal } from './members.ts'
import type { MatterAccessService } from './service.ts'

/** Role bound to the global resource for active members. */
export interface MemberGlobalRole {
  /** Role name for diagnostics. */
  readonly name: string
  /** Resource kind the role binds. */
  readonly resource: 'global'
  /** Actions the role allows on its binding's resource. */
  readonly actions: readonly string[]
}

/** One binding over the global resource. */
export interface MemberPolicyBinding {
  /** Role listing the member-visible actions. */
  readonly role: MemberGlobalRole
  /** Global resource every Matter RPC defaults to. */
  readonly resource: { readonly kind: 'global' }
}

/** Minimal remote-access request passed to `explain`. */
export interface MemberPolicyRequest {
  /** Member principal whose call was refused. */
  readonly principal: MemberPrincipal
  /** Refused `<namespace>/<method>` action. */
  readonly action: string
  /** Resources the action touched. */
  readonly resources: readonly { readonly kind: string; readonly id?: string }[]
  /** Validated call arguments when present. */
  readonly args?: Readonly<Record<string, unknown>>
}

/** Policy shape registered with DSH `remoteAccess` for the `member` kind. */
export interface MemberAccessPolicy {
  /**
   * Compute the member's current bindings.
   * @param principal - member principal asking.
   * @returns one global binding while active, otherwise an empty list.
   */
  bindings(principal: MemberPrincipal): readonly MemberPolicyBinding[]
  /**
   * Name the refusal reason for a denied request.
   * @param request - refused request.
   * @returns `member-not-found`, `member-revoked`, or `undefined` for `no-allow`.
   */
  explain(request: MemberPolicyRequest): string | undefined
}

/** Role name used by the single member global binding. */
export const MEMBER_POLICY_ROLE_NAME = 'member:global'

/**
 * Build the `member` remote-access policy from live service state.
 * @param service - member lookup and visible action set.
 * @returns policy registered for the `member` principal kind.
 */
export function createMemberPolicy(
  service: Pick<MatterAccessService, 'getMember' | 'visibleMemberActions'>,
): MemberAccessPolicy {
  return {
    bindings(principal) {
      const member = service.getMember(principal.id)
      if (member === null || member.revokedAt !== undefined) return []
      return [
        {
          role: {
            name: MEMBER_POLICY_ROLE_NAME,
            resource: 'global',
            actions: service.visibleMemberActions(),
          },
          resource: { kind: 'global' },
        },
      ]
    },
    explain(request) {
      const member = service.getMember(request.principal.id)
      if (member === null) return 'member-not-found'
      if (member.revokedAt !== undefined) return 'member-revoked'
      return undefined
    },
  }
}
