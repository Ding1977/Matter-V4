/**
 * External executor domain error codes, structured details, and HTTP mapping.
 *
 * Callers route on `code` and read `details`; `message` is for humans only.
 */
import type { ExternalTaskStatus } from './types.ts'

/** All error codes the external executor domain returns. */
export const EXTERNAL_ERROR_CODES = [
  'external/invalid',
  'external/executor-not-found',
  'external/task-not-found',
  'external/task-active',
  'external/task-closed',
  'external/transition-invalid',
  'external/unauthorized',
  'external/token-mismatch',
  'external/internal',
] as const

/** One external executor domain error code. */
export type ExternalErrorCode = (typeof EXTERNAL_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface ExternalErrorDetailMap {
  'external/invalid': { readonly field?: string; readonly reason?: string }
  'external/executor-not-found': { readonly executorId: string }
  'external/task-not-found': { readonly taskId: string }
  'external/task-active': { readonly itemId: string; readonly taskId: string }
  'external/task-closed': { readonly taskId: string; readonly status: ExternalTaskStatus }
  'external/transition-invalid': {
    readonly taskId: string
    readonly from: ExternalTaskStatus
    readonly to: ExternalTaskStatus
  }
  'external/unauthorized': { readonly reason: 'missing-token' | 'invalid-token' }
  'external/token-mismatch': { readonly taskId: string }
  'external/internal': { readonly reason?: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface ExternalErrorShape<C extends ExternalErrorCode = ExternalErrorCode> {
  readonly code: C
  readonly message: string
  readonly details: ExternalErrorDetailMap[C]
}

const HTTP_STATUS_BY_CODE: Readonly<Record<ExternalErrorCode, number>> = {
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

/**
 * Default HTTP status for an error code. Callback routes return 413 instead of
 * 400 for `external/invalid` with `field: 'body'` when the body exceeds its size limit.
 */
export function externalErrorHttpStatus(code: ExternalErrorCode): number {
  return HTTP_STATUS_BY_CODE[code]
}

/** Error thrown by external executor domain operations; route by `code`, never parse `message`. */
export class ExternalError<C extends ExternalErrorCode = ExternalErrorCode> extends Error {
  /** External executor domain error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: ExternalErrorDetailMap[C]

  constructor(code: C, details: ExternalErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'ExternalError'
    this.code = code
    this.details = details
  }

  /** Default HTTP status for this error code. */
  get httpStatus(): number {
    return externalErrorHttpStatus(this.code)
  }

  /** Serialize to the JSON-safe shape used by the remote layer. */
  toJSON(): ExternalErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/** Type guard for external executor domain errors. */
export function isExternalError(value: unknown): value is ExternalError {
  return value instanceof ExternalError
}
