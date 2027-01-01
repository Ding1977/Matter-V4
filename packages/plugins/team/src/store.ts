/**
 * Storage port and in-memory provider for Team records.
 *
 * The port keeps ids and names unique; `MemoryTeamStore` is the process-local
 * provider used by the host plugin. Team records are current state, not
 * timeline facts, so the store has no event stream.
 *
 * @module @matter/plugin-team/store
 */
import type { Team } from './types.ts'

/** Storage port for Team records. */
export interface TeamStore {
  /**
   * Insert a new team; reject duplicate ids and duplicate names.
   * @param team - team record to store.
   */
  insertTeam(team: Team): void
  /**
   * Replace an existing team; reject unknown ids, duplicate names, and
   * `updatedAt` moving backwards.
   * @param team - updated team record.
   */
  putTeam(team: Team): void
  /**
   * Read one team by id.
   * @param teamId - team id.
   * @returns the team, or `undefined` when absent.
   */
  getTeam(teamId: string): Team | undefined
  /**
   * Read one team by unique name.
   * @param name - trimmed team name.
   * @returns the team, or `undefined` when absent.
   */
  getTeamByName(name: string): Team | undefined
  /**
   * List stored teams in insertion order.
   * @returns all stored teams.
   */
  listTeams(): readonly Team[]
}

/** In-memory team store with id and name indices. */
export class MemoryTeamStore implements TeamStore {
  private readonly teams = new Map<string, Team>()
  private readonly names = new Map<string, string>()

  /** Insert a team record, rejecting duplicate ids and names. */
  insertTeam(team: Team): void {
    if (this.teams.has(team.id)) throw new Error(`Team ${team.id} already exists`)
    if (this.names.has(team.name)) throw new Error(`Team name ${team.name} already exists`)
    this.teams.set(team.id, team)
    this.names.set(team.name, team.id)
  }

  /** Replace an existing team record and keep the name index consistent. */
  putTeam(team: Team): void {
    const existing = this.teams.get(team.id)
    if (existing === undefined) throw new Error(`Team ${team.id} not found`)
    if (team.updatedAt < existing.updatedAt) {
      throw new Error(`Team ${team.id} updatedAt moved backwards`)
    }
    const owner = this.names.get(team.name)
    if (owner !== undefined && owner !== team.id) {
      throw new Error(`Team name ${team.name} already exists`)
    }
    if (existing.name !== team.name) this.names.delete(existing.name)
    this.teams.set(team.id, team)
    this.names.set(team.name, team.id)
  }

  /** Read one team by id. */
  getTeam(teamId: string): Team | undefined {
    return this.teams.get(teamId)
  }

  /** Read one team by unique name. */
  getTeamByName(name: string): Team | undefined {
    const id = this.names.get(name)
    if (id === undefined) return undefined
    return this.teams.get(id)
  }

  /** List stored teams in insertion order. */
  listTeams(): readonly Team[] {
    return [...this.teams.values()]
  }
}
