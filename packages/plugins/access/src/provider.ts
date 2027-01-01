/**
 * Bearer token AuthenticationProvider for member principals.
 *
 * The provider claims only Matter RPC POST requests whose pathname is
 * `/api/matter<Namespace>/<method>` and whose `Authorization: Bearer mat_...`
 * header resolves to an active member. Accepted requests reuse one cached
 * `PeerScope` per member id; the provider disposes a member's cached Peer on
 * revocation or when the member record disappears, and disposes every cached
 * Peer when the plugin unloads. Everything else returns `undefined` so later
 * providers or the default 401 handle it.
 *
 * @module @matter/plugin-access/provider
 */
import type { PeerScope, Principal } from '@deepseek-ai/dsh-typert-protocol'
import { MEMBER_TOKEN_PATTERN } from './members.ts'
import type { MatterAccessService } from './service.ts'

/** Pathnames the member provider claims: Matter RPC POST endpoints only. */
export const MATTER_RPC_PATH_PATTERN = /^\/api\/matter[A-Za-z0-9]*\/[A-Za-z0-9]+$/

/** Structural slice of DSH's `ConnectionTrustRequest`. */
export interface MemberAuthRequest {
  /** Request headers from either the Fetch or node:http representation. */
  readonly headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>
  /** Cancellation of a Fetch request. */
  readonly signal?: AbortSignal | undefined
  /** Current disconnection state of a Node carrier. */
  readonly socket?: { readonly destroyed: boolean } | undefined
  /** HTTP method supplied by the carrier. */
  readonly method?: string | undefined
  /** HTTP target supplied by the carrier. */
  readonly url?: string | undefined
}

/** Structural slice of DSH's `connection` Peer factory. */
export interface MemberPeerConnection {
  /**
   * Create one Peer whose principal is fixed in-process.
   * @param options - fixed member principal.
   * @returns a new Peer scoped to the owning plugin Context.
   */
  createPeer(options: { readonly principal: Principal; readonly interactions?: 'answer' | 'none' }): PeerScope
}

/** Provider returned by {@link createMemberAuthenticationProvider}. */
export interface MemberAuthenticationProvider {
  /**
   * Return the cached member Peer for an admissible request, otherwise `undefined`.
   * @param request - request headers, method, and target.
   * @returns the member Peer or `undefined`.
   */
  authenticate(request: MemberAuthRequest): PeerScope | undefined
  /**
   * Dispose and forget one member's cached Peer.
   * @param memberId - member whose Peer should be torn down.
   * @returns the Peer disposal promise when one was cached.
   */
  disposePeer(memberId: string): Promise<void> | void
  /**
   * Dispose every cached Peer, clearing the cache.
   * @returns settles after all cached Peers finish disposing.
   */
  dispose(): Promise<void>
}

/**
 * Build the member Bearer authentication provider.
 * @param service - token lookup into the member directory.
 * @param connection - Peer factory bound to the plugin Context.
 * @returns provider implementing DSH's `AuthenticationProvider` shape.
 */
export function createMemberAuthenticationProvider(
  service: Pick<MatterAccessService, 'resolveToken'>,
  connection: MemberPeerConnection,
): MemberAuthenticationProvider {
  const peers = new Map<string, PeerScope>()
  const provider: MemberAuthenticationProvider = {
    authenticate(request) {
      if (request.method !== 'POST') return undefined
      const pathname = pathnameOf(request.url)
      if (pathname === undefined || !MATTER_RPC_PATH_PATTERN.test(pathname)) return undefined
      const token = bearerTokenOf(request.headers)
      if (token === undefined || !MEMBER_TOKEN_PATTERN.test(token)) return undefined
      const lookup = service.resolveToken(token)
      if (lookup === undefined) return undefined
      const { memberId, member } = lookup
      if (member === undefined || member.revokedAt !== undefined) {
        void provider.disposePeer(memberId)
        return undefined
      }
      const cached = peers.get(memberId)
      if (cached !== undefined && !cached.signal.aborted) return cached
      const peer = connection.createPeer({ principal: { kind: 'member', id: memberId } })
      peers.set(memberId, peer)
      return peer
    },
    disposePeer(memberId) {
      const peer = peers.get(memberId)
      if (peer === undefined) return
      peers.delete(memberId)
      return peer.dispose()
    },
    async dispose() {
      const disposals = [...peers.values()].map(peer => peer.dispose())
      peers.clear()
      await Promise.all(disposals)
    },
  }
  return provider
}

function pathnameOf(url: string | undefined): string | undefined {
  if (url === undefined || url === '') return undefined
  try {
    return new URL(url, 'http://dsh.invalid').pathname
  } catch (_error) {
    // A malformed URL cannot identify a Matter RPC endpoint.
    return undefined
  }
}

function bearerTokenOf(headers: MemberAuthRequest['headers']): string | undefined {
  const value = headers instanceof Headers ? headers.get('authorization') ?? undefined : recordHeader(headers)
  if (value === undefined) return undefined
  const match = /^Bearer +(\S+)$/.exec(value.trim())
  return match === null ? undefined : match[1]
}

function recordHeader(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): string | undefined {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')
  if (entry === undefined) return undefined
  const value = entry[1]
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.length === 1) return value[0]
  return undefined
}
