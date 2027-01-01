/**
 * Team plugin public entry: domain types, TeamStore, TeamService, error
 * mapping, caller derivation, Remote service, and host plugin.
 *
 * @module @matter/plugin-team
 */

export {
  TEAM_ERROR_CODES,
  TeamError,
  isTeamError,
  teamFailureOf,
  teamRemoteErrorOf,
  type TeamErrorCode,
  type TeamErrorDetailMap,
  type TeamErrorShape,
} from './errors.ts'
export {
  OWNER_ACTOR,
  TeamRemoteService,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type PrincipalView,
  type TeamCallerResolver,
  type TeamRemoteDeps,
} from './remote.ts'
export { TeamService, type TeamServiceOptions } from './service.ts'
export { MemoryTeamStore, type TeamStore } from './store.ts'
export {
  TEAM_ID_PATTERN,
  TEAM_LIMITS,
  TEAM_MEMBER_ACTOR_PATTERN,
  TEAM_OWNER,
  type AddMemberRequest,
  type CreateTeamRequest,
  type RemoveMemberRequest,
  type Team,
} from './types.ts'
