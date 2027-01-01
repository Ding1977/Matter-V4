import { describe, expect, it } from 'vitest'
import type {
  AddMemberRequest,
  CreateTeamRequest,
  RemoveMemberRequest,
  Team,
} from '../src/types.ts'

type Assert<T extends true> = T
type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false
type _CreateNoActor = Assert<HasKey<CreateTeamRequest, 'actor'> extends false ? true : false>
type _CreateNoOwner = Assert<HasKey<CreateTeamRequest, 'owner'> extends false ? true : false>
type _CreateKeys = Assert<keyof CreateTeamRequest extends 'name' | 'description' ? true : false>
type _AddOnlyActor = Assert<keyof AddMemberRequest extends 'actor' ? true : false>
type _RemoveOnlyActor = Assert<keyof RemoveMemberRequest extends 'actor' ? true : false>

const TEAM: Team = {
  id: 'TEAM-1',
  name: 'Core',
  description: 'Main team',
  owner: 'user:owner',
  members: ['user:alice', 'bot:BOT-1'],
  createdAt: 1_000,
  updatedAt: 2_000,
}

function isJsonSafe(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return false
  if (ancestors.has(value)) return false
  ancestors.add(value)
  const ok = Object.values(value as Record<string, unknown>).every(item => isJsonSafe(item, ancestors))
  ancestors.delete(value)
  return ok
}

describe('Team wire DTOs', () => {
  it('round-trips Team through JSON without losing fields', () => {
    expect(JSON.parse(JSON.stringify(TEAM))).toEqual(TEAM)
    expect(isJsonSafe(TEAM)).toBe(true)
    const minimal: Team = {
      id: 'TEAM-2',
      name: 'Ops',
      owner: 'user:owner',
      members: [],
      createdAt: 1_000,
      updatedAt: 1_000,
    }
    expect(JSON.parse(JSON.stringify(minimal))).toEqual(minimal)
    expect(isJsonSafe(minimal)).toBe(true)
  })

  it('keeps request wrappers free of caller actor fields', () => {
    const create: CreateTeamRequest = { name: 'Core', description: 'Main team' }
    const add: AddMemberRequest = { actor: 'user:alice' }
    const remove: RemoveMemberRequest = { actor: 'user:alice' }
    expect(JSON.parse(JSON.stringify({ create, add, remove }))).toEqual({ create, add, remove })
    expect(create).not.toHaveProperty('actor')
    expect(create).not.toHaveProperty('owner')
    expect(isJsonSafe({ create, add, remove })).toBe(true)
  })
})
