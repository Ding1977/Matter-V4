import { describe, expect, it } from 'vitest'
import {
  RemoteError,
  type RemoteErrorCode,
  type RemoteErrorDetailsMap,
} from '@deepseek-ai/dsh-typert-protocol'
import {
  COMMENT_ERROR_CODES,
  CommentError,
  commentFailureOf,
  commentRemoteErrorOf,
  isCommentError,
  type CommentErrorCode,
  type CommentErrorDetailMap,
} from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<CommentErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  CommentErrorDetailMap[CommentErrorCode] extends RemoteErrorDetailsMap[CommentErrorCode] ? true : false
>
type _InvalidDetails = Assert<
  RemoteErrorDetailsMap['comment/invalid'] extends { readonly field: string; readonly reason: string }
    ? true
    : false
>
type _NotFoundDetails = Assert<
  RemoteErrorDetailsMap['comment/item-not-found'] extends { readonly itemId: string } ? true : false
>

const COMMENT_DETAILS: { readonly [K in CommentErrorCode]: CommentErrorDetailMap[K] } = {
  'comment/invalid': { field: 'body', reason: 'bad' },
  'comment/item-not-found': { itemId: 'ITM-404' },
}

function remoteOf(error: unknown): RemoteError {
  const result = commentRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('comment error mapping', () => {
  it('keeps the two comment error codes and their details in the key set', () => {
    expect(COMMENT_ERROR_CODES).toHaveLength(2)
    expect(Object.keys(COMMENT_DETAILS).sort()).toEqual([...COMMENT_ERROR_CODES].sort())
    expect(COMMENT_ERROR_CODES).toEqual(['comment/invalid', 'comment/item-not-found'])
  })

  it('maps every comment/* code with its details and message', () => {
    for (const code of COMMENT_ERROR_CODES) {
      const details = COMMENT_DETAILS[code]
      const error = new CommentError<CommentErrorCode>(code, details, `domain ${code}`)
      expect(isCommentError(error)).toBe(true)
      expect(commentFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      expect(error.toJSON()).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('defaults the message to the code', () => {
    const error = new CommentError('comment/invalid', { field: 'body', reason: 'bad' })
    expect(error.message).toBe('comment/invalid')
    expect(error.name).toBe('CommentError')
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(isCommentError(plain)).toBe(false)
    expect(commentFailureOf(plain)).toBeUndefined()
    expect(commentRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(commentFailureOf(value)).toBeUndefined()
    expect(commentRemoteErrorOf(value)).toBe(value)
    expect(commentFailureOf(null)).toBeUndefined()
  })
})
