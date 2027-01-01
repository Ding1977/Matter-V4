import { describe, expect, it } from 'vitest'
import type {
  AddCommentRequest,
  Comment,
  CommentEventPage,
  CommentEventsRequest,
  CommentStoredEvent,
  ListCommentsRequest,
  ListCommentsResult,
} from '../src/types.ts'

type Assert<T extends true> = T
type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false
type _AddNoAuthor = Assert<HasKey<AddCommentRequest, 'author'> extends false ? true : false>
type _AddNoActor = Assert<HasKey<AddCommentRequest, 'actor'> extends false ? true : false>
type _AddNoCreatedAt = Assert<HasKey<AddCommentRequest, 'createdAt'> extends false ? true : false>
type _AddOnlyBody = Assert<keyof AddCommentRequest extends 'body' ? true : false>
type _CommentKeys = Assert<
  keyof Comment extends 'id' | 'itemId' | 'author' | 'body' | 'createdAt' ? true : false
>
type _ListKeys = Assert<keyof ListCommentsRequest extends 'itemId' | 'limit' | 'cursor' ? true : false>
type _EventsKeys = Assert<keyof CommentEventsRequest extends 'itemId' | 'since' | 'limit' ? true : false>

const COMMENT: Comment = {
  id: 'CMT-1',
  itemId: 'ITM-1',
  author: 'user:MEM-1',
  body: 'hello',
  createdAt: 1_000,
}

function isJsonSafe(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return false
  if (ancestors.has(value)) return false
  ancestors.add(value)
  const ok = Object.values(value as Record<string, unknown>).every(item => isJsonSafe(item, ancestors))
  ancestors.delete(value)
  return ok
}

describe('Comment wire DTOs', () => {
  it('round-trips Comment, list pages, and event pages through JSON', () => {
    const page: ListCommentsResult = { comments: [COMMENT], next: 'cursor-1' }
    const event: CommentStoredEvent = {
      seq: 1,
      kind: 'comment/added',
      itemId: 'ITM-1',
      payload: { comment: COMMENT, actor: 'user:MEM-1', at: 1_000 },
    }
    const events: CommentEventPage = { events: [event], next: 1 }
    const bareEvents: CommentEventPage = { events: [] }
    const payload = { COMMENT, page, events, bareEvents }
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload)
    expect(isJsonSafe(payload)).toBe(true)
  })

  it('keeps request wrappers free of caller author, actor, and createdAt fields', () => {
    const add: AddCommentRequest = { body: 'hello' }
    const list: ListCommentsRequest = { itemId: 'ITM-1', limit: 10, cursor: 'next-cursor' }
    const events: CommentEventsRequest = { itemId: 'ITM-1', since: 2, limit: 20 }
    const payload = { add, list, events }
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload)
    expect(add).not.toHaveProperty('author')
    expect(add).not.toHaveProperty('actor')
    expect(add).not.toHaveProperty('createdAt')
    expect(isJsonSafe(payload)).toBe(true)
  })
})
