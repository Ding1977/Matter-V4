import { describe, expect, it } from 'vitest'
import { createMemberPolicy, MEMBER_POLICY_ROLE_NAME } from '../src/policy.ts'
import { MEMBER_READONLY_ACTIONS } from '../src/service.ts'
import { createAccessService } from './helpers.ts'

function requestOf(memberId: string, action = 'matterItems/update') {
  return {
    principal: { kind: 'member' as const, id: memberId },
    action,
    resources: [{ kind: 'global' as const }],
  }
}

describe('createMemberPolicy', () => {
  it('binds one global role with fixed read-only and registered actions for an active member', () => {
    const { service } = createAccessService()
    const policy = createMemberPolicy(service)
    const created = service.createMember({ name: 'Alice' })
    service.registerMemberActions(['matterComments/add'])
    const bindings = policy.bindings({ kind: 'member', id: created.member.id })
    expect(bindings).toHaveLength(1)
    expect(bindings[0].resource).toEqual({ kind: 'global' })
    expect(bindings[0].role.name).toBe(MEMBER_POLICY_ROLE_NAME)
    expect(bindings[0].role.resource).toBe('global')
    expect(bindings[0].role.actions).toEqual(expect.arrayContaining([...MEMBER_READONLY_ACTIONS, 'matterComments/add']))
    expect(policy.explain(requestOf(created.member.id, 'matterComments/add'))).toBeUndefined()
  })

  it('returns no bindings for missing and revoked members and explains the reason', () => {
    const clock = { value: 1_000 }
    const { service } = createAccessService({ now: () => clock.value })
    const policy = createMemberPolicy(service)
    expect(policy.bindings({ kind: 'member', id: 'MEM-404' })).toEqual([])
    expect(policy.explain(requestOf('MEM-404'))).toBe('member-not-found')
    expect(policy.explain({ ...requestOf('MEM-404'), args: { id: 'I-1' } })).toBe('member-not-found')

    const created = service.createMember({ name: 'Alice' })
    expect(policy.bindings({ kind: 'member', id: created.member.id })).toHaveLength(1)
    clock.value = 2_000
    service.revokeMember({ memberId: created.member.id })
    expect(policy.bindings({ kind: 'member', id: created.member.id })).toEqual([])
    expect(policy.explain(requestOf(created.member.id))).toBe('member-revoked')
  })

  it('reflects action registration changes on every binding computation', () => {
    const { service } = createAccessService()
    const policy = createMemberPolicy(service)
    const created = service.createMember({ name: 'Alice' })
    const before = policy.bindings({ kind: 'member', id: created.member.id })[0].role.actions
    const dispose = service.registerMemberActions(['matterComments/add'])
    const during = policy.bindings({ kind: 'member', id: created.member.id })[0].role.actions
    expect(before).not.toContain('matterComments/add')
    expect(during).toContain('matterComments/add')
    dispose()
    const after = policy.bindings({ kind: 'member', id: created.member.id })[0].role.actions
    expect(after).not.toContain('matterComments/add')
  })
})
