/**
 * Wire failure mapping for the Integrations Remote surface.
 *
 * The integration plugin's five error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `IntegrationErrorDetailMap`, so each code
 * and its details shape have one source of truth. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/plugin-integration/errors
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

/** All error codes the integration plugin returns. */
export const INTEGRATION_ERROR_CODES = [
  'integration/invalid',
  'integration/item-not-found',
  'integration/link-not-found',
  'integration/provider-not-found',
  'integration/provider-failed',
] as const

/** One integration plugin error code. */
export type IntegrationErrorCode = (typeof INTEGRATION_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface IntegrationErrorDetailMap {
  /** Validation failure on one request field, pagination input, provider registration, or duplicate link. */
  'integration/invalid': { readonly field: string; readonly reason: string }
  /** Target Item does not exist. */
  'integration/item-not-found': { readonly itemId: string }
  /** Link id is malformed or does not exist. */
  'integration/link-not-found': { readonly linkId: string }
  /** Provider id is not registered with the integration service. */
  'integration/provider-not-found': { readonly provider: string }
  /** Provider sync failed with a structured reason. */
  'integration/provider-failed': { readonly linkId: string; readonly provider: string; readonly reason: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface IntegrationErrorShape<C extends IntegrationErrorCode = IntegrationErrorCode> {
  /** Stable error code. */
  readonly code: C
  /** Human-readable diagnostic; never parsed. */
  readonly message: string
  /** Structured details for this code. */
  readonly details: IntegrationErrorDetailMap[C]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends IntegrationErrorDetailMap {}
}

/** Error thrown by integration domain operations; route by `code`, never parse `message`. */
export class IntegrationError<C extends IntegrationErrorCode = IntegrationErrorCode> extends Error {
  /** Integration plugin error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: IntegrationErrorDetailMap[C]

  /**
   * @param code - integration error code.
   * @param details - structured details for the code.
   * @param message - human-readable reason; defaults to the code.
   */
  constructor(code: C, details: IntegrationErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'IntegrationError'
    this.code = code
    this.details = details
  }

  /**
   * Serialize to the JSON-safe shape used by the remote layer.
   * @returns the error shape with code, message, and details.
   */
  toJSON(): IntegrationErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/**
 * Type guard for integration plugin errors.
 * @param value - candidate value.
 * @returns whether the value is an {@link IntegrationError}.
 */
export function isIntegrationError(value: unknown): value is IntegrationError {
  return value instanceof IntegrationError
}

/**
 * Project a thrown value onto the JSON-safe integration error shape.
 * @param error - thrown value.
 * @returns the integration failure, or `undefined` when the value is not an `IntegrationError`.
 */
export function integrationFailureOf(error: unknown): IntegrationErrorShape | undefined {
  if (!isIntegrationError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert an integration error into a DSH `RemoteError`; any other thrown value
 * is returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for integration failures, otherwise the original value.
 */
export function integrationRemoteErrorOf(error: unknown): unknown {
  const failure = integrationFailureOf(error)
  if (failure === undefined) return error
  return new RemoteError(failure.code, failure.message, failure.details)
}
