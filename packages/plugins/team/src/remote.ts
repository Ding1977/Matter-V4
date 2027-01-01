/**
 * Remote surface for Team records and caller principal derivation.
 *
 * Five `@Remote` methods expose team creation, lookup, listing, and member
 * changes over the `matterTeams` namespace. Request DTOs never carry the
 * caller actor: writes resolve the caller from `ctx.invocation` (format
 * validation only, since teams have no event stream) and map team failures
 * onto `RemoteError`; other failures pass through for the Gateway.
 *
 * @module @matter/plugin-team/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { teamRemoteErrorOf } from './errors.ts'
import type { TeamService } from './service.ts'
import type {
  AddMemberRequest,
  CreateTeamRequest,
  RemoveMemberRequest,
  Team,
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

/** Error raised when a principal cannot be mapped to a team actor. */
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
 * @returns the actor string for diagnostics and future audit events.
 */
export function resolveCaller(invocation: InvocationView | undefined): string {
  const principal = invocation?.peer.principal
  if (principal === undefined) return OWNER_ACTOR
  if (principal.kind === 'owner') return OWNER_ACTOR
  if (principal.kind === 'member') return `user:${principalId(principal)}`
  if (principal.kind === 'bot') return `bot:${principalId(principal)}`
  throw new UnknownPrincipalError(
    principal.kind,
    `principal kind "${principal.kind}" is not supported by the team plugin`,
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
export type TeamCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface TeamRemoteDeps {
  /** Team domain service. */
  readonly teams: TeamService
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: TeamCallerResolver
}

/** Remote namespace for teams. */
export class TeamRemoteService extends TypertRemoteService {
  private readonly teams: TeamService
  private readonly resolveCaller: TeamCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - team service and caller resolver.
   */
  constructor(ctx: Context, deps: TeamRemoteDeps) {
    super(ctx, 'matterTeamsRemote', { namespace: 'matterTeams' })
    this.teams = deps.teams
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * Create a team; the owner is fixed and the caller actor is derived server-side.
   * @param request - team name and optional description without the caller actor.
   * @returns the created team.
   */
  @Remote('createTeam')
  async createTeam(request: CreateTeamRequest): Promise<Team> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.teams.createTeam(request)
    })
  }

  /**
   * Read one team.
   * @param teamId - team id.
   * @returns the team, or `null` when it does not exist.
   */
  @Remote('getTeam')
  async getTeam(teamId: string): Promise<Team | null> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.teams.getTeam(teamId)
    })
  }

  /**
   * List teams ordered by `createdAt` then `id` ascending.
   * @returns all teams.
   */
  @Remote('listTeams')
  async listTeams(): Promise<readonly Team[]> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return [...this.teams.listTeams()]
    })
  }

  /**
   * Add one member actor; adding an existing member is an idempotent no-op.
   * @param teamId - target team id.
   * @param request - member actor to add.
   * @returns the current or updated team.
   */
  @Remote('addMember')
  async addMember(teamId: string, request: AddMemberRequest): Promise<Team> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.teams.addMember(teamId, request)
    })
  }

  /**
   * Remove one member actor; removing an absent member is an idempotent no-op.
   * @param teamId - target team id.
   * @param request - member actor to remove.
   * @returns the current or updated team.
   */
  @Remote('removeMember')
  async removeMember(teamId: string, request: RemoveMemberRequest): Promise<Team> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.teams.removeMember(teamId, request)
    })
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw teamRemoteErrorOf(error)
  }
}
