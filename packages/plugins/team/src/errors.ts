/**
 * Wire failure mapping for the Team Remote surface.
 *
 * The team plugin's three error codes are merged into DSH's
 * `RemoteErrorDetailsMap` through `TeamErrorDetailMap`, so each code and its
 * details shape have one source of truth. Other failures pass through
 * unchanged for the Gateway to classify.
 *
 * @module @matter/plugin-team/errors
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

/** All error codes the team plugin returns. */
export const TEAM_ERROR_CODES = [
  'team/invalid',
  'team/not-found',
  'team/conflict',
] as const

/** One team plugin error code. */
export type TeamErrorCode = (typeof TEAM_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface TeamErrorDetailMap {
  /** Validation failure on one request field. */
  'team/invalid': { readonly field: string; readonly reason: string }
  /** Team lookup missed. */
  'team/not-found': { readonly teamId: string }
  /** Team name already exists. */
  'team/conflict': { readonly name: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface TeamErrorShape<C extends TeamErrorCode = TeamErrorCode> {
  /** Stable error code. */
  readonly code: C
  /** Human-readable diagnostic; never parsed. */
  readonly message: string
  /** Structured details for this code. */
  readonly details: TeamErrorDetailMap[C]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends TeamErrorDetailMap {}
}

/** Error thrown by team domain operations; route by `code`, never parse `message`. */
export class TeamError<C extends TeamErrorCode = TeamErrorCode> extends Error {
  /** Team plugin error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: TeamErrorDetailMap[C]

  /**
   * @param code - team error code.
   * @param details - structured details for the code.
   * @param message - human-readable reason; defaults to the code.
   */
  constructor(code: C, details: TeamErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'TeamError'
    this.code = code
    this.details = details
  }

  /**
   * Serialize to the JSON-safe shape used by the remote layer.
   * @returns the error shape with code, message, and details.
   */
  toJSON(): TeamErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/**
 * Type guard for team plugin errors.
 * @param value - candidate value.
 * @returns whether the value is a {@link TeamError}.
 */
export function isTeamError(value: unknown): value is TeamError {
  return value instanceof TeamError
}

/**
 * Project a thrown value onto the JSON-safe team error shape.
 * @param error - thrown value.
 * @returns the team failure, or `undefined` when the value is not a `TeamError`.
 */
export function teamFailureOf(error: unknown): TeamErrorShape | undefined {
  if (!isTeamError(error)) return undefined
  return { code: error.code, message: error.message, details: error.details }
}

/**
 * Convert a team error into a DSH `RemoteError`; any other thrown value is
 * returned unchanged so the Gateway classifies it.
 * @param error - thrown value.
 * @returns a `RemoteError` for team failures, otherwise the original value.
 */
export function teamRemoteErrorOf(error: unknown): unknown {
  const failure = teamFailureOf(error)
  if (failure === undefined) return error
  return new RemoteError(failure.code, failure.message, failure.details)
}
