/**
 * Bot domain error codes, structured details, and worker failure codes.
 *
 * Callers route on `code` and read `details`; `message` is for humans only.
 */

/** All error codes the Bot domain returns. */
export const BOT_ERROR_CODES = [
  'bot/not-found',
  'bot/invalid',
  'bot/conflict',
  'bot/not-assigned',
  'bot/run-not-found',
  'bot/run-active',
  'bot/home-failed',
] as const

/** One Bot domain error code. */
export type BotErrorCode = (typeof BOT_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface BotErrorDetailMap {
  'bot/not-found': { readonly botId: string }
  'bot/invalid': { readonly field?: string; readonly reason?: string }
  'bot/conflict': { readonly folder: string }
  'bot/not-assigned': { readonly itemId: string }
  'bot/run-not-found': { readonly runId: string }
  'bot/run-active': { readonly itemId: string; readonly runId: string }
  'bot/home-failed': { readonly folder: string; readonly reason: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface BotErrorShape<C extends BotErrorCode = BotErrorCode> {
  readonly code: C
  readonly message: string
  readonly details: BotErrorDetailMap[C]
}

/** Error thrown by Bot domain operations; route by `code`, never parse `message`. */
export class BotError<C extends BotErrorCode = BotErrorCode> extends Error {
  /** Bot domain error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: BotErrorDetailMap[C]

  constructor(code: C, details: BotErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'BotError'
    this.code = code
    this.details = details
  }

  /** Serialize to the JSON-safe shape used by the remote layer. */
  toJSON(): BotErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/** Type guard for Bot domain errors. */
export function isBotError(value: unknown): value is BotError {
  return value instanceof BotError
}

/** Failure codes a worker may report for one attempt. */
export const WORKER_ERROR_CODES = [
  'worker/failed',
  'worker/timeout',
  'worker/unavailable',
  'worker/invalid-result',
] as const

/** One worker failure code. */
export type WorkerErrorCode = (typeof WORKER_ERROR_CODES)[number]
