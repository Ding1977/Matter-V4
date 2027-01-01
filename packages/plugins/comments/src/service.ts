/**
 * Comment domain service: body validation, Item existence check, id
 * allocation, and atomic comment plus event writes. The service depends only
 * on the published Item lookup and the comment store, never on Item fields or
 * kernel events.
 *
 * @module @matter/plugin-comments/service
 */
import { CommentError } from './errors.ts'
import type { CommentStore } from './store.ts'
import {
  COMMENT_LIMITS,
  type AddCommentRequest,
  type Comment,
  type CommentActor,
  type CommentEventPage,
  type CommentEventsRequest,
  type ListCommentsRequest,
  type ListCommentsResult,
  type NewCommentEvent,
} from './types.ts'

/** Item operations the comments service needs; `ItemService` satisfies this shape. */
export interface ItemLookup {
  /**
   * Read one Item; only presence is checked by the comments service.
   * @param id - Item id.
   * @returns the Item view when it exists, otherwise `undefined`.
   */
  get(id: string): unknown
}

/** Dependencies for {@link CommentService}. */
export interface CommentServiceOptions {
  /** Store persisting comments and the plugin's event stream. */
  readonly store: CommentStore
  /** Read-only Item lookup used to verify comment targets exist. */
  readonly item: ItemLookup
  /** Clock used for `createdAt` and event `at`; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Creates, lists, and replays comments tied to existing Items. */
export class CommentService {
  private readonly store: CommentStore
  private readonly item: ItemLookup
  private readonly now: () => number

  /**
   * @param options - store, Item lookup, and optional clock.
   */
  constructor(options: CommentServiceOptions) {
    this.store = options.store
    this.item = options.item
    this.now = options.now ?? Date.now
  }

  /**
   * Validate the body and Item existence, then write the comment and its
   * `comment/added` event atomically.
   * @param itemId - target Item id.
   * @param request - comment body without author or timestamps.
   * @param actor - caller actor derived from the invocation principal.
   * @returns the created comment.
   */
  add(itemId: string, request: AddCommentRequest, actor: CommentActor): Comment {
    const body = validateBody(request.body)
    const targetId = validateItemId(itemId)
    if (this.item.get(targetId) === undefined) {
      throw new CommentError('comment/item-not-found', { itemId: targetId })
    }
    const at = this.now()
    const comment: Comment = {
      id: this.nextCommentId(),
      itemId: targetId,
      author: actor,
      body,
      createdAt: at,
    }
    const event: NewCommentEvent<'comment/added'> = {
      kind: 'comment/added',
      itemId: targetId,
      payload: { comment, actor, at },
    }
    this.store.insertComment(comment, event)
    return comment
  }

  /**
   * List comments ascending by `createdAt` then `id`, optionally filtered and paged.
   * @param query - optional item filter, limit, and opaque cursor.
   * @returns one page of comments.
   */
  list(query: ListCommentsRequest = {}): ListCommentsResult {
    return this.store.listComments(query)
  }

  /**
   * Read the plugin's event stream in ascending `seq` order, optionally filtered and paged.
   * @param query - optional item filter, `since` sequence, and limit.
   * @returns one page of comment events.
   */
  events(query: CommentEventsRequest = {}): CommentEventPage {
    return this.store.readEvents(query)
  }

  private nextCommentId(): string {
    let max = 0
    let cursor: string | undefined
    do {
      const page = this.store.listComments({
        limit: COMMENT_LIMITS.maxLimit,
        ...(cursor === undefined ? {} : { cursor }),
      })
      for (const comment of page.comments) {
        const match = /^CMT-(\d+)$/.exec(comment.id)
        if (match === null) continue
        const value = Number(match[1])
        if (value > max) max = value
      }
      cursor = page.next
    } while (cursor !== undefined)
    return `CMT-${String(max + 1)}`
  }
}

function validateBody(value: unknown): string {
  if (typeof value !== 'string') {
    throw new CommentError('comment/invalid', { field: 'body', reason: 'body must be a string' })
  }
  if (value.includes('\u0000')) {
    throw new CommentError('comment/invalid', {
      field: 'body',
      reason: 'body must not contain NUL characters',
    })
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new CommentError('comment/invalid', {
      field: 'body',
      reason: 'body must be a non-empty string',
    })
  }
  if (trimmed.length > COMMENT_LIMITS.bodyMaxLength) {
    throw new CommentError('comment/invalid', {
      field: 'body',
      reason: `body must be at most ${String(COMMENT_LIMITS.bodyMaxLength)} characters`,
    })
  }
  return trimmed
}

function validateItemId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new CommentError('comment/item-not-found', {
      itemId: typeof value === 'string' ? value : String(value),
    })
  }
  return value
}
