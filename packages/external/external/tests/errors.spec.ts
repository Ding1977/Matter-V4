import { describe, expect, it } from 'vitest'
import {
  EXTERNAL_ERROR_CODES,
  ExternalError,
  externalErrorHttpStatus,
  isExternalError,
  type ExternalErrorCode,
  type ExternalErrorDetailMap,
} from '../src/errors.ts'

const DETAILS: ExternalErrorDetailMap = {
  'external/invalid': { field: 'x', reason: 'y' },
  'external/executor-not-found': { executorId: 'EXT-1' },
  'external/task-not-found': { taskId: 'TASK-1' },
  'external/task-active': { itemId: 'ITM-1', taskId: 'TASK-1' },
  'external/task-closed': { taskId: 'TASK-1', status: 'completed' },
  'external/transition-invalid': { taskId: 'TASK-1', from: 'accepted', to: 'accepted' },
  'external/unauthorized': { reason: 'missing-token' },
  'external/token-mismatch': { taskId: 'TASK-2' },
  'external/internal': { reason: 'boom' },
}

describe('ExternalError', () => {
  it('exposes nine codes and serializes the JSON-safe shape', () => {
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
    const error = new ExternalError('external/task-active', { itemId: 'ITM-1', taskId: 'TASK-1' })
    expect(error.name).toBe('ExternalError')
    expect(error.message).toBe('external/task-active')
    expect(error.toJSON()).toEqual({
      code: 'external/task-active',
      message: 'external/task-active',
      details: { itemId: 'ITM-1', taskId: 'TASK-1' },
    })
    expect(isExternalError(error)).toBe(true)
    expect(isExternalError(new Error('x'))).toBe(false)
    const custom = new ExternalError('external/invalid', { field: 'x' }, 'custom message')
    expect(custom.message).toBe('custom message')
  })

  it('maps every code to an HTTP status', () => {
    const expected: Record<ExternalErrorCode, number> = {
      'external/invalid': 400,
      'external/executor-not-found': 404,
      'external/task-not-found': 404,
      'external/task-active': 409,
      'external/task-closed': 409,
      'external/transition-invalid': 409,
      'external/unauthorized': 401,
      'external/token-mismatch': 403,
      'external/internal': 500,
    }
    for (const code of EXTERNAL_ERROR_CODES) {
      const error = new ExternalError(code as ExternalErrorCode, DETAILS[code] as never)
      expect(error.httpStatus).toBe(expected[code])
      expect(externalErrorHttpStatus(code)).toBe(expected[code])
    }
  })
})