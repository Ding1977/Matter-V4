/**
 * Member access domain service: member directory, bearer-token lookup,
 * principal-derived identity, and the member action registration seam.
 *
 * The service allocates `MEM-<n>` ids, returns plaintext tokens once, keeps
 * only hashes in the store, revokes members by writing `revokedAt` and removing
 * the token-hash index, and counts plugin-registered member actions with
 * reference counts. Bindings are computed from current state on every policy
 * question; state changes notify the host callback so DSH invalidates access
 * snapshots and Peers can be disposed.
 *
 * @module @matter/plugin-access/service
 */
import { AccessError } from './errors.ts'
import {
  MEMBER_ID_PATTERN,
  MEMBER_LIMITS,
  generateMemberToken,
  hashMemberToken,
  resolveCaller,
  type InvocationView,
  type Member,
  type MemberPrincipal,
} from './members.ts'
import type { MemberStore } from './store.ts'
import type {
  CreateMemberRequest,
  CreateMemberResponse,
  RevokeMemberRequest,
  WhoamiResult,
} from './types.ts'

/** Fixed read-only kernel actions and self-inspection every member may call. */
export const MEMBER_READONLY_ACTIONS = [
  'matterItems/get',
  'matterItems/list',
  'matterItems/events',
  'matterItems/derive',
  'matterItems/capabilities',
  'matterAccess/whoami',
] as const

/** One member action in `<namespace>/<method>` form. */
export type MemberAction = `${string}/${string}`

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
const ACTION_PATTERN = /^[A-Za-z0-9_$.-]+\/[A-Za-z0-9_$.-]+$/
const READONLY_ACTION_SET: ReadonlySet<string> = new Set(MEMBER_READONLY_ACTIONS)

/** Result of resolving one plaintext token against the store index. */
export interface MemberTokenLookup {
  /** Member id the token hash points to. */
  readonly memberId: string
  /** Current member record, or `undefined` when the record disappeared. */
  readonly member: Member | undefined
}

/** Dependencies for {@link MatterAccessService}. */
export interface MatterAccessServiceOptions {
  /** Store persisting member records and token-hash indices. */
  readonly store: MemberStore
  /** Clock used for `createdAt` and `revokedAt`; defaults to `Date.now`. */
  readonly now?: () => number
  /** Called when the visible member action set changes. */
  readonly onActionsChanged?: () => void
  /** Called after a member is revoked and its hash index is gone. */
  readonly onMemberRevoked?: (member: Member) => void
}

/** Compare members by `createdAt` then `id` ascending. */
function compareMembers(left: Member, right: Member): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Member directory and action registration service for the access plugin. */
export class MatterAccessService {
  private readonly store: MemberStore
  private readonly now: () => number
  private readonly onActionsChanged: () => void
  private readonly onMemberRevoked: (member: Member) => void
  private readonly tokenHashes = new Map<string, string>()
  private readonly actionCounts = new Map<string, number>()

  /**
   * @param options - store, optional clock, and state-change callbacks.
   */
  constructor(options: MatterAccessServiceOptions) {
    this.store = options.store
    this.now = options.now ?? Date.now
    this.onActionsChanged = options.onActionsChanged ?? (() => undefined)
    this.onMemberRevoked = options.onMemberRevoked ?? (() => undefined)
  }

  /**
   * Validate and create a member; returns the plaintext token exactly once.
   * @param request - member display name.
   * @returns the created member metadata and its bearer token.
   */
  createMember(request: CreateMemberRequest): CreateMemberResponse {
    const name = validateName(request.name)
    const at = this.now()
    const member: Member = {
      id: this.nextMemberId(),
      name,
      createdAt: at,
    }
    const token = generateMemberToken()
    const tokenHash = hashMemberToken(token)
    this.store.insertMember(member)
    this.store.putTokenHash(tokenHash, member.id)
    this.tokenHashes.set(member.id, tokenHash)
    return { member, token }
  }

  /**
   * Read one member; malformed ids and missing records return `null`.
   * @param memberId - member id.
   * @returns the member, or `null` when absent.
   */
  getMember(memberId: string): Member | null {
    if (!MEMBER_ID_PATTERN.test(memberId)) return null
    return this.store.getMember(memberId) ?? null
  }

  /**
   * List members sorted by `createdAt` then `id` ascending.
   * @returns all members, including revoked ones.
   */
  listMembers(): readonly Member[] {
    return [...this.store.listMembers()].sort(compareMembers)
  }

  /**
   * Revoke one member: write `revokedAt`, remove the token-hash entry, and
   * notify the host to dispose the cached Peer and invalidate access. Revoking
   * an already-revoked member is an idempotent no-op.
   * @param request - member id to revoke.
   * @returns the revoked member.
   */
  revokeMember(request: RevokeMemberRequest): Member {
    const memberId = validateMemberId(request.memberId)
    const member = this.store.getMember(memberId)
    if (member === undefined) throw new AccessError('access/not-found', { memberId })
    if (member.revokedAt !== undefined) return member
    const revoked: Member = { ...member, revokedAt: this.now() }
    this.store.putMember(revoked)
    const tokenHash = this.tokenHashes.get(memberId)
    if (tokenHash !== undefined) {
      this.store.deleteTokenHash(tokenHash)
      this.tokenHashes.delete(memberId)
    }
    this.onMemberRevoked(revoked)
    return revoked
  }

