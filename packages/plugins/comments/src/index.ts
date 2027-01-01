/**
 * Comments plugin public entry: domain types, CommentStore, CommentService,
 * error mapping, caller derivation, Remote service, and host plugin.
 *
 * @module @matter/plugin-comments
 */

export {
  COMMENT_ERROR_CODES,
  CommentError,
  commentFailureOf,
  commentRemoteErrorOf,
  isCommentError,
  type CommentErrorCode,
  type CommentErrorDetailMap,
  type CommentErrorShape,
} from './errors.ts'
export {
  OWNER_ACTOR,
  CommentRemoteService,
  UnknownPrincipalError,
  resolveCaller,
  type CommentCallerResolver,
  type CommentRemoteDeps,
  type InvocationView,
  type PrincipalView,
} from './remote.ts'
export { CommentService, type CommentServiceOptions, type ItemLookup } from './service.ts'
export { MemoryCommentStore, type CommentStore } from './store.ts'
export {
  COMMENT_EVENT_KINDS,
  COMMENT_ID_PATTERN,
  COMMENT_LIMITS,
  type AddCommentRequest,
  type Comment,
  type CommentActor,
  type CommentAddedPayload,
  type CommentEventKind,
  type CommentEventPage,
  type CommentEventPayloadMap,
  type CommentEventsRequest,
  type CommentStoredEvent,
  type ListCommentsRequest,
  type ListCommentsResult,
  type NewCommentEvent,
} from './types.ts'
