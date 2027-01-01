import { describe, expect, it } from 'vitest'
import { TeamError } from '../src/errors.ts'
import { TeamService } from '../src/service.ts'
import { MemoryTeamStore } from '../src/store.ts'
import type { AddMemberRequest, CreateTeamRequest, Team } from '../src/types.ts'
import { createClock, createTeamService } from './helpers.ts'

function failureOf(run: () => unknown): TeamError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(TeamError)
    return error as TeamError
  }
  throw new Error('expected a TeamError')
}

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

describe('TeamService', () => {
  it('creates teams with trimmed names, TRIM limits, fixed owner, and TEAM-n ids', () => {
    const clock = createClock()
    const { service } = createTeamService(clock.read)

    expect(() => service.createTeam({ name: 42 } as never)).toThrow('team/invalid')
    const nonString = failureOf(() => service.createTeam({ name: 42 } as never))
    expect(nonString.code).toBe('team/invalid')
    expect(nonString.details).toEqual({ field: 'name', reason: 'name must be a string' })

    const controlled = failureOf(() => service.createTeam({ name: 'bad\nname' }))
    expect(controlled.code).toBe('team/invalid')
    expect(controlled.details).toEqual({ field: 'name', reason: 'name must not contain control characters' })

    const empty = failureOf(() => service.createTeam({ name: '   ' }))
    expect(empty.code).toBe('team/invalid')
    expect(empty.details).toEqual({ field: 'name', reason: 'name must be a non-empty string' })

    const tooLong = failureOf(() => service.createTeam({ name: 'x'.repeat(65) }))
    expect(tooLong.code).toBe('team/invalid')
    expect(tooLong.details).toEqual({ field: 'name', reason: 'name must be at most 64 characters' })

    const badDescriptionType = failureOf(() => service.createTeam({ name: 'Core', description: 7 } as never))
    expect(badDescriptionType.code).toBe('team/invalid')
    expect(badDescriptionType.details).toEqual({ field: 'description', reason: 'description must be a string' })

    const longDescription = failureOf(() => service.createTeam({ name: 'Core', description: 'd'.repeat(501) }))
    expect(longDescription.code).toBe('team/invalid')
    expect(longDescription.details).toEqual({ field: 'description', reason: 'description must be at most 500 characters' })

    const first = service.createTeam({ name: '  Core  ', description: 'Main team' })
    expect(first).toEqual({
      id: 'TEAM-1',
      name: 'Core',
      description: 'Main team',
      owner: 'user:owner',
      members: [],
      createdAt: 1_000,
      updatedAt: 1_000,
    })
    const second = service.createTeam({ name: 'Ops' })
    expect(second.id).toBe('TEAM-2')
    expect(second).not.toHaveProperty('description')
    expect(second.createdAt).toBe(1_000)
  })

  it('rejects duplicate names with team/conflict and handles explicit timestamps', () => {
    const { service } = createTeamService(() => 5_000)
    service.createTeam({ name: 'Core' })
    const conflict = failureOf(() => service.createTeam({ name: '  Core ' }))
    expect(conflict.code).toBe('team/conflict')
    expect(conflict.details).toEqual({ name: 'Core' })
  })

  it('reads teams by id and sorts lists by createdAt then id', () => {
    const store = new MemoryTeamStore()
    const service = new TeamService({ store })
    expect(service.getTeam('bad-id')).toBeNull()
    expect(service.getTeam('TEAM-1')).toBeNull()

    store.insertTeam(teamOf({ id: 'TEAM-2', name: 'Second', createdAt: 2_000, updatedAt: 2_000 }))
    store.insertTeam(teamOf({ id: 'TEAM-1', name: 'First', createdAt: 1_000, updatedAt: 1_000 }))
    store.insertTeam(teamOf({ id: 'TEAM-10', name: 'Tie B', createdAt: 1_000, updatedAt: 1_000 }))
    store.insertTeam(teamOf({ id: 'TEAM-3', name: 'Tie A', createdAt: 1_000, updatedAt: 1_000 }))

    expect(service.getTeam('TEAM-2')?.name).toBe('Second')
    expect(service.listTeams().map(team => team.id)).toEqual(['TEAM-1', 'TEAM-10', 'TEAM-3', 'TEAM-2'])
  })

  it('allocates ids past non-team ids and the highest existing numeric id', () => {
    const store = new MemoryTeamStore()
    store.insertTeam(teamOf({ id: 'CUSTOM', name: 'Custom' }))
    store.insertTeam(teamOf({ id: 'TEAM-2', name: 'Two' }))
    store.insertTeam(teamOf({ id: 'TEAM-5', name: 'Five' }))
    store.insertTeam(teamOf({ id: 'TEAM-1', name: 'One' }))
    const service = new TeamService({ store })
    expect(service.createTeam({ name: 'Next' }).id).toBe('TEAM-6')
  })

  it('adds and removes members idempotently without touching updatedAt on no-ops', () => {
    const clock = createClock()
    const { service } = createTeamService(clock.read)
    const team = service.createTeam({ name: 'Core' })

    const added = service.addMember(team.id, { actor: 'user:alice' })
    expect(added.members).toEqual(['user:alice'])
    expect(added.updatedAt).toBe(1_000)

    clock.value = 2_000
    const addedBot = service.addMember(team.id, { actor: 'bot:BOT-1' })
    expect(addedBot.members).toEqual(['user:alice', 'bot:BOT-1'])
    expect(addedBot.updatedAt).toBe(2_000)

    const duplicate = service.addMember(team.id, { actor: 'user:alice' })
    expect(duplicate).toBe(addedBot)
    expect(duplicate.updatedAt).toBe(2_000)

    clock.value = 3_000
    const removed = service.removeMember(team.id, { actor: 'user:alice' })
    expect(removed.members).toEqual(['bot:BOT-1'])
    expect(removed.updatedAt).toBe(3_000)

    const missing = service.removeMember(team.id, { actor: 'user:alice' })
    expect(missing).toBe(removed)
    expect(missing.updatedAt).toBe(3_000)
  })

  it('rejects invalid member actors and unknown teams', () => {
    const { service } = createTeamService()
    const team = service.createTeam({ name: 'Core' })

    const cases: readonly [unknown, { field: string; reason: string }][] = [
      [7, { field: 'actor', reason: 'actor must be a string' }],
      ['u'.repeat(101), { field: 'actor', reason: 'actor must be at most 100 characters' }],
      ['user:', { field: 'actor', reason: 'actor must match ^(?:user|bot):[A-Za-z0-9._-]+$' }],
      ['system:owner', { field: 'actor', reason: 'actor must match ^(?:user|bot):[A-Za-z0-9._-]+$' }],
    ]
    for (const [actor, details] of cases) {
      for (const run of [
        () => service.addMember(team.id, { actor } as AddMemberRequest),
        () => service.removeMember(team.id, { actor } as AddMemberRequest),
      ]) {
        const error = failureOf(run)
        expect(error.code).toBe('team/invalid')
        expect(error.details).toEqual(details)
      }
    }

    const unknownAdd = failureOf(() => service.addMember('TEAM-404', { actor: 'user:alice' }))
    expect(unknownAdd.code).toBe('team/not-found')
    expect(unknownAdd.details).toEqual({ teamId: 'TEAM-404' })
    const unknownRemove = failureOf(() => service.removeMember('bad-id', { actor: 'user:alice' }))
    expect(unknownRemove.code).toBe('team/not-found')
    expect(unknownRemove.details).toEqual({ teamId: 'bad-id' })
  })

  it('accepts both user and bot actor formats', () => {
    const { service } = createTeamService()
    const team = service.createTeam({ name: 'Core' })
    const request: CreateTeamRequest = { name: 'Other' }
    expect(service.createTeam(request).name).toBe('Other')
    expect(service.addMember(team.id, { actor: 'user:A.b-c_1' }).members).toEqual(['user:A.b-c_1'])
    expect(service.addMember(team.id, { actor: 'bot:BOT-9' }).members).toEqual(['user:A.b-c_1', 'bot:BOT-9'])
  })
})
