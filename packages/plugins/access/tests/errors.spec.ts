import { describe, expect, it } from 'vitest'
import {
  RemoteError,
  type RemoteErrorCode,
  type RemoteErrorDetailsMap,
} from '@deepseek-ai/dsh-typert-protocol'
import {
  ACCESS_ERROR_CODES,
  AccessError,
  accessFailureOf,
  accessRemoteErrorOf,
  isAccessError,
  type AccessErrorCode,
  type AccessErrorDetailMap,
} from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<AccessErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  AccessErrorDetailMap[AccessErrorCode] extends RemoteErrorDetailsMap[AccessErrorCode] ? true : false
>
type _NotFoundDetails = Assert<
  RemoteErrorDetailsMap['access/not-found'] extends { readonly memberId: string } ? true : false
>
type _InvalidDetails = Assert<
  RemoteErrorDetailsMap['access/invalid'] extends { readonly field: string; readonly reason: string } ? true : false
>

const ACCESS_DETAILS: { readonly [K in AccessErrorCode]: AccessErrorDetailMap[K] } = {
  'access/invalid': { field: 'name', reason: 'bad' },
  'access/not-found': { memberId: 'MEM-404' },
}

function remoteOf(error: unknown): RemoteError {
  const result = accessRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('access error mapping', () => {
  it('keeps the two access error codes and their details in the key set', () => {
    expect(ACCESS_ERROR_CODES).toHaveLength(2)
    expect(Object.keys(ACCESS_DETAILS).sort()).toEqual([...ACCESS_ERROR_CODES].sort())
    expect(ACCESS_ERROR_CODES).toEqual(['access/invalid', 'access/not-found'])
  })

  it('maps every access/* code with its details and message', () => {
    for (const code of ACCESS_ERROR_CODES) {
      const details = ACCESS_DETAILS[code]
      const error = new AccessError<AccessErrorCode>(code, details, `domain ${code}`)
      expect(isAccessError(error)).toBe(true)
      expect(accessFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      expect(error.toJSON()).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('defaults the message to the code', () => {
    const error = new AccessError('access/not-found', { memberId: 'MEM-1' })
    expect(error.message).toBe('access/not-found')
    expect(error.name).toBe('AccessError')
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(isAccessError(plain)).toBe(false)
    expect(accessFailureOf(plain)).toBeUndefined()
    expect(accessRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(accessFailureOf(value)).toBeUndefined()
    expect(accessRemoteErrorOf(value)).toBe(value)
    expect(accessFailureOf(null)).toBeUndefined()
  })
})