  /**
   * Resolve one plaintext member token through the hash index.
   * @param token - plaintext bearer token.
   * @returns the indexed member id and current record, or `undefined` when unknown.
   */
  resolveToken(token: string): MemberTokenLookup | undefined {
    const tokenHash = hashMemberToken(token)
    const memberId = this.store.getMemberIdByTokenHash(tokenHash)
    if (memberId === undefined) return undefined
    return { memberId, member: this.store.getMember(memberId) }
  }

  /**
   * Derive the caller identity from an invocation principal.
   * @param invocation - `ctx.invocation`, `undefined` outside a Remote call.
   * @returns owner or member identity with its derived actor.
   */
  whoami(invocation?: InvocationView): WhoamiResult {
    const actor = resolveCaller(invocation)
    if (invocation === undefined) return { actor, kind: 'owner' }
    const principal = invocation.peer.principal
    if (principal.kind === 'member') {
      return { actor, kind: 'member', id: (principal as MemberPrincipal).id }
    }
    return { actor, kind: 'owner' }
  }

  /**
   * Current member-visible actions: fixed read-only actions plus registered ones.
   * @returns sorted unique action names for the policy role.
   */
  visibleMemberActions(): readonly string[] {
    const actions = new Set<string>(MEMBER_READONLY_ACTIONS)
    for (const action of this.actionCounts.keys()) actions.add(action)
    return [...actions].sort()
  }

  /**
   * Register plugin-owned member actions with reference counting.
   * @param actions - `<namespace>/<method>` action names; write and management actions are rejected.
   * @returns idempotent disposer removing this registration.
   */
  registerMemberActions(actions: readonly string[]): () => void {
    const validated = validateActions(actions)
    const before = this.visibleMemberActions().join('\n')
    for (const action of validated) {
      const current = this.actionCounts.get(action)
      if (current === undefined) this.actionCounts.set(action, 1)
      else this.actionCounts.set(action, current + 1)
    }
    if (this.visibleMemberActions().join('\n') !== before) this.onActionsChanged()
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      const beforeDispose = this.visibleMemberActions().join('\n')
      for (const action of validated) {
        const current = this.actionCounts.get(action) as number
        if (current <= 1) this.actionCounts.delete(action)
        else this.actionCounts.set(action, current - 1)
      }
      if (this.visibleMemberActions().join('\n') !== beforeDispose) this.onActionsChanged()
    }
  }

  private nextMemberId(): string {
    let max = 0
    for (const member of this.store.listMembers()) {
      const match = /^MEM-(\d+)$/.exec(member.id)
      if (match === null) continue
      const value = Number(match[1])
      if (value > max) max = value
    }
    return `MEM-${String(max + 1)}`
  }
}

function validateName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new AccessError('access/invalid', { field: 'name', reason: 'name must be a string' })
  }
  if (CONTROL_CHARACTERS.test(value)) {
    throw new AccessError('access/invalid', {
      field: 'name',
      reason: 'name must not contain control characters',
    })
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new AccessError('access/invalid', { field: 'name', reason: 'name must be a non-empty string' })
  }
  if (trimmed.length > MEMBER_LIMITS.nameMaxLength) {
    throw new AccessError('access/invalid', {
      field: 'name',
      reason: `name must be at most ${String(MEMBER_LIMITS.nameMaxLength)} characters`,
    })
  }
  return trimmed
}

function validateMemberId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new AccessError('access/invalid', {
      field: 'memberId',
      reason: 'memberId must be a non-empty string',
    })
  }
  return value
}

function validateActions(actions: readonly string[]): readonly MemberAction[] {
  const unique = new Set<MemberAction>()
  for (const action of actions) {
    if (typeof action !== 'string' || !ACTION_PATTERN.test(action)) {
      throw new AccessError('access/invalid', {
        field: 'actions',
        reason: `action ${JSON.stringify(action)} must match <namespace>/<method>`,
      })
    }
    if (isForbiddenMemberAction(action)) {
      throw new AccessError('access/invalid', {
        field: 'actions',
        reason: `action ${action} cannot be granted to members`,
      })
    }
    unique.add(action as MemberAction)
  }
  return [...unique]
}

function isForbiddenMemberAction(action: string): boolean {
  if (action.startsWith('matterItems/') && !READONLY_ACTION_SET.has(action)) return true
  if (action.startsWith('matterBots/') || action.startsWith('matterExternal/')) return true
  if (action.startsWith('matterAccess/') && action !== 'matterAccess/whoami') return true
  return false
}
