/**
 * Team domain types and wire request DTOs.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only. Request DTOs never carry the caller actor; the
 * caller is derived from the invocation principal by the Remote layer.
 *
 * @module @matter/plugin-team/types
 */

/** Team limits shared by validation and the wire contract. */
export const TEAM_LIMITS = {
  /** Maximum team name length in characters after trimming. */
  nameMaxLength: 64,
  /** Maximum team description length in characters. */
  descriptionMaxLength: 500,
  /** Maximum member actor length in characters. */
  memberMaxLength: 100,
} as const

/** Owner actor written by the service on every Team. */
export const TEAM_OWNER = 'user:owner' as const

/** Valid team id format. */
export const TEAM_ID_PATTERN = /^TEAM-[1-9]\d*$/

/** Valid member actor format: `user:<id>` or `bot:<id>`. */
export const TEAM_MEMBER_ACTOR_PATTERN = /^(?:user|bot):[A-Za-z0-9._-]+$/

/** Team record managed by the team plugin. */
export interface Team {
  /** Identifier assigned by the service, `TEAM-<n>`. */
  readonly id: string
  /** Display name, 1–64 characters after trimming and globally unique. */
  readonly name: string
  /** Optional description, at most 500 characters. */
  readonly description?: string
  /** Owner actor; fixed to `user:owner` by the service. */
  readonly owner: typeof TEAM_OWNER
  /** Member actor list, de-duplicated in insertion order. */
  readonly members: readonly string[]
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last write time, epoch milliseconds. */
  readonly updatedAt: number
}

/** Request body for `matterTeams/createTeam`; the owner is written server-side. */
export interface CreateTeamRequest {
  /** Display name, 1–64 characters after trimming. */
  readonly name: string
  /** Optional description, at most 500 characters. */
  readonly description?: string
}

/** Request body for `matterTeams/addMember`. */
export interface AddMemberRequest {
  /** Member actor to add, matching `^(?:user|bot):[A-Za-z0-9._-]+$`. */
  readonly actor: string
}

/** Request body for `matterTeams/removeMember`. */
export interface RemoveMemberRequest {
  /** Member actor to remove, matching `^(?:user|bot):[A-Za-z0-9._-]+$`. */
  readonly actor: string
}
