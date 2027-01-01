import { Context } from '@deepseek-ai/cordis'
import type { PeerScope, Principal, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type { Member } from '../src/members.ts'
import type { MemberAccessPolicy, MemberPolicyBinding, MemberPolicyRequest } from '../src/policy.ts'
import type { MemberAuthenticationRegistry } from '../src/host.ts'
import {
  createMemberAuthenticationProvider,
  type MemberAuthRequest,
  type MemberAuthenticationProvider,
  type MemberPeerConnection,
} from '../src/provider.ts'
import { MatterAccessService, type MatterAccessServiceOptions } from '../src/service.ts'
import { MemoryMemberStore } from '../src/store.ts'

/** Mutable test clock. */
export interface TestClock {
  value: number
  readonly read: () => number
}

/** Create a deterministic clock starting at `start`. */
export function createClock(start = 1_000): TestClock {
  const clock: TestClock = {
    value: start,
    read: () => clock.value,
  }
  return clock
}

/** Create a MatterAccessService with an isolated store and optional callbacks. */
export function createAccessService(options: {
  now?: () => number
  onActionsChanged?: () => void
  onMemberRevoked?: (member: Member) => void
  store?: MemoryMemberStore
} = {}): { service: MatterAccessService; store: MemoryMemberStore } {
  const store = options.store ?? new MemoryMemberStore()
  const service = new MatterAccessService({
    store,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.onActionsChanged === undefined ? {} : { onActionsChanged: options.onActionsChanged }),
    ...(options.onMemberRevoked === undefined ? {} : { onMemberRevoked: options.onMemberRevoked }),
  } satisfies MatterAccessServiceOptions)
  return { service, store }
}

