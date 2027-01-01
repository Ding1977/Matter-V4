/**
 * Comment domain types and wire request DTOs.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only. Request DTOs never carry the caller actor, author,
 * or creation time; those are derived server-side by the Remote layer.
 *
 * @module @matter/plugin-comments/types
 */

/** Comment limits shared by validation, pagination defaults, and the wire contract. */
export const COMMENT_LIMITS = {
  /** Maximum comment body length in characters after trimming. */
  bodyMaxLength: 4000,
  /** Default page size for comment listings. */
  listDefaultLimit: 50,
  /** Default page size for comment event reads. */
  eventsDefaultLimit: 100,
  /** Maximum page size for comment listings and event reads. */
  maxLimit: 200,
} as const

/** Valid comment id format. */
export const COMMENT_ID_PATTERN = /^CMT-[1-9]\d*$/

/** Event kinds stored in the comments plugin's own event stream. */
export const COMMENT_EVENT_KINDS = ['comment/added'] as const

/** One comment event kind. */
export type CommentEventKind = (typeof COMMENT_EVENT_KINDS)[number]

/** Actor recorded as the comment author: `user:owner`, `user:<memberId>`, or `bot:<botId>`. */
export type CommentActor = string

/** Comment record managed by the comments plugin. */
export interface Comment {
  /** Identifier assigned by the service, `CMT-<n>`. */
  readonly id: string
  /** Item this comment is attached to; not an Item capability or field. */
  readonly itemId: string
  /** Author actor derived from the invocation principal. */
  readonly author: CommentActor
  /** Trimmed body, 1–4000 characters, never containing NUL. */
  readonly body: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
}

/** Request body for `matterComments/add`; author and timestamps are derived server-side. */
export interface AddCommentRequest {
  /** Comment text, 1–4000 characters after trimming; NUL is rejected. */
  readonly body: string
}

/** Request for `matterComments/list`. */
export interface ListCommentsRequest {
  /** Restrict to one Item. */
  readonly itemId?: string
  /** Page size, 1–200, default 50. */
  readonly limit?: number
  /** Opaque base64url cursor from the previous page. */
  readonly cursor?: string
}

/** One page of comments, ascending by `createdAt` then `id`. */
export interface ListCommentsResult {
  /** Comments in the requested page. */
  readonly comments: readonly Comment[]
  /** Cursor for the next page when more comments exist. */
  readonly next?: string
}

/** Payload of `comment/added`. */
export interface CommentAddedPayload {
  /** Comment written atomically with this event. */
  readonly comment: Comment
  /** Actor that added the comment. */
  readonly actor: CommentActor
  /** Event time, epoch milliseconds. */
  readonly at: number
}

/** Payload type per comment event kind. */
export interface CommentEventPayloadMap {
  'comment/added': CommentAddedPayload
}

/** One event waiting to be appended; the store assigns `seq`. */
export interface NewCommentEvent<K extends CommentEventKind = CommentEventKind> {
  /** Comment event kind. */
  readonly kind: K
  /** Item the event belongs to, listed on the event row. */
  readonly itemId: string
  /** Event payload. */
  readonly payload: CommentEventPayloadMap[K]
}

/** One persisted comment event with its sequence number in the plugin's own stream. */
export type CommentStoredEvent = {
  [K in CommentEventKind]: NewCommentEvent<K> & { readonly seq: number }
}[CommentEventKind]

/** Query for `matterComments/events`. */
export interface CommentEventsRequest {
  /** Restrict to one Item. */
  readonly itemId?: string
  /** Return events with `seq > since`; defaults to 0. */
  readonly since?: number
  /** Page size, 1–200, default 100. */
  readonly limit?: number
}

/** One page of comment events in ascending `seq` order. */
export interface CommentEventPage {
  /** Events in the requested page. */
  readonly events: readonly CommentStoredEvent[]
  /** `seq` to pass as the next `since` when more events exist. */
  readonly next?: number
}
