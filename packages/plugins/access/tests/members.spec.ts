import { describe, expect, it } from 'vitest'
import type { PrincipalMap } from '@deepseek-ai/dsh-typert-protocol'
import {
  MEMBER_ID_PATTERN,
  MEMBER_LIMITS,
  MEMBER_TOKEN_BYTES,
  MEMBER_TOKEN_PATTERN,
  MEMBER_TOKEN_PREFIX,
  OWNER_ACTOR,
  UnknownPrincipalError,
  generateMemberToken,
  hashMemberToken,
  resolveCaller,
  type MemberPrincipal,
} from '../src/members.ts'
import { invocationOf } from './helpers.ts'

describe('member principal and token helpers', () => {
  it('merges the member principal kind into PrincipalMap and keeps only kind and id', () => {
    const principal: PrincipalMap['member'] = { kind: 'member', id: 'MEM-1' }
    expect(principal).toEqual({ kind: 'member', id: 'MEM-1' })
    expect(Object.keys(principal).sort()).toEqual(['id', 'kind'])
    const typed: MemberPrincipal = principal
    expect(typed.kind).toBe('member')
    expect(MEMBER_ID_PATTERN.test('MEM-1')).toBe(true)
    expect(MEMBER_ID_PATTERN.test('MEM-0')).toBe(false)
    expect(MEMBER_ID_PATTERN.test('mem-1')).toBe(false)
    expect(MEMBER_LIMITS.nameMaxLength).toBe(64)
  })

  it('generates 47-character mat_ tokens with 32 random bytes and hashes them with SHA-256', () => {
    expect(MEMBER_TOKEN_PREFIX).toBe('mat_')
    expect(MEMBER_TOKEN_BYTES).toBe(32)
    const first = generateMemberToken()
    const second = generateMemberToken()
    expect(first).toHaveLength(47)
    expect(first.startsWith('mat_')).toBe(true)
    expect(MEMBER_TOKEN_PATTERN.test(first)).toBe(true)
    expect(MEMBER_TOKEN_PATTERN.test(second)).toBe(true)
    expect(first).not.toBe(second)
    const hash = hashMemberToken(first)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hashMemberToken(first)).toBe(hash)
    expect(hashMemberToken(second)).not.toBe(hash)
    expect(MEMBER_TOKEN_PATTERN.test('mat_short')).toBe(false)
    expect(MEMBER_TOKEN_PATTERN.test(first.replace('mat_', 'MAT_'))).toBe(false)
  })

  it('resolves owner and member actors and rejects unknown or incomplete principals', () => {
    expect(OWNER_ACTOR).toBe('user:owner')
    expect(resolveCaller(undefined)).toBe('user:owner')
    expect(resolveCaller(invocationOf({ kind: 'owner' }))).toBe('user:owner')
    expect(resolveCaller(invocationOf({ kind: 'member', id: 'MEM-1' }))).toBe('user:MEM-1')

    const missingId = invocationOf({ kind: 'member' })
    expect(() => resolveCaller(missingId)).toThrow(UnknownPrincipalError)
    try {
      resolveCaller(missingId)
      throw new Error('expected UnknownPrincipalError')
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownPrincipalError)
      const unknown = error as UnknownPrincipalError
      expect(unknown.code).toBe('identity/unknown-principal')
      expect(unknown.principalKind).toBe('member')
      expect(unknown.name).toBe('UnknownPrincipalError')
      expect(unknown.message).toContain('missing an id')
    }
    expect(() => resolveCaller(invocationOf({ kind: 'member', id: '' }))).toThrow(UnknownPrincipalError)

    const mystery = invocationOf({ kind: 'bot', id: 'BOT-1' })
    try {
      resolveCaller(mystery)
      throw new Error('expected UnknownPrincipalError')
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownPrincipalError)
      const unknown = error as UnknownPrincipalError
      expect(unknown.principalKind).toBe('bot')
      expect(unknown.message).toContain('is not supported by the access plugin')
    }
  })
})
