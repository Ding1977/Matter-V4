import { describe, expect, it } from 'vitest'
import { RemoteError, type RemoteErrorCode, type RemoteErrorDetailsMap } from '@deepseek-ai/dsh-typert-protocol'
import {
  EXTERNAL_ERROR_CODES,
  ExternalError,
  type ExternalErrorCode,
  type ExternalErrorDetailMap,
} from '@matter/external'
import { ITEM_ERROR_CODES, ItemError, type ItemErrorCode, type ItemErrorDetailMap } from '@matter/item'
import { externalFailureOf, externalRemoteErrorOf } from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<ExternalErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  ExternalErrorDetailMap[ExternalErrorCode] extends RemoteErrorDetailsMap[ExternalErrorCode] ? true : false
>
type _UnauthorizedDetails = Assert<
  RemoteErrorDetailsMap['external/unauthorized'] extends { readonly reason: 'missing-token' | 'invalid-token' }
    ? true
    : false
>
type _TaskClosedDetails = Assert<
  RemoteErrorDetailsMap['external/task-closed'] extends { readonly taskId: string; readonly status: string }
    ? true
    : false
>
type _ItemDetailsMerged = Assert<
  ItemErrorDetailMap[ItemErrorCode] extends RemoteErrorDetailsMap[ItemErrorCode] ? true : false
>

const EXTERNAL_DETAILS: { readonly [K in ExternalErrorCode]: ExternalErrorDetailMap[K] } = {
  'external/invalid': { field: 'name', reason: 'too long' },
  'external/executor-not-found': { executorId: 'EXT-x' },
  'external/task-not-found': { taskId: 'TASK-x' },
  'external/task-active': { itemId: 'ITM-1', taskId: 'TASK-1' },
  'external/task-closed': { taskId: 'TASK-1', status: 'completed' },
  'external/transition-invalid': { taskId: 'TASK-1', from: 'in_progress', to: 'accepted' },
  'external/unauthorized': { reason: 'missing-token' },
  'external/token-mismatch': { taskId: 'TASK-2' },
  'external/internal': { reason: 'boom' },
}

function remoteOf(error: unknown): RemoteError {
  const result = externalRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('external error mapping', () => {
  it('keeps the nine external error codes and their details in the key set', () => {
    expect(EXTERNAL_ERROR_CODES).toHaveLength(9)
    expect(Object.keys(EXTERNAL_DETAILS).sort()).toEqual([...EXTERNAL_ERROR_CODES].sort())
    expect(EXTERNAL_ERROR_CODES).toEqual([
      'external/invalid',
      'external/executor-not-found',
      'external/task-not-found',
      'external/task-active',
      'external/task-closed',
      'external/transition-invalid',
      'external/unauthorized',
      'external/token-mismatch',
      'external/internal',
    ])
  })

  it('maps every external/* code with its details and message', () => {
    for (const code of EXTERNAL_ERROR_CODES) {
      const details = EXTERNAL_DETAILS[code]
      const error = new ExternalError<ExternalErrorCode>(code, details, `domain ${code}`)
      expect(externalFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('maps kernel ItemError failures with the item-controller rule', () => {
    expect(ITEM_ERROR_CODES).toHaveLength(18)
    const error = new ItemError('item/not-found', { itemId: 'ITM-9' }, 'missing item')
    expect(externalFailureOf(error)).toBeUndefined()
    const remote = remoteOf(error)
    expect(remote.code).toBe('item/not-found')
    expect(remote.message).toBe('missing item')
    expect(remote.details).toEqual({ itemId: 'ITM-9' })
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(externalFailureOf(plain)).toBeUndefined()
    expect(externalRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(externalFailureOf(value)).toBeUndefined()
    expect(externalRemoteErrorOf(value)).toBe(value)
    expect(externalFailureOf(null)).toBeUndefined()
  })
})
