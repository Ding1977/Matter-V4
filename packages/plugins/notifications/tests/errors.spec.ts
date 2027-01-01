import { describe, expect, it } from 'vitest'
import {
  RemoteError,
  type RemoteErrorCode,
  type RemoteErrorDetailsMap,
} from '@deepseek-ai/dsh-typert-protocol'
import {
  NOTIFICATION_ERROR_CODES,
  NotificationError,
  isNotificationError,
  notificationFailureOf,
  notificationRemoteErrorOf,
  type NotificationErrorCode,
  type NotificationErrorDetailMap,
} from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<NotificationErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  NotificationErrorDetailMap[NotificationErrorCode] extends RemoteErrorDetailsMap[NotificationErrorCode]
    ? true
    : false
>
type _InvalidDetails = Assert<
  RemoteErrorDetailsMap['notification/invalid'] extends { readonly field: string; readonly reason: string }
    ? true
    : false
>
type _NotFoundDetails = Assert<
  RemoteErrorDetailsMap['notification/not-found'] extends { readonly notificationId: string } ? true : false
>

const NOTIFICATION_DETAILS: { readonly [K in NotificationErrorCode]: NotificationErrorDetailMap[K] } = {
  'notification/invalid': { field: 'limit', reason: 'bad' },
  'notification/not-found': { notificationId: 'NTF-404' },
}

function remoteOf(error: unknown): RemoteError {
  const result = notificationRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('notification error mapping', () => {
  it('keeps the two notification error codes and their details in the key set', () => {
    expect(NOTIFICATION_ERROR_CODES).toHaveLength(2)
    expect(Object.keys(NOTIFICATION_DETAILS).sort()).toEqual([...NOTIFICATION_ERROR_CODES].sort())
    expect(NOTIFICATION_ERROR_CODES).toEqual(['notification/invalid', 'notification/not-found'])
  })

  it('maps every notification/* code with its details and message', () => {
    for (const code of NOTIFICATION_ERROR_CODES) {
      const details = NOTIFICATION_DETAILS[code]
      const error = new NotificationError<NotificationErrorCode>(code, details, `domain ${code}`)
      expect(isNotificationError(error)).toBe(true)
      expect(notificationFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      expect(error.toJSON()).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('defaults the message to the code', () => {
    const error = new NotificationError('notification/invalid', { field: 'limit', reason: 'bad' })
    expect(error.message).toBe('notification/invalid')
    expect(error.name).toBe('NotificationError')
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(isNotificationError(plain)).toBe(false)
    expect(notificationFailureOf(plain)).toBeUndefined()
    expect(notificationRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(notificationFailureOf(value)).toBeUndefined()
    expect(notificationRemoteErrorOf(value)).toBe(value)
    expect(notificationFailureOf(null)).toBeUndefined()
    expect(notificationFailureOf(undefined)).toBeUndefined()
  })
})
