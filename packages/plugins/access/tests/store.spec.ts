import { describe, expect, it } from 'vitest'
import type { Member } from '../src/members.ts'
import { MemoryMemberStore } from '../src/store.ts'

const MEMBER: Member = { id: 'MEM-1', name: 'Alice', createdAt: 1_000 }

describe('MemoryMemberStore', () => {
  it('inserts, replaces, reads, and lists member records without credential fields', () => {
    const store = new MemoryMemberStore()
    expect(store.getMember('MEM-1')).toBeUndefined()
    expect(store.listMembers()).toEqual([])
    store.insertMember(MEMBER)
    expect(store.getMember('MEM-1')).toBe(MEMBER)
    expect(store.listMembers()).toEqual([MEMBER])
    expect(Object.keys(store.getMember('MEM-1') as Member).sort()).toEqual(['createdAt', 'id', 'name'])
    expect(() => { store.insertMember(MEMBER) }).toThrow('Member MEM-1 already exists')

    const revoked: Member = { ...MEMBER, revokedAt: 2_000 }
    store.putMember(revoked)
    expect(store.getMember('MEM-1')).toEqual(revoked)
    expect(() => {
      store.putMember({ id: 'MEM-9', name: 'Missing', createdAt: 1_000 })
    }).toThrow('Member MEM-9 not found')
  })

  it('indexes token hashes per member and deletes them', () => {
    const store = new MemoryMemberStore()
    expect(store.getMemberIdByTokenHash('hash-a')).toBeUndefined()
    store.putTokenHash('hash-a', 'MEM-1')
    expect(store.getMemberIdByTokenHash('hash-a')).toBe('MEM-1')
    store.putTokenHash('hash-a', 'MEM-1')
    expect(store.getMemberIdByTokenHash('hash-a')).toBe('MEM-1')
    expect(() => { store.putTokenHash('hash-a', 'MEM-2') }).toThrow('Token hash already belongs to MEM-1')
    store.deleteTokenHash('hash-a')
    expect(store.getMemberIdByTokenHash('hash-a')).toBeUndefined()
    store.deleteTokenHash('hash-missing')
  })
})
