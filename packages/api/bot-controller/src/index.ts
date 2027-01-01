/**
 * Bot Remote contract adapter: wire DTOs, error mapping, caller derivation,
 * and the `matterBots` Remote service.
 *
 * @module @matter/bot-controller
 */

export type {
  AssignRequest,
  Bot,
  CreateBotRequest,
  DispatchRequest,
  EvidenceKind,
  EvidenceRef,
  Item,
  JsonValue,
  Run,
  RunError,
  RunEventKind,
  RunEventPage,
  RunEventPayloadMap,
  RunEventQuery,
  RunPage,
  RunQuery,
  RunStatus,
  RunStoredEvent,
} from './dto.ts'
export { botFailureOf, botRemoteErrorOf } from './errors.ts'
export {
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type PrincipalView,
} from './actor.ts'
export { BotRemoteService, type BotCallerResolver, type BotRemoteDeps } from './remote.ts'
