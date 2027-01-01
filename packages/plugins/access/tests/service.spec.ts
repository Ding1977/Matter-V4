import { describe, expect, it } from 'vitest'
import { AccessError } from '../src/errors.ts'
import {
  MEMBER_TOKEN_PATTERN,
  generateMemberToken,
  hashMemberToken,
  type Member,
} from '../src/members.ts'
import { MEMBER_READONLY_ACTIONS, MatterAccessService } from '../src/service.ts'
import { MemoryMemberStore } from '../src/store.ts'
import { createAccessService, createClock, invocationOf } from './helpers.ts'

function accessFailure(run: () => unknown): AccessError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(AccessError)
    return error as AccessError
  }
  throw new Error('expected AccessError')
}

describe('MatterAccessService member directory', () => {
  it('creates members with MEM-<n> ids, returns the token once, and indexes only its hash', () => {
    const clock = createClock(5_000)
    const { service, store } = createAccessService({ now: clock.read })
    const first = service.createMember({ name: '  Alice  ' })
    expect(first.member).toEqual({ id: 'MEM-1', name: 'Alice', createdAt: 5_000 })
    expect(first.token).toHaveLength(47)
    expect(MEMBER_TOKEN_PATTERN.test(first.token)).toBe(true)
    expect(Object.keys(first.member).sort()).toEqual(['createdAt', 'id', 'name'])
    expect(JSON.stringify(first.member)).not.toContain('token')
    expect(store.getMemberIdByTokenHash(hashMemberToken(first.token))).toBe('MEM-1')
    expect(JSON.stringify(store.listMembers())).not.toContain(first.token)
    expect(JSON.stringify(service.listMembers())).not.toContain(hashMemberToken(first.token))

    clock.value = 6_000
    const second = service.createMember({ name: 'Alice' })
    expect(second.member).toEqual({ id: 'MEM-2', name: 'Alice', createdAt: 6_000 })
    expect(second.token).not.toBe(first.token)
    expect(service.listMembers()[0].id).toBe('MEM-1')
    const resolved = service.resolveToken(first.token)
    expect(resolved).toEqual({ memberId: 'MEM-1', member: first.member })
    expect(service.resolveToken(`mat_${'z'.repeat(43)}`)).toBeUndefined()
  })

  it('validates member names and rejects control characters', () => {
    const { service } = createAccessService()
    const cases: unknown[] = [undefined, 7, '', '   ', 'a'.repeat(65), 'bad\nname', 'bad\u0000name', 'bad\u007fname']
    for (const value of cases) {
      const error = accessFailure(() => service.createMember({ name: value as string }))
      expect(error.code).toBe('access/invalid')
      expect(error.details).toMatchObject({ field: 'name' })
    }
    const longest = service.createMember({ name: 'a'.repeat(64) })
    expect(longest.member.name).toHaveLength(64)
    expect(service.createMember({ name: 'x'.repeat(10) }).member.name).toHaveLength(10)
  })

  it('reads members by id and returns null for malformed or missing ids', () => {
    const { service } = createAccessService()
    const created = service.createMember({ name: 'Bob' })
    expect(service.getMember('MEM-1')).toEqual(created.member)
    expect(service.getMember('MEM-2')).toBeNull()
    expect(service.getMember('MEM-0')).toBeNull()
    expect(service.getMember('bad-id')).toBeNull()
  })

  it('sorts members by createdAt then id ascending', () => {
    const clock = createClock(1_000)
    const { service } = createAccessService({ now: clock.read })
    service.createMember({ name: 'First' })
    service.createMember({ name: 'Second' })
    const sameTime = service.listMembers()
    expect(sameTime.map(member => member.id)).toEqual(['MEM-1', 'MEM-2'])
    clock.value = 2_000
    service.createMember({ name: 'Third' })
    clock.value = 3_000
    service.createMember({ name: 'Fourth' })
    expect(service.listMembers().map(member => member.id)).toEqual(['MEM-1', 'MEM-2', 'MEM-3', 'MEM-4'])
  })

  it('allocates ids around preloaded non-matching and out-of-order records', () => {
    const store = new MemoryMemberStore()
    store.insertMember({ id: 'weird', name: 'Weird', createdAt: 1 })
    store.insertMember({ id: 'MEM-2', name: 'Two', createdAt: 2 })
    store.insertMember({ id: 'MEM-1', name: 'One', createdAt: 3 })
    const service = new MatterAccessService({ store, now: () => 10 })
    const created = service.createMember({ name: 'Next' })
    expect(created.member.id).toBe('MEM-3')
  })

  it('uses Date.now and no-op callbacks when constructed with defaults', () => {
    const store = new MemoryMemberStore()
    const service = new MatterAccessService({ store })
    const before = Date.now()
    const created = service.createMember({ name: 'Now' })
    expect(created.member.createdAt).toBeGreaterThanOrEqual(before)
    expect(created.member.createdAt).toBeLessThanOrEqual(Date.now())
    const dispose = service.registerMemberActions(['matterComments/add'])
    expect(service.visibleMemberActions()).toContain('matterComments/add')
    dispose()
    const revoked = service.revokeMember({ memberId: created.member.id })
    expect(revoked.revokedAt).toBeGreaterThanOrEqual(before)
  })
})

