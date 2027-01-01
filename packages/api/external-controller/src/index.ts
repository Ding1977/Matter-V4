/**
 * External executor contract adapter: wire DTOs, error mapping, caller
 * derivation, the `matterExternal` Remote service, callback route, and
 * overdue sweeper.
 *
 * @module @matter/external-controller
 */

export type {
  CreateExecutorRequest,
  DispatchExternalRequest,
  DispatchExternalResult,
  DispatchRequest,
  EvidenceKind,
  EvidenceRef,
  ExecutorType,
  ExternalEventKind,
  ExternalEventPage,
  ExternalEventPayloadMap,
  ExternalEventQuery,
  ExternalExecutor,
  ExternalStoredEvent,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
  ExternalTaskStatus,
  ReceiptRequest,
  ReceiptStatus,
} from './dto.ts'
export { externalFailureOf, externalRemoteErrorOf } from './errors.ts'
export {
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type PrincipalView,
} from './actor.ts'
export {
  ExternalRemoteService,
  type ExternalCallerResolver,
  type ExternalRemoteDeps,
} from './remote.ts'
export {
  CALLBACK_MAX_BODY_BYTES,
  CALLBACK_PATH,
  createCallbackHandler,
  registerCallbackRoute,
  type CallbackHandler,
  type CallbackHandlerDeps,
  type CallbackWebServer,
} from './callback.ts'
export {
  DEFAULT_OVERDUE_SWEEP_MS,
  startOverdueSweeper,
  type OverdueSweeperOptions,
} from './sweeper.ts'
