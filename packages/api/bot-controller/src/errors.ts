/**
 * Wire failure mapping for the Bot Remote surface.
 *
 * The Bot domain's seven error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `BotErrorDetailMap`, and kernel Item error
 * codes are merged through `ItemErrorDetailMap`, so each code and its details
 * shape have one source of truth. Kernel `ItemError` failures use the same
 * remote mapping rule as the item controller. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/bot-controller/errors
 */
import { isBotError, type BotErrorDetailMap, type BotErrorShape } from '@matter/bot'
import { isItemError, type ItemErrorDetailMap } from '@matter/item'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends BotErrorDetailMap, ItemErrorDetailMap {}
}

/**
 * Project a thrown value onto the JSON-safe Bot error shape.
 * @param error - thrown value.
 * @returns the Bot failure, or `undefined` when the value is not a `BotError`.
 */
export function botFailureOf(error: unknown): BotErrorShape | undefined {
  if (!isBotError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert a Bot or Item error into a DSH `RemoteError`; any other thrown
 * value is returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for Bot and Item failures, otherwise the original value.
 */
export function botRemoteErrorOf(error: unknown): unknown {
  const failure = botFailureOf(error)
  if (failure !== undefined) return new RemoteError(failure.code, failure.message, failure.details)
  if (isItemError(error)) return new RemoteError(error.code, error.message, error.details)
  return error
}