describe('MatterAccessService revocation and tokens', () => {
  it('revokes a member, removes the token hash, and notifies the host callback', () => {
    const clock = createClock(1_000)
    const revokedMembers: Member[] = []
    const changes: number[] = []
    const { service } = createAccessService({
      now: clock.read,
      onMemberRevoked: member => { revokedMembers.push(member) },
      onActionsChanged: () => { changes.push(1) },
    })
    const created = service.createMember({ name: 'Carol' })
    const hash = hashMemberToken(created.token)
    clock.value = 2_000
    const revoked = service.revokeMember({ memberId: 'MEM-1' })
    expect(revoked).toEqual({ ...created.member, revokedAt: 2_000 })
    expect(service.getMember('MEM-1')).toEqual(revoked)
    expect(service.resolveToken(created.token)).toBeUndefined()
    expect(revokedMembers).toEqual([revoked])
    expect(service.listMembers()).toEqual([revoked])
    const again = service.revokeMember({ memberId: 'MEM-1' })
    expect(again).toBe(revoked)
    expect(revokedMembers).toHaveLength(1)
    expect(service.resolveToken(created.token)).toBeUndefined()
    const store = (service as unknown as { store: MemoryMemberStore }).store
    expect(store.getMemberIdByTokenHash(hash)).toBeUndefined()
    expect(changes).toEqual([])
  })

  it('revokes a preloaded record without a tracked token hash', () => {
    const store = new MemoryMemberStore()
    store.insertMember({ id: 'MEM-1', name: 'Preloaded', createdAt: 500 })
    const revokedMembers: Member[] = []
    const service = new MatterAccessService({
      store,
      now: () => 900,
      onMemberRevoked: member => { revokedMembers.push(member) },
    })
    const revoked = service.revokeMember({ memberId: 'MEM-1' })
    expect(revoked).toEqual({ id: 'MEM-1', name: 'Preloaded', createdAt: 500, revokedAt: 900 })
    expect(revokedMembers).toEqual([revoked])
  })

  it('rejects invalid and unknown revoke requests', () => {
    const { service } = createAccessService()
    for (const value of [undefined, 7, '']) {
      const error = accessFailure(() => service.revokeMember({ memberId: value as string }))
      expect(error.code).toBe('access/invalid')
      expect(error.details).toEqual({ field: 'memberId', reason: 'memberId must be a non-empty string' })
    }
    const missing = accessFailure(() => service.revokeMember({ memberId: 'MEM-404' }))
    expect(missing.code).toBe('access/not-found')
    expect(missing.details).toEqual({ memberId: 'MEM-404' })
  })

  it('resolves stale token indices to a missing member record', () => {
    const store = new MemoryMemberStore()
    const service = new MatterAccessService({ store })
    const token = generateMemberToken()
    store.putTokenHash(hashMemberToken(token), 'MEM-99')
    expect(service.resolveToken(token)).toEqual({ memberId: 'MEM-99', member: undefined })
  })
})

