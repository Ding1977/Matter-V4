import { describe, expect, it } from 'vitest'
import * as surface from '../src/index.ts'

describe('@matter/plugin-comments public entry', () => {
  it('re-exports the domain types, store, service, errors, actor helpers, and Remote service', () => {
    expect(surface.COMMENT_ERROR_CODES).toEqual(['comment/invalid', 'comment/item-not-found'])
    expect(surface.COMMENT_LIMITS).toEqual({
      bodyMaxLength: 4000,
      listDefaultLimit: 50,
      eventsDefaultLimit: 100,
      maxLimit: 200,
    })
    expect(surface.COMMENT_ID_PATTERN.test('CMT-1')).toBe(true)
    expect(surface.COMMENT_ID_PATTERN.test('CMT-0')).toBe(false)
    expect(surface.COMMENT_EVENT_KINDS).toEqual(['comment/added'])
    expect(surface.OWNER_ACTOR).toBe('user:owner')
    expect(typeof surface.resolveCaller).toBe('function')
    expect(surface.UnknownPrincipalError).toBeTypeOf('function')
    expect(surface.CommentError).toBeTypeOf('function')
    expect(typeof surface.isCommentError).toBe('function')
    expect(typeof surface.commentFailureOf).toBe('function')
    expect(typeof surface.commentRemoteErrorOf).toBe('function')
    expect(surface.CommentService).toBeTypeOf('function')
    expect(surface.MemoryCommentStore).toBeTypeOf('function')
    expect(surface.CommentRemoteService).toBeTypeOf('function')
    expect(surface.CommentRemoteService).not.toBe(surface.CommentService)
  })
})
