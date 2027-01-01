/**
 * Wire failure mapping for the Notifications Remote surface.
 *
 * The notifications plugin's two error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `NotificationErrorDetailMap`, so each code
 * and its details shape have one source of truth. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/plugin-notifications/errors
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

/** All error codes the notifications plugin returns. */
export const NOTIFICATION_ERROR_CODES = [
  'notification/invalid',
  'notification/not-found',
] as const

/** One notifications plugin error code. */
export type NotificationErrorCode = (typeof NOTIFICATION_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface NotificationErrorDetailMap {
  /** Validation failure on one request field, pagination input, or adapter channel. */
  'notification/invalid': { readonly field: string; readonly reason: string }
  /** Notification id is malformed or does not exist. */
  'notification/not-found': { readonly notificationId: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface NotificationErrorShape<C extends NotificationErrorCode = NotificationErrorCode> {
  /** Stable error code. */
  readonly code: C
  /** Human-readable diagnostic; never parsed. */
  readonly message: string
  /** Structured details for this code. */
  readonly details: NotificationErrorDetailMap[C]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends NotificationErrorDetailMap {}
}

/** Error thrown by notification domain operations; route by `code`, never parse `message`. */
export class NotificationError<C extends NotificationErrorCode = NotificationErrorCode> extends Error {
  /** Notifications plugin error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: NotificationErrorDetailMap[C]

  /**
   * @param code - notification error code.
   * @param details - structured details for the code.
   * @param message - human-readable reason; defaults to the code.
   */
  constructor(code: C, details: NotificationErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'NotificationError'
    this.code = code
    this.details = details
  }

  /**
   * Serialize to the JSON-safe shape used by the remote layer.
   * @returns the error shape with code, message, and details.
   */
  toJSON(): NotificationErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/**
 * Type guard for notifications plugin errors.
 * @param value - candidate value.
 * @returns whether the value is a {@link NotificationError}.
 */
export function isNotificationError(value: unknown): value is NotificationError {
  return value instanceof NotificationError
}

/**
 * Project a thrown value onto the JSON-safe notification error shape.
 * @param error - thrown value.
 * @returns the notification failure, or `undefined` when the value is not a `NotificationError`.
 */
export function notificationFailureOf(error: unknown): NotificationErrorShape | undefined {
  if (!isNotificationError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert a notification error into a DSH `RemoteError`; any other thrown value is
 * returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for notification failures, otherwise the original value.
 */
export function notificationRemoteErrorOf(error: unknown): unknown {
  const failure = notificationFailureOf(error)
  if (failure === undefined) return error
  return new RemoteError(failure.code, failure.message, failure.details)
}
