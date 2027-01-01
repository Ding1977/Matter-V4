/**
 * Wire failure mapping for the external executor Remote surface.
 *
 * The domain's nine error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `ExternalErrorDetailMap`, and kernel Item
 * error codes are merged through `ItemErrorDetailMap`, so each code and its
 * details shape have one source of truth. Kernel `ItemError` failures use the
 * same remote mapping rule as the item controller. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/external-controller/errors
 */
import { isExternalError, type ExternalErrorDetailMap, type ExternalErrorShape } from '@matter/external'
import { isItemError, type ItemErrorDetailMap } from '@matter/item'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends ExternalErrorDetailMap, ItemErrorDetailMap {}
}

/**
 * Project a thrown value onto the JSON-safe external error shape.
 * @param error - thrown value.
 * @returns the external failure, or `undefined` when the value is not an `ExternalError`.
 */
export function externalFailureOf(error: unknown): ExternalErrorShape | undefined {
  if (!isExternalError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert an External or Item error into a DSH `RemoteError`; any other thrown
 * value is returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for External and Item failures, otherwise the original value.
 */
export function externalRemoteErrorOf(error: unknown): unknown {
  const failure = externalFailureOf(error)
  if (failure !== undefined) return new RemoteError(failure.code, failure.message, failure.details)
  if (isItemError(error)) return new RemoteError(error.code, error.message, error.details)
  return error
}
