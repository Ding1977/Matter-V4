/**
 * Access plugin public entry: member principals and tokens, MemberStore,
 * MatterAccessService, error mapping, Bearer provider, member policy,
 * `matterAccess` Remote service, and host plugin.
 *
 * @module @matter/plugin-access
 */

export {
  ACCESS_ERROR_CODES,
  AccessError,
  accessFailureOf,
  accessRemoteErrorOf,
  isAccessError,
  type AccessErrorCode,
  type AccessErrorDetailMap,
  type AccessErrorShape,
} from './errors.ts'
export {
  MEMBER_ID_PATTERN,
  MEMBER_LIMITS,
  MEMBER_TOKEN_BYTES,
  MEMBER_TOKEN_PATTERN,
  MEMBER_TOKEN_PREFIX,
  OWNER_ACTOR,
  UnknownPrincipalError,
  generateMemberToken,
  hashMemberToken,
  resolveCaller,
  type InvocationView,
  type Member,
  type MemberPrincipal,
  type PrincipalView,
} from './members.ts'
export {
  MEMBER_POLICY_ROLE_NAME,
  createMemberPolicy,
  type MemberAccessPolicy,
  type MemberGlobalRole,
  type MemberPolicyBinding,
  type MemberPolicyRequest,
} from './policy.ts'
export {
  MATTER_RPC_PATH_PATTERN,
  createMemberAuthenticationProvider,
  type MemberAuthRequest,
  type MemberAuthenticationProvider,
  type MemberPeerConnection,
} from './provider.ts'
export { AccessRemoteService, type AccessCallerResolver, type AccessRemoteDeps } from './remote.ts'
export {
  MEMBER_READONLY_ACTIONS,
  MatterAccessService,
  type MatterAccessServiceOptions,
  type MemberAction,
  type MemberTokenLookup,
} from './service.ts'
export { MemoryMemberStore, type MemberStore } from './store.ts'
export {
  ACCESS_NAMESPACE,
  ACCESS_SERVICE_KEY,
  type CreateMemberRequest,
  type CreateMemberResponse,
  type RevokeMemberRequest,
  type WhoamiResult,
} from './types.ts'
