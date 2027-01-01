/**
 * Storage port and in-memory provider for Comments and the plugin's own
 * append-only `comment_events` stream.
 *
 * The store allocates no ids; the service builds Comment records and passes
 * each comment with its `comment/added` event so `insertComment` writes both
 * atomically. Event `seq` is a monotonic stream separate from the Item kernel
 * event sequence.
 *
 * @module @matter/plugin-comments/store
 */
import { CommentError } from './errors.ts'
import {
  COMMENT_LIMITS,
  type Comment,
  type CommentEventPage,
  type CommentEventsRequest,
  type CommentStoredEvent,
  type ListCommentsRequest,
  type ListCommentsResult,
  type NewCommentEvent,
} from './types.ts'

/** Storage port for Comment records and the shared `comment_events` stream. */
export interface CommentStore {
  /**
   * Insert a comment and append its event atomically; reject duplicate ids.
   * @param comment - comment record to store.
   * @param event - `comment/added` event accompanying the comment.
   */
  insertComment(comment: Comment, event: NewCommentEvent): void
  /**
   * Read one comment by id.
   * @param commentId - comment id.
   * @returns the comment, or `undefined` when absent.
   */
  getComment(commentId: string): Comment | undefined
  /**
   * Filter, sort ascending by `createdAt` then `id`, and page comments.
   * @param query - optional item filter, limit, and opaque cursor.
   * @returns one page of comments.
   */
  listComments(query?: ListCommentsRequest): ListCommentsResult
  /**
   * Append one event to the shared stream and assign the next monotonic `seq`.
   * @param event - event to append.
   * @returns the stored event with its assigned `seq`.
   */
  appendEvent(event: NewCommentEvent): CommentStoredEvent
  /**
   * Read events in ascending `seq` order, filtered and paged.
   * @param query - optional item filter, `since` sequence, and limit.
   * @returns one page of stored events.
   */
  readEvents(query?: CommentEventsRequest): CommentEventPage
}

type CursorKey = readonly [createdAt: number, id: string]

function invalid(field: string, reason: string): CommentError<'comment/invalid'> {
  return new CommentError('comment/invalid', { field, reason })
}

function validateLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback
  if (!Number.isInteger(limit) || limit < 1 || limit > COMMENT_LIMITS.maxLimit) {
    throw invalid(
      'limit',
      `limit must be an integer between 1 and ${String(COMMENT_LIMITS.maxLimit)}`,
    )
  }
  return limit
}

function validateSince(since: number | undefined): number {
  if (since === undefined) return 0
  if (!Number.isInteger(since) || since < 0) {
    throw invalid('since', 'since must be a non-negative integer')
  }
  return since
}

function decodeCursor(cursor: string): CursorKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalid('cursor', 'cursor is not valid base64url JSON')
  }
  if (!Array.isArray(parsed)) throw invalid('cursor', 'cursor must encode a [createdAt, id] array')
  if (parsed.length !== 2) throw invalid('cursor', 'cursor must encode exactly two values')
  const createdAt: unknown = parsed[0]
  const id: unknown = parsed[1]
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw invalid('cursor', 'cursor createdAt must be a finite number')
  }
  if (typeof id !== 'string') throw invalid('cursor', 'cursor id must be a string')
  return [createdAt, id]
}

function encodeCursor(comment: Comment): string {
  return Buffer.from(JSON.stringify([comment.createdAt, comment.id]), 'utf8').toString('base64url')
}

/** Compare comments ascending by `createdAt` then `id`. */
function compareComments(left: Comment, right: Comment): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Positive when `comment` sorts after `cursor` in ascending order. */
function compareCommentToCursor(comment: Comment, cursor: CursorKey): number {
  if (comment.createdAt !== cursor[0]) return comment.createdAt - cursor[0]
  return comment.id.localeCompare(cursor[1])
}

/** In-memory comment store with a shared append-only `comment_events` stream. */
export class MemoryCommentStore implements CommentStore {
  private readonly comments = new Map<string, Comment>()
  private readonly events: CommentStoredEvent[] = []
  private nextSeq = 1

  /** Insert a comment and append its event atomically; reject duplicate ids. */
  insertComment(comment: Comment, event: NewCommentEvent): void {
    if (this.comments.has(comment.id)) throw new Error(`Comment ${comment.id} already exists`)
    if (event.itemId !== comment.itemId) {
      throw new Error(`event ${event.kind} does not match Item ${comment.itemId}`)
    }
    if (event.payload.comment.id !== comment.id) {
      throw new Error(`event ${event.kind} does not target Comment ${comment.id}`)
    }
    this.appendEvent(event)
    this.comments.set(comment.id, comment)
  }

  /** Read one comment by id. */
  getComment(commentId: string): Comment | undefined {
    return this.comments.get(commentId)
  }

  /** Filter, sort ascending by `createdAt` then `id`, and page comments. */
  listComments(query: ListCommentsRequest = {}): ListCommentsResult {
    const limit = validateLimit(query.limit, COMMENT_LIMITS.listDefaultLimit)
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const matching: Comment[] = []
    for (const comment of this.comments.values()) {
      if (query.itemId !== undefined && comment.itemId !== query.itemId) continue
      matching.push(comment)
    }
    matching.sort(compareComments)
    const remaining = cursor === undefined
      ? matching
      : matching.filter(comment => compareCommentToCursor(comment, cursor) > 0)
    const page = remaining.slice(0, limit)
    if (remaining.length > limit) {
      const last = page[page.length - 1]
      return { comments: page, next: encodeCursor(last) }
    }
    return { comments: page }
  }

  /** Append one event to the shared stream and assign the next monotonic `seq`. */
  appendEvent(event: NewCommentEvent): CommentStoredEvent {
    const stored = { ...event, seq: this.nextSeq } as CommentStoredEvent
    this.nextSeq += 1
    this.events.push(stored)
    return stored
  }

  /** Read events in ascending `seq` order, filtered and paged. */
  readEvents(query: CommentEventsRequest = {}): CommentEventPage {
    const limit = validateLimit(query.limit, COMMENT_LIMITS.eventsDefaultLimit)
    const since = validateSince(query.since)
    const matching = this.events.filter(event => {
      if (event.seq <= since) return false
      if (query.itemId !== undefined && event.itemId !== query.itemId) return false
      return true
    })
    const page = matching.slice(0, limit)
    if (matching.length > limit) {
      return { events: page, next: page[page.length - 1].seq }
    }
    return { events: page }
  }
}
