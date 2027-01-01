/**
 * Remote surface for member directory management and identity inspection.
 *
 * Five `@Remote` methods expose member creation, lookup, listing, revocation,
 * and `whoami` over the `matterAccess` namespace. Request DTOs never carry the
 * caller actor or owner: the caller is derived from `ctx.invocation` and
 * access failures map onto `RemoteError`; other failures pass through for the
 * Gateway. Write methods are owner-only through DSH's `member` policy; only
 * `whoami` is on the fixed member action whitelist.
 *
 * @module @matter/plugin-access/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { accessRemoteErrorOf } from './errors.ts'
import type { Member } from './members.ts'
import type { MatterAccessService } from './service.ts'
import type {
  CreateMemberRequest,
  CreateMemberResponse,
  RevokeMemberRequest,
  WhoamiResult,
} from './types.ts'

/** Resolves the actor for one Remote invocation. */
export type AccessCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface AccessRemoteDeps {
  /** Member directory service. */
  readonly access: MatterAccessService
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: AccessCallerResolver
}

/** Remote namespace for the member access plugin. */
export class AccessRemoteService extends TypertRemoteService {
  private readonly access: MatterAccessService
  private readonly resolveCaller: AccessCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - access service and caller resolver.
   */
  constructor(ctx: Context, deps: AccessRemoteDeps) {
    super(ctx, 'matterAccessRemote', { namespace: 'matterAccess' })
    this.access = deps.access
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * Create a member and return its plaintext bearer token once.
   * @param request - member display name without caller actor fields.
   * @returns the created member metadata and plaintext token.
   */
  @Remote('createMember')
  async createMember(request: CreateMemberRequest): Promise<CreateMemberResponse> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.access.createMember(request)
    })
  }

  /**
   * Read one member; revoked members remain visible with `revokedAt`.
   * @param memberId - member id.
   * @returns the member, or `null` when it does not exist.
   */
  @Remote('getMember')
  async getMember(memberId: string): Promise<Member | null> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.access.getMember(memberId)
    })
  }

  /**
   * List members ordered by `createdAt` then `id` ascending.
   * @returns all members without token or hash fields.
   */
  @Remote('listMembers')
  async listMembers(): Promise<readonly Member[]> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return [...this.access.listMembers()]
    })
  }

  /**
   * Revoke one member and invalidate its access.
   * @param request - member id to revoke.
   * @returns the revoked member.
   */
  @Remote('revokeMember')
  async revokeMember(request: RevokeMemberRequest): Promise<Member> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.access.revokeMember(request)
    })
  }

  /**
   * Return the caller identity derived from the invocation principal.
   * @returns owner or member identity with its actor.
   */
  @Remote('whoami')
  async whoami(): Promise<WhoamiResult> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.access.whoami(this.ctx.invocation)
    })
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw accessRemoteErrorOf(error)
  }
}