describe('MatterAccessService whoami and member actions', () => {
  it('derives owner and member identities from the invocation principal', () => {
    const { service } = createAccessService()
    expect(service.whoami()).toEqual({ actor: 'user:owner', kind: 'owner' })
    expect(service.whoami(invocationOf({ kind: 'owner' }))).toEqual({ actor: 'user:owner', kind: 'owner' })
    expect(service.whoami(invocationOf({ kind: 'member', id: 'MEM-1' }))).toEqual({
      actor: 'user:MEM-1',
      kind: 'member',
      id: 'MEM-1',
    })
    expect(() => service.whoami(invocationOf({ kind: 'mystery' }))).toThrow()
  })

  it('exposes the fixed read-only action set and never includes kernel writes', () => {
    const { service } = createAccessService()
    expect(MEMBER_READONLY_ACTIONS).toEqual([
      'matterItems/get',
      'matterItems/list',
      'matterItems/events',
      'matterItems/derive',
      'matterItems/capabilities',
      'matterAccess/whoami',
    ])
    const actions = service.visibleMemberActions()
    for (const forbidden of [
      'matterItems/create',
      'matterItems/update',
      'matterItems/attach',
      'matterItems/detach',
      'matterItems/setFields',
      'matterItems/answer',
      'matterBots/createBot',
      'matterExternal/dispatch',
      'matterAccess/createMember',
      'matterAccess/listMembers',
      'matterAccess/revokeMember',
      'matterAccess/getMember',
    ]) {
      expect(actions).not.toContain(forbidden)
    }
  })

  it('registers member actions with reference counts and notifies on visible changes', () => {
    const invalidations: number[] = []
    const { service } = createAccessService({ onActionsChanged: () => { invalidations.push(1) } })
    const first = service.registerMemberActions(['matterComments/add'])
    expect(invalidations).toHaveLength(1)
    expect(service.visibleMemberActions()).toContain('matterComments/add')
    const second = service.registerMemberActions(['matterComments/add'])
    expect(invalidations).toHaveLength(1)
    first()
    expect(invalidations).toHaveLength(1)
    expect(service.visibleMemberActions()).toContain('matterComments/add')
    first()
    expect(invalidations).toHaveLength(1)
    second()
    expect(invalidations).toHaveLength(2)
    expect(service.visibleMemberActions()).not.toContain('matterComments/add')

    const list = service.registerMemberActions(['matterComments/list', 'matterTeams/getTeam'])
    expect(service.visibleMemberActions()).toContain('matterComments/list')
    expect(service.visibleMemberActions()).toContain('matterTeams/getTeam')
    list()
    expect(service.visibleMemberActions()).not.toContain('matterComments/list')
    expect(service.visibleMemberActions()).not.toContain('matterTeams/getTeam')
  })

  it('deduplicates repeated actions in one registration and allows empty registrations', () => {
    const invalidations: number[] = []
    const { service } = createAccessService({ onActionsChanged: () => { invalidations.push(1) } })
    const duplicate = service.registerMemberActions(['matterComments/add', 'matterComments/add'])
    expect(invalidations).toHaveLength(1)
    duplicate()
    expect(service.visibleMemberActions()).not.toContain('matterComments/add')
    expect(invalidations).toHaveLength(2)

    const empty = service.registerMemberActions([])
    empty()
    expect(invalidations).toHaveLength(2)
  })

  it('does not invalidate when registering actions already visible in the fixed set', () => {
    const invalidations: number[] = []
    const { service } = createAccessService({ onActionsChanged: () => { invalidations.push(1) } })
    const fixed = service.registerMemberActions(['matterItems/get', 'matterAccess/whoami'])
    expect(invalidations).toEqual([])
    fixed()
    expect(invalidations).toEqual([])
    expect(service.visibleMemberActions()).toContain('matterItems/get')
  })

  it('accepts plugin read actions and rejects malformed or forbidden actions', () => {
    const { service } = createAccessService()
    const dispose = service.registerMemberActions(['matterComments/add', 'matterTeams/getTeam'])
    expect(service.visibleMemberActions()).toContain('matterTeams/getTeam')
    dispose()
    for (const value of [
      [7 as unknown as string],
      ['matterComments'],
      ['a/b/c'],
      ['event:item/created'],
      ['matterItems/create'],
      ['matterItems/update'],
      ['matterBots/createBot'],
      ['matterExternal/dispatch'],
      ['matterAccess/createMember'],
      ['matterAccess/getMember'],
    ]) {
      const error = accessFailure(() => service.registerMemberActions(value))
      expect(error.code).toBe('access/invalid')
      expect(error.details).toMatchObject({ field: 'actions' })
    }
    expect(service.visibleMemberActions()).not.toContain('matterItems/create')
  })
})
