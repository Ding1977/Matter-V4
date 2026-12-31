/**
 * Wire failure mapping for the Item Remote surface.
 *
 * The kernel's 18 error codes are merged into DSH's `RemoteErrorDetailsMap`
 * through `ItemErrorDetailMap`, so each kernel code and its details shape have
 * one source of truth. Non-kernel failures pass through unchanged for the
 * Gateway to classify.
 *
 * @module @matter/item-controller/errors
 */
import { isItemError, type ItemErrorDetailMap, type ItemErrorShape } from '@matter/item'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends ItemErrorDetailMap {}
}

/**
 * Project a thrown value onto the JSON-safe kernel error shape.
 * @param error - thrown value.
 * @returns the kernel failure, or `undefined` when the value is not an `ItemError`.
 */
export function itemFailureOf(error: unknown): ItemErrorShape | undefined {
  if (!isItemError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert a kernel `ItemError` into a DSH `RemoteError`; any other thrown
 * value is returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for kernel failures, otherwise the original value.
 */
export function itemRemoteErrorOf(error: unknown): unknown {
  const failure = itemFailureOf(error)
  if (failure === undefined) return error
  return new RemoteError(failure.code, failure.message, failure.details)
}
