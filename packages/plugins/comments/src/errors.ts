/**
 * Wire failure mapping for the Comments Remote surface.
 *
 * The comments plugin's two error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `CommentErrorDetailMap`, so each code and its
 * details shape have one source of truth. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/plugin-comments/errors
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

/** All error codes the comments plugin returns. */
export const COMMENT_ERROR_CODES = [
  'comment/invalid',
  'comment/item-not-found',
] as const

/** One comments plugin error code. */
export type CommentErrorCode = (typeof COMMENT_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface CommentErrorDetailMap {
  /** Validation failure on one request field or pagination input. */
  'comment/invalid': { readonly field: string; readonly reason: string }
  /** Target Item is malformed or does not exist. */
  'comment/item-not-found': { readonly itemId: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface CommentErrorShape<C extends CommentErrorCode = CommentErrorCode> {
  /** Stable error code. */
  readonly code: C
  /** Human-readable diagnostic; never parsed. */
  readonly message: string
  /** Structured details for this code. */
  readonly details: CommentErrorDetailMap[C]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends CommentErrorDetailMap {}
}

/** Error thrown by comment domain operations; route by `code`, never parse `message`. */
export class CommentError<C extends CommentErrorCode = CommentErrorCode> extends Error {
  /** Comments plugin error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: CommentErrorDetailMap[C]

  /**
   * @param code - comment error code.
   * @param details - structured details for the code.
   * @param message - human-readable reason; defaults to the code.
   */
  constructor(code: C, details: CommentErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'CommentError'
    this.code = code
    this.details = details
  }

  /**
   * Serialize to the JSON-safe shape used by the remote layer.
   * @returns the error shape with code, message, and details.
   */
  toJSON(): CommentErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/**
 * Type guard for comments plugin errors.
 * @param value - candidate value.
 * @returns whether the value is a {@link CommentError}.
 */
export function isCommentError(value: unknown): value is CommentError {
  return value instanceof CommentError
}

/**
 * Project a thrown value onto the JSON-safe comment error shape.
 * @param error - thrown value.
 * @returns the comment failure, or `undefined` when the value is not a `CommentError`.
 */
export function commentFailureOf(error: unknown): CommentErrorShape | undefined {
  if (!isCommentError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert a comment error into a DSH `RemoteError`; any other thrown value is
 * returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for comment failures, otherwise the original value.
 */
export function commentRemoteErrorOf(error: unknown): unknown {
  const failure = commentFailureOf(error)
  if (failure === undefined) return error
  return new RemoteError(failure.code, failure.message, failure.details)
}
