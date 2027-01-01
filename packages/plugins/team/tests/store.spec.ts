import { describe, expect, it } from 'vitest'
import { MemoryTeamStore } from '../src/store.ts'
import type { Team } from '../src/types.ts'

function teamOf(overrides: Partial<Team> = {}): Team {
  return {
    id: 'TEAM-1',
    name: 'Core',
    owner: 'user:owner',
    members: [],
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  }
}

describe('MemoryTeamStore', () => {
  it('inserts, reads, and lists teams by id and unique name', () => {
    const store = new MemoryTeamStore()
    const team = teamOf()
    store.insertTeam(team)
    expect(store.getTeam('TEAM-1')).toEqual(team)
    expect(store.getTeam('TEAM-404')).toBeUndefined()
    expect(store.getTeamByName('Core')).toEqual(team)
    expect(store.getTeamByName('Missing')).toBeUndefined()
    expect(store.listTeams()).toEqual([team])
  })

  it('rejects duplicate ids and duplicate names on insert', () => {
    const store = new MemoryTeamStore()
    store.insertTeam(teamOf())
    expect(() => store.insertTeam(teamOf({ name: 'Other' }))).toThrow('Team TEAM-1 already exists')
    expect(() => store.insertTeam(teamOf({ id: 'TEAM-2' }))).toThrow('Team name Core already exists')
  })

  it('rejects putTeam for unknown ids, backwards timestamps, and name conflicts', () => {
    const store = new MemoryTeamStore()
    store.insertTeam(teamOf())
    store.insertTeam(teamOf({ id: 'TEAM-2', name: 'Other', createdAt: 2_000, updatedAt: 2_000 }))
    expect(() => store.putTeam(teamOf({ id: 'TEAM-404' }))).toThrow('Team TEAM-404 not found')
    expect(() => store.putTeam(teamOf({ updatedAt: 999 }))).toThrow('Team TEAM-1 updatedAt moved backwards')
    expect(() => store.putTeam(teamOf({ id: 'TEAM-2', name: 'Core', updatedAt: 2_000 }))).toThrow(
      'Team name Core already exists',
    )
  })

  it('replaces a team, renames its name index, and keeps the old name resolvable as absent', () => {
    const store = new MemoryTeamStore()
    store.insertTeam(teamOf())
    const updated = teamOf({ members: ['user:A'], updatedAt: 2_000 })
    store.putTeam(updated)
    expect(store.getTeam('TEAM-1')).toEqual(updated)

    const renamed = teamOf({ name: 'Renamed', updatedAt: 3_000 })
    store.putTeam(renamed)
    expect(store.getTeamByName('Renamed')).toEqual(renamed)
    expect(store.getTeamByName('Core')).toBeUndefined()
    expect(store.listTeams()).toEqual([renamed])
  })
})
