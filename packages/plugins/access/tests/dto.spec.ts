import { describe, expect, it } from 'vitest'
import type {
  CreateMemberRequest,
  CreateMemberResponse,
  Member,
  RevokeMemberRequest,
  WhoamiResult,
} from '../src/types.ts'

type Assert<T extends true> = T
type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false
type _CreateNoActor = Assert<HasKey<CreateMemberRequest, 'actor'> extends false ? true : false>
type _CreateNoOwner = Assert<HasKey<CreateMemberRequest, 'owner'> extends false ? true : false>
type _CreateKeys = Assert<keyof CreateMemberRequest extends 'name' ? true : false>
type _RevokeKeys = Assert<keyof RevokeMemberRequest extends 'memberId' ? true : false>
type _MemberNoToken = Assert<HasKey<Member, 'token'> extends false ? true : false>
type _MemberNoHash = Assert<HasKey<Member, 'tokenHash'> extends false ? true : false>

const ACTIVE: Member = {
  id: 'MEM-1',
  name: 'Alice',
  createdAt: 1_000,
}

const WHOAMI_OWNER: WhoamiResult = { actor: 'user:owner', kind: 'owner' }
const WHOAMI_MEMBER: WhoamiResult = { actor: 'user:MEM-1', kind: 'member', id: 'MEM-1' }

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

describe('Access wire DTOs', () => {
  it('round-trips Member and createMember responses through JSON', () => {
    expect(JSON.parse(JSON.stringify(ACTIVE))).toEqual(ACTIVE)
    expect(isJsonSafe(ACTIVE)).toBe(true)
    const revoked: Member = { ...ACTIVE, revokedAt: 2_000 }
    expect(JSON.parse(JSON.stringify(revoked))).toEqual(revoked)
    expect(isJsonSafe(revoked)).toBe(true)
    const response: CreateMemberResponse = {
      member: ACTIVE,
      token: `mat_${'a'.repeat(43)}`,
    }
    expect(JSON.parse(JSON.stringify(response))).toEqual(response)
    expect(isJsonSafe(response)).toBe(true)
    expect(Object.keys(response.member)).not.toContain('token')
  })

  it('keeps requests and whoami results JSON-safe and free of caller actor fields', () => {
    const create: CreateMemberRequest = { name: 'Alice' }
    const revoke: RevokeMemberRequest = { memberId: 'MEM-1' }
    expect(JSON.parse(JSON.stringify({ create, revoke, WHOAMI_OWNER, WHOAMI_MEMBER }))).toEqual({
      create,
      revoke,
      WHOAMI_OWNER,
      WHOAMI_MEMBER,
    })
    expect(create).not.toHaveProperty('actor')
    expect(create).not.toHaveProperty('owner')
    expect(isJsonSafe({ create, revoke, WHOAMI_OWNER, WHOAMI_MEMBER })).toBe(true)
    expect(Object.keys(WHOAMI_OWNER)).toEqual(['actor', 'kind'])
    expect(Object.keys(WHOAMI_MEMBER)).toEqual(['actor', 'kind', 'id'])
  })
})