/** Build a minimal RemoteInvocation with the given principal. */
export function invocationOf(
  principal: { readonly kind: string; readonly id?: string },
  request: { namespace?: string; method?: string; args?: Record<string, unknown> } = {},
): RemoteInvocation {
  const controller = new AbortController()
  const peer = {
    id: 'peer-1',
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none',
    dispose: () => Promise.resolve(),
  }
  return {
    request: {
      namespace: request.namespace ?? 'matterAccess',
      method: request.method ?? 'whoami',
      args: request.args ?? {},
    },
    service: 'matterAccessRemote',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

/** Create a fresh Cordis context. */
export function createContext(): Context {
  return new Context()
}

/** Fake Peer with observable disposal and abort signal. */
export interface FakePeer extends PeerScope {
  readonly disposeCalls: number
}

/** Create one fake Peer for the given principal. */
export function createFakePeer(principal: Principal, id = 'peer-1'): FakePeer {
  const controller = new AbortController()
  let disposeCalls = 0
  const peer = {
    id,
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none' as const,
    get disposeCalls() {
      return disposeCalls
    },
    dispose: () => {
      disposeCalls += 1
      controller.abort(new Error('Peer disposed'))
      return Promise.resolve()
    },
  }
  return peer as unknown as FakePeer
}

/** Fake connection implementing the Peer factory slice. */
export interface FakeConnection extends MemberPeerConnection {
  readonly created: FakePeer[]
}

/** Create a fake connection that records every Peer it creates. */
export function createFakeConnection(): FakeConnection {
  const created: FakePeer[] = []
  return {
    created,
    createPeer(options) {
      const peer = createFakePeer(options.principal, `peer-${String(created.length + 1)}`)
      created.push(peer)
      return peer
    },
  }
}

/** Fake authentication registry with observable disposal. */
export interface FakeAuthentication extends MemberAuthenticationRegistry {
  readonly providers: MemberAuthenticationProvider[]
  readonly unregisterCalls: { value: number }
}

/** Create a fake authentication registry that verifies through registered providers. */
export function createFakeAuthentication(): FakeAuthentication {
  const providers: MemberAuthenticationProvider[] = []
  const unregisterCalls = { value: 0 }
  return {
    providers,
    unregisterCalls,
    register(provider) {
      providers.push(provider)
      return () => {
        unregisterCalls.value += 1
        const index = providers.indexOf(provider)
        if (index >= 0) providers.splice(index, 1)
      }
    },
  }
}

/** Authenticate one request through the first registered fake provider. */
export function authenticateThrough(
  authentication: FakeAuthentication,
  request: MemberAuthRequest,
): PeerScope | undefined {
  for (const provider of authentication.providers) {
    const peer = provider.authenticate(request)
    if (peer !== undefined) return peer
  }
  return undefined
}

/** Request factory for provider tests. */
export function authRequest(overrides: Partial<MemberAuthRequest> = {}): MemberAuthRequest {
  return {
    headers: { authorization: 'Bearer mat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    method: 'POST',
    url: '/api/matterItems/list',
    ...overrides,
  }
}

/** Fake remoteAccess service implementing policy registration, decision, and invalidation. */
export interface FakeRemoteAccess {
  readonly policies: Map<string, MemberAccessPolicy>
  readonly invalidated: ({ readonly kind: string; readonly id?: string } | undefined)[]
  registerPolicy(kind: 'member', policy: MemberAccessPolicy): () => void
  invalidate(principal?: { readonly kind: 'member'; readonly id: string }): void
  decide(request: FakeAccessRequest): FakeAccessDecision
}

/** Decision request accepted by {@link FakeRemoteAccess.decide}. */
export interface FakeAccessRequest {
  readonly principal: { readonly kind: string; readonly id?: string }
  readonly action: string
  readonly resources: readonly { readonly kind: string; readonly id?: string }[]
  readonly args?: Record<string, unknown>
}

/** Decision result returned by {@link FakeRemoteAccess.decide}. */
export type FakeAccessDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly reason: string }

/** Create a fake remoteAccess service mirroring DSH policy decisions. */
export function createFakeRemoteAccess(): FakeRemoteAccess {
  const policies = new Map<string, MemberAccessPolicy>()
  const invalidated: ({ readonly kind: string; readonly id?: string } | undefined)[] = []
  return {
    policies,
    invalidated,
    registerPolicy(kind, policy) {
      if (policies.has(kind)) throw new Error(`policy for ${kind} already registered`)
      policies.set(kind, policy)
      invalidated.push(undefined)
      return () => {
        policies.delete(kind)
        invalidated.push(undefined)
      }
    },
    invalidate(principal) {
      invalidated.push(principal)
    },
    decide(request) {
      if (request.principal.kind === 'owner' || request.action === 'remoteAccess/follow') {
        return { kind: 'allow' }
      }
      const policy = policies.get(request.principal.kind)
      if (policy === undefined) return { kind: 'deny', reason: 'no-allow' }
      let bindings: readonly MemberPolicyBinding[]
      try {
        bindings = policy.bindings(request.principal as { readonly kind: 'member'; readonly id: string })
      } catch {
        return { kind: 'deny', reason: 'policy-failed' }
      }
      for (const resource of request.resources) {
        let allowed = false
        for (const binding of bindings) {
          if (binding.resource.kind !== resource.kind) continue
          if (!binding.role.actions.includes(request.action)) continue
          allowed = true
          break
        }
        if (allowed) continue
        const explainRequest: MemberPolicyRequest = {
          principal: request.principal as { readonly kind: 'member'; readonly id: string },
          action: request.action,
          resources: request.resources,
          ...(request.args === undefined ? {} : { args: request.args }),
        }
        const reason = policy.explain(explainRequest)
        return { kind: 'deny', reason: reason ?? 'no-allow' }
      }
      return { kind: 'allow' }
    },
  }
}

/** Build a provider with a fake connection around the given service. */
export function createTestProvider(service: MatterAccessService): {
  provider: MemberAuthenticationProvider
  connection: FakeConnection
} {
  const connection = createFakeConnection()
  return { provider: createMemberAuthenticationProvider(service, connection), connection }
}
