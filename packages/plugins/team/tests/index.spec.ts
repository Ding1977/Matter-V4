import { describe, expect, it } from 'vitest'
import * as surface from '../src/index.ts'

describe('@matter/plugin-team public entry', () => {
  it('re-exports the domain types, store, service, errors, actor helpers, and Remote service', () => {
    expect(surface.TEAM_ERROR_CODES).toEqual(['team/invalid', 'team/not-found', 'team/conflict'])
    expect(surface.TEAM_OWNER).toBe('user:owner')
    expect(surface.OWNER_ACTOR).toBe('user:owner')
    expect(surface.TEAM_ID_PATTERN.test('TEAM-1')).toBe(true)
    expect(surface.TEAM_MEMBER_ACTOR_PATTERN.test('user:alice')).toBe(true)
    expect(surface.TEAM_LIMITS.nameMaxLength).toBe(64)
    expect(typeof surface.resolveCaller).toBe('function')
    expect(surface.UnknownPrincipalError).toBeTypeOf('function')
    expect(surface.TeamError).toBeTypeOf('function')
    expect(typeof surface.isTeamError).toBe('function')
    expect(typeof surface.teamFailureOf).toBe('function')
    expect(typeof surface.teamRemoteErrorOf).toBe('function')
    expect(surface.TeamService).toBeTypeOf('function')
    expect(surface.MemoryTeamStore).toBeTypeOf('function')
    expect(surface.TeamRemoteService).toBeTypeOf('function')
  })
})
