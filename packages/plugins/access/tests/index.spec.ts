import { describe, expect, it } from 'vitest'
import * as surface from '../src/index.ts'

describe('@matter/plugin-access public entry', () => {
  it('re-exports the domain, store, service, errors, provider, policy, Remote service, and host helpers', () => {
    expect(surface.ACCESS_ERROR_CODES).toEqual(['access/invalid', 'access/not-found'])
    expect(surface.ACCESS_ERROR_CODES).toContain('access/invalid')
    expect(surface.MEMBER_READONLY_ACTIONS).toEqual([
      'matterItems/get',
      'matterItems/list',
      'matterItems/events',
      'matterItems/derive',
      'matterItems/capabilities',
      'matterAccess/whoami',
    ])
    expect(surface.MEMBER_READONLY_ACTIONS).not.toContain('matterItems/update')
    expect(surface.OWNER_ACTOR).toBe('user:owner')
    expect(surface.MEMBER_TOKEN_PREFIX).toBe('mat_')
    expect(surface.MEMBER_TOKEN_BYTES).toBe(32)
    expect(surface.MEMBER_LIMITS.nameMaxLength).toBe(64)
    expect(surface.MEMBER_ID_PATTERN.test('MEM-1')).toBe(true)
    expect(surface.MEMBER_TOKEN_PATTERN.test(`mat_${'a'.repeat(43)}`)).toBe(true)
    expect(surface.MEMBER_POLICY_ROLE_NAME).toBe('member:global')
    expect(surface.ACCESS_NAMESPACE).toBe('matterAccess')
    expect(surface.ACCESS_SERVICE_KEY).toBe('matterAccessRemote')
    expect(surface.MATTER_RPC_PATH_PATTERN.test('/api/matterItems/list')).toBe(true)
    expect(typeof surface.resolveCaller).toBe('function')
    expect(surface.UnknownPrincipalError).toBeTypeOf('function')
    expect(surface.AccessError).toBeTypeOf('function')
    expect(typeof surface.isAccessError).toBe('function')
    expect(typeof surface.accessFailureOf).toBe('function')
    expect(typeof surface.accessRemoteErrorOf).toBe('function')
    expect(typeof surface.generateMemberToken).toBe('function')
    expect(typeof surface.hashMemberToken).toBe('function')
    expect(typeof surface.resolveCaller).toBe('function')
    expect(typeof surface.createMemberAuthenticationProvider).toBe('function')
    expect(typeof surface.createMemberPolicy).toBe('function')
    expect(surface.MatterAccessService).toBeTypeOf('function')
    expect(surface.MemoryMemberStore).toBeTypeOf('function')
    expect(surface.AccessRemoteService).toBeTypeOf('function')
  })
})
