/**
 * Team domain service: validation, id allocation, membership changes, and
 * listing. The service is independent of Item and of the access plugin.
 *
 * @module @matter/plugin-team/service
 */
import { TeamError } from './errors.ts'
import type { TeamStore } from './store.ts'
import {
  TEAM_ID_PATTERN,
  TEAM_LIMITS,
  TEAM_MEMBER_ACTOR_PATTERN,
  TEAM_OWNER,
  type AddMemberRequest,
  type CreateTeamRequest,
  type RemoveMemberRequest,
  type Team,
} from './types.ts'

/** Dependencies for {@link TeamService}. */
export interface TeamServiceOptions {
  /** Store persisting team records. */
  readonly store: TeamStore
  /** Clock used for `createdAt` and `updatedAt`; defaults to `Date.now`. */
  readonly now?: () => number
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

/** Compare teams by `createdAt` then `id` ascending. */
function compareTeams(left: Team, right: Team): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Creates, reads, and updates Team records; `owner` is fixed to `user:owner`. */
export class TeamService {
  private readonly store: TeamStore
  private readonly now: () => number

  /**
   * @param options - store and optional clock.
   */
  constructor(options: TeamServiceOptions) {
    this.store = options.store
    this.now = options.now ?? Date.now
  }

  /**
   * Validate and create a team; assigns `TEAM-<n>` and writes `owner`.
   * @param request - team name and optional description.
   * @returns the created team with an empty member list.
   */
  createTeam(request: CreateTeamRequest): Team {
    const name = validateName(request.name)
    const description = validateDescription(request.description)
    if (this.store.getTeamByName(name) !== undefined) {
      throw new TeamError('team/conflict', { name })
    }
    const at = this.now()
    const team: Team = {
      id: this.nextTeamId(),
      name,
      ...(description === undefined ? {} : { description }),
      owner: TEAM_OWNER,
      members: [],
      createdAt: at,
      updatedAt: at,
    }
    this.store.insertTeam(team)
    return team
  }

  /**
   * Read one team; malformed ids and missing records return `null`.
   * @param teamId - team id.
   * @returns the team, or `null` when absent.
   */
  getTeam(teamId: string): Team | null {
    if (!TEAM_ID_PATTERN.test(teamId)) return null
    return this.store.getTeam(teamId) ?? null
  }

  /**
   * List teams sorted by `createdAt` then `id` ascending.
   * @returns all teams.
   */
  listTeams(): readonly Team[] {
    return [...this.store.listTeams()].sort(compareTeams)
  }

  /**
   * Add one member actor; adding an existing member is an idempotent no-op
   * that preserves `updatedAt`.
   * @param teamId - target team id.
   * @param request - member actor to add.
   * @returns the current or updated team.
   */
  addMember(teamId: string, request: AddMemberRequest): Team {
    const actor = validateActor(request.actor)
    const team = this.requireTeam(teamId)
    if (team.members.includes(actor)) return team
    const updated: Team = {
      ...team,
      members: [...team.members, actor],
      updatedAt: this.now(),
    }
    this.store.putTeam(updated)
    return updated
  }

  /**
   * Remove one member actor; removing an absent member is an idempotent no-op
   * that preserves `updatedAt`.
   * @param teamId - target team id.
   * @param request - member actor to remove.
   * @returns the current or updated team.
   */
  removeMember(teamId: string, request: RemoveMemberRequest): Team {
    const actor = validateActor(request.actor)
    const team = this.requireTeam(teamId)
    if (!team.members.includes(actor)) return team
    const updated: Team = {
      ...team,
      members: team.members.filter(member => member !== actor),
      updatedAt: this.now(),
    }
    this.store.putTeam(updated)
    return updated
  }

  private requireTeam(teamId: string): Team {
    const team = this.store.getTeam(teamId)
    if (team === undefined) throw new TeamError('team/not-found', { teamId })
    return team
  }

  private nextTeamId(): string {
    let max = 0
    for (const team of this.store.listTeams()) {
      const match = /^TEAM-(\d+)$/.exec(team.id)
      if (match === null) continue
      const value = Number(match[1])
      if (value > max) max = value
    }
    return `TEAM-${String(max + 1)}`
  }
}

function validateName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TeamError('team/invalid', { field: 'name', reason: 'name must be a string' })
  }
  if (CONTROL_CHARACTERS.test(value)) {
    throw new TeamError('team/invalid', {
      field: 'name',
      reason: 'name must not contain control characters',
    })
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new TeamError('team/invalid', { field: 'name', reason: 'name must be a non-empty string' })
  }
  if (trimmed.length > TEAM_LIMITS.nameMaxLength) {
    throw new TeamError('team/invalid', {
      field: 'name',
      reason: `name must be at most ${String(TEAM_LIMITS.nameMaxLength)} characters`,
    })
  }
  return trimmed
}

function validateDescription(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new TeamError('team/invalid', {
      field: 'description',
      reason: 'description must be a string',
    })
  }
  if (value.length > TEAM_LIMITS.descriptionMaxLength) {
    throw new TeamError('team/invalid', {
      field: 'description',
      reason: `description must be at most ${String(TEAM_LIMITS.descriptionMaxLength)} characters`,
    })
  }
  return value
}

function validateActor(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TeamError('team/invalid', { field: 'actor', reason: 'actor must be a string' })
  }
  if (value.length > TEAM_LIMITS.memberMaxLength) {
    throw new TeamError('team/invalid', {
      field: 'actor',
      reason: `actor must be at most ${String(TEAM_LIMITS.memberMaxLength)} characters`,
    })
  }
  if (!TEAM_MEMBER_ACTOR_PATTERN.test(value)) {
    throw new TeamError('team/invalid', {
      field: 'actor',
      reason: 'actor must match ^(?:user|bot):[A-Za-z0-9._-]+$',
    })
  }
  return value
}
