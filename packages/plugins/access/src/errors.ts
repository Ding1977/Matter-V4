/**
 * Wire failure mapping for the Access Remote surface.
 *
 * The access plugin's two error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `AccessErrorDetailMap`, so each code and its
 * details shape have one source of truth. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/plugin-access/errors
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

/** All error codes the access plugin returns. */
export const ACCESS_ERROR_CODES = [
  'access/invalid',
  'access/not-found',
] as const

/** One access plugin error code. */
export type AccessErrorCode = (typeof ACCESS_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface AccessErrorDetailMap {
  /** Validation failure on one request field or action list. */
  'access/invalid': { readonly field: string; readonly reason: string }
  /** Member lookup missed. */
  'access/not-found': { readonly memberId: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface AccessErrorShape<C extends AccessErrorCode = AccessErrorCode> {
  /** Stable error code. */
  readonly code: C
  /** Human-readable diagnostic; never parsed. */
  readonly message: string
  /** Structured details for this code. */
  readonly details: AccessErrorDetailMap[C]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends AccessErrorDetailMap {}
}

/** Error thrown by access domain operations; route by `code`, never parse `message`. */
export class AccessError<C extends AccessErrorCode = AccessErrorCode> extends Error {
  /** Access plugin error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: AccessErrorDetailMap[C]

  /**
   * @param code - access error code.
   * @param details - structured details for the code.
   * @param message - human-readable reason; defaults to the code.
   */
  constructor(code: C, details: AccessErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'AccessError'
    this.code = code
    this.details = details
  }

  /**
   * Serialize to the JSON-safe shape used by the remote layer.
   * @returns the error shape with code, message, and details.
   */
  toJSON(): AccessErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/**
 * Type guard for access plugin errors.
 * @param value - candidate value.
 * @returns whether the value is an {@link AccessError}.
 */
export function isAccessError(value: unknown): value is AccessError {
  return value instanceof AccessError
}

/**
 * Project a thrown value onto the JSON-safe access error shape.
 * @param error - thrown value.
 * @returns the access failure, or `undefined` when the value is not an `AccessError`.
 */
export function accessFailureOf(error: unknown): AccessErrorShape | undefined {
  if (!isAccessError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert an access error into a DSH `RemoteError`; any other thrown value is
 * returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for access failures, otherwise the original value.
 */
export function accessRemoteErrorOf(error: unknown): unknown {
  const failure = accessFailureOf(error)
  if (failure === undefined) return error
  return new RemoteError(failure.code, failure.message, failure.details)
}
