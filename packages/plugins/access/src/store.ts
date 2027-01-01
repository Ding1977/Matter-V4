/**
 * Storage port and in-memory provider for Member records and token-hash lookup.
 *
 * Member records contain no token or hash; the only credential material is the
 * SHA-256 hex digest index from token hash to member id. `MemoryMemberStore` is
 * the process-local provider used by the host plugin.
 *
 * @module @matter/plugin-access/store
 */
import type { Member } from './members.ts'

/** Storage port for Member records and the token-hash index. */
export interface MemberStore {
  /**
   * Insert a new member; reject duplicate ids.
   * @param member - member record to store.
   */
  insertMember(member: Member): void
  /**
   * Replace an existing member; reject unknown ids.
   * @param member - updated member record.
   */
  putMember(member: Member): void
  /**
   * Read one member by id.
   * @param memberId - member id.
   * @returns the member, or `undefined` when absent.
   */
  getMember(memberId: string): Member | undefined
  /**
   * List stored members in insertion order.
   * @returns all stored members, including revoked ones.
   */
  listMembers(): readonly Member[]
  /**
   * Index one token hash for a member.
   * @param tokenHash - hex SHA-256 digest of the plaintext token.
   * @param memberId - owner of that token.
   */
  putTokenHash(tokenHash: string, memberId: string): void
  /**
   * Look up the member id behind one token hash.
   * @param tokenHash - hex SHA-256 digest of the plaintext token.
   * @returns the member id, or `undefined` when the hash is unknown.
   */
  getMemberIdByTokenHash(tokenHash: string): string | undefined
  /**
   * Remove one token hash from the index.
   * @param tokenHash - hex SHA-256 digest to remove.
   */
  deleteTokenHash(tokenHash: string): void
}

/** In-memory member store with a token-hash index. */
export class MemoryMemberStore implements MemberStore {
  private readonly members = new Map<string, Member>()
  private readonly tokenHashes = new Map<string, string>()

  /** Insert a member record, rejecting duplicate ids. */
  insertMember(member: Member): void {
    if (this.members.has(member.id)) throw new Error(`Member ${member.id} already exists`)
    this.members.set(member.id, member)
  }

  /** Replace an existing member record. */
  putMember(member: Member): void {
    if (!this.members.has(member.id)) throw new Error(`Member ${member.id} not found`)
    this.members.set(member.id, member)
  }

  /** Read one member by id. */
  getMember(memberId: string): Member | undefined {
    return this.members.get(memberId)
  }

  /** List stored members in insertion order. */
  listMembers(): readonly Member[] {
    return [...this.members.values()]
  }

  /** Index one token hash for a member, rejecting reuse for another member. */
  putTokenHash(tokenHash: string, memberId: string): void {
    const existing = this.tokenHashes.get(tokenHash)
    if (existing !== undefined && existing !== memberId) {
      throw new Error(`Token hash already belongs to ${existing}`)
    }
    this.tokenHashes.set(tokenHash, memberId)
  }

  /** Look up the member id behind one token hash. */
  getMemberIdByTokenHash(tokenHash: string): string | undefined {
    return this.tokenHashes.get(tokenHash)
  }

  /** Remove one token hash from the index. */
  deleteTokenHash(tokenHash: string): void {
    this.tokenHashes.delete(tokenHash)
  }
}
