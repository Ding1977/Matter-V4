import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import { apply as applyHost } from '../src/host.ts'
import { resolveCaller, type MemberPrincipal } from '../src/members.ts'
import { MEMBER_READONLY_ACTIONS } from '../src/service.ts'
import type { CreateMemberRequest, RevokeMemberRequest } from '../src/types.ts'
import {
  authenticateThrough,
  authRequest,
  createFakeAuthentication,
  createFakeConnection,
  createFakeRemoteAccess,
  invocationOf,
  type FakeAccessDecision,
  type FakeAuthentication,
  type FakeConnection,
  type FakeRemoteAccess,
} from './helpers.ts'
import type { AccessRemoteService } from '../src/remote.ts'
import type { MatterAccessService } from '../src/service.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'remote-access/denied': { readonly action: string; readonly reason: string }
  }
}

type Handler = (args: Record<string, unknown>, invocation: RemoteInvocation) => unknown

interface GatewayHarness {
  readonly ctx: Context
  readonly connection: FakeConnection
  readonly authentication: FakeAuthentication
  readonly remoteAccess: FakeRemoteAccess
  readonly access: MatterAccessService
  readonly handlers: Map<string, Handler>
  readonly decideCalls: { count: number }
  gateway(
    namespace: string,
    method: string,
    args: Record<string, unknown>,
    principal: { readonly kind: string; readonly id?: string },
  ): Promise<unknown>
  ownerCall(namespace: string, method: string, args?: Record<string, unknown>): Promise<unknown>
}

function createHarness(options: { mountAccess?: boolean } = {}): GatewayHarness {
  const ctx = new Context()
  const connection = createFakeConnection()
  const authentication = createFakeAuthentication()
  const remoteAccess = createFakeRemoteAccess()
  const handlers = new Map<string, Handler>()
  const decideCalls = { count: 0 }
  const wrappedRemoteAccess: FakeRemoteAccess = {
    ...remoteAccess,
    decide: (request) => {
      decideCalls.count += 1
      return remoteAccess.decide(request)
    },
  }
  ctx.provide('connection', connection)
  ctx.provide('connection:authentication', authentication)
  ctx.provide('remoteAccess', wrappedRemoteAccess)
  if (options.mountAccess !== false) applyHost(ctx)
  const access = ctx.get('matterAccess') as MatterAccessService

  const handlerInvocation = (principal: { readonly kind: string; readonly id?: string }, namespace: string, method: string, args: Record<string, unknown>): RemoteInvocation =>
    invocationOf(principal, { namespace, method, args })

  const harness: GatewayHarness = {
    ctx,
    connection,
    authentication,
    remoteAccess: wrappedRemoteAccess,
    access,
    handlers,
    decideCalls,
    async gateway(namespace, method, args, principal) {
      const action = `${namespace}/${method}`
      if (principal.kind !== 'owner') {
        const decision = wrappedRemoteAccess.decide({
          principal,
          action,
          resources: [{ kind: 'global' }],
          args,
        })
        if (decision.kind === 'deny') {
          throw new RemoteError('remote-access/denied', `remote access: ${action}: access denied (${decision.reason})`, {
            action,
            reason: decision.reason,
          })
        }
      }
      if (namespace === 'matterAccess') {
        const scoped = ctx
          .extend({ invocation: handlerInvocation(principal, namespace, method, args) })
          .get('matterAccessRemote') as AccessRemoteService
        switch (method) {
          case 'createMember':
            return scoped.createMember(args.request as CreateMemberRequest)
          case 'getMember':
            return scoped.getMember(args.memberId as string)
          case 'listMembers':
            return scoped.listMembers()
          case 'revokeMember':
            return scoped.revokeMember(args.request as RevokeMemberRequest)
          case 'whoami':
            return scoped.whoami()
          default:
            throw new Error(`unexpected matterAccess method ${method}`)
        }
      }
      const handler = handlers.get(action)
      if (handler === undefined) throw new Error(`gateway/unknown-method: ${action}`)
      return handler(args, handlerInvocation(principal, namespace, method, args))
    },
    ownerCall(namespace, method, args = {}) {
      return harness.gateway(namespace, method, args, { kind: 'owner' })
    },
  }
  return harness
}

function denyReason(error: unknown): { action: string; reason: string; code: string } {
  expect(error).toBeInstanceOf(RemoteError)
  const remote = error as RemoteError
  return {
    action: String((remote.details as { action?: unknown }).action),
    reason: String((remote.details as { reason?: unknown }).reason),
    code: remote.code,
  }
}

async function denied(promise: Promise<unknown>): Promise<{ action: string; reason: string; code: string }> {
  try {
    await promise
  } catch (error) {
    return denyReason(error)
  }
  throw new Error('expected remote-access/denied')
}

function fakeRouter(
  harness: GatewayHarness,
  receiptToken: string,
): {
  callbackStatus(token: string): Promise<number>
  rpcStatus(token: string, method: string, pathname: string): Promise<number>
} {
  return {
    async callbackStatus(token: string): Promise<number> {
      // Exact anonymous route bypasses the AuthenticationProvider and verifies its own token.
      const match = /^Bearer +(\S+)$/.exec(token.trim())
      if (match === null) return 401
      return match[1] === receiptToken ? 200 : 401
    },
    async rpcStatus(token: string, method: string, pathname: string): Promise<number> {
      const peer = authenticateThrough(
        harness.authentication,
        authRequest({ headers: { authorization: token }, method, url: pathname }),
      )
      if (peer === undefined) return 401
      if (peer.principal.kind !== 'owner') {
        const principal = peer.principal as MemberPrincipal
        const action = pathname.slice('/api/'.length)
        const decision: FakeAccessDecision = harness.remoteAccess.decide({
          principal,
          action,
          resources: [{ kind: 'global' }],
        })
        if (decision.kind === 'deny') return 403
      }
      return 200
    },
  }
}

describe('access plugin context integration', () => {
  it('keeps owner calls unchanged and lets the owner manage the member directory', async () => {
    const harness = createHarness()
    const created = await harness.ownerCall('matterAccess', 'createMember', { request: { name: 'Owner Created' } }) as {
      member: { id: string; name: string; createdAt: number }
      token: string
    }
    expect(created.member).toEqual({ id: 'MEM-1', name: 'Owner Created', createdAt: created.member.createdAt })
    expect(created.token).toMatch(/^mat_[A-Za-z0-9_-]{43}$/)
    expect(harness.decideCalls.count).toBe(0)
    expect(await harness.ownerCall('matterAccess', 'whoami')).toEqual({ actor: 'user:owner', kind: 'owner' })
    expect(await harness.ownerCall('matterAccess', 'getMember', { memberId: 'MEM-1' })).toEqual(created.member)
    expect(await harness.ownerCall('matterAccess', 'listMembers')).toEqual([created.member])
    harness.handlers.set('matterItems/update', () => ({ id: 'I-1', updated: true }))
    expect(await harness.ownerCall('matterItems', 'update', { id: 'I-1', request: {} })).toEqual({ id: 'I-1', updated: true })
    const revoked = await harness.ownerCall('matterAccess', 'revokeMember', { request: { memberId: 'MEM-1' } }) as {
      revokedAt?: number
    }
    expect(revoked.revokedAt).toBeTypeOf('number')
    await harness.ctx.fiber.dispose()
  })

  it('allows fixed read-only member actions and denies writes and management actions', async () => {
    const harness = createHarness()
    const created = await harness.ownerCall('matterAccess', 'createMember', { request: { name: 'Alice' } }) as {
      member: { id: string }
      token: string
    }
    const peer = authenticateThrough(harness.authentication, authRequest({
      headers: { authorization: `Bearer ${created.token}` },
      method: 'POST',
      url: '/api/matterAccess/whoami',
    }))
    expect(peer?.principal).toEqual({ kind: 'member', id: 'MEM-1' })
    const principal = peer!.principal as MemberPrincipal
    expect(principal).toEqual({ kind: 'member', id: 'MEM-1' })

    for (const action of MEMBER_READONLY_ACTIONS) {
      const [namespace, method] = action.split('/')
      if (namespace === 'matterAccess' && method === 'whoami') {
        expect(await harness.gateway('matterAccess', 'whoami', {}, principal)).toEqual({
          actor: 'user:MEM-1',
          kind: 'member',
          id: 'MEM-1',
        })
        continue
      }
      harness.handlers.set(action, () => ({ allowed: action }))
      expect(await harness.gateway(namespace, method, {}, principal)).toEqual({ allowed: action })
    }

    harness.handlers.set('matterItems/update', () => ({ shouldNotRun: true }))
    const forbidden = [
      ['matterItems', 'create'],
      ['matterItems', 'update'],
      ['matterItems', 'attach'],
      ['matterItems', 'detach'],
      ['matterItems', 'setFields'],
      ['matterItems', 'answer'],
      ['matterBots', 'createBot'],
      ['matterExternal', 'dispatch'],
      ['matterAccess', 'createMember'],
      ['matterAccess', 'getMember'],
      ['matterAccess', 'listMembers'],
      ['matterAccess', 'revokeMember'],
      ['matterNotifications', 'list'],
      ['matterIntegrations', 'listLinks'],
      ['matterComments', 'add'],
      ['matterTeams', 'createTeam'],
    ] as const
    for (const [namespace, method] of forbidden) {
      const deny = await denied(harness.gateway(namespace, method, { request: { name: 'x' }, memberId: 'MEM-1' }, principal))
      expect(deny).toEqual({
        code: 'remote-access/denied',
        action: `${namespace}/${method}`,
        reason: 'no-allow',
      })
    }
    await harness.ctx.fiber.dispose()
  })

  it('allows plugin actions registered through the service and revokes them on dispose', async () => {
    const harness = createHarness()
    const created = await harness.ownerCall('matterAccess', 'createMember', { request: { name: 'Alice' } }) as {
      member: { id: string }
      token: string
    }
    const peer = authenticateThrough(harness.authentication, authRequest({
      headers: { authorization: `Bearer ${created.token}` },
      method: 'POST',
      url: '/api/matterComments/add',
    }))
    const principal = peer!.principal as MemberPrincipal
    harness.handlers.set('matterComments/add', (args, invocation) => ({
      id: 'CMT-1',
      itemId: args.itemId,
      author: resolveCaller(invocation),
    }))
    harness.handlers.set('matterComments/list', () => ({ comments: [] }))
    harness.handlers.set('matterComments/events', () => ({ events: [] }))

    expect(await denied(harness.gateway('matterComments', 'add', { itemId: 'I-1', request: { body: 'Hi' } }, principal))).toMatchObject({
      action: 'matterComments/add',
      reason: 'no-allow',
    })

    harness.remoteAccess.invalidated.length = 0
    const disposeActions = harness.access.registerMemberActions([
      'matterComments/add',
      'matterComments/list',
      'matterComments/events',
    ])
    expect(harness.remoteAccess.invalidated).toEqual([undefined])
    expect(await harness.gateway('matterComments', 'add', { itemId: 'I-1', request: { body: 'Hi' } }, principal)).toEqual({
      id: 'CMT-1',
      itemId: 'I-1',
      author: 'user:MEM-1',
    })
    expect(await harness.gateway('matterComments', 'list', { request: {} }, principal)).toEqual({ comments: [] })
    expect(await harness.gateway('matterComments', 'events', { request: {} }, principal)).toEqual({ events: [] })

    disposeActions()
    expect(harness.remoteAccess.invalidated).toHaveLength(2)
    expect(await denied(harness.gateway('matterComments', 'add', { itemId: 'I-1', request: { body: 'Hi' } }, principal))).toMatchObject({
      action: 'matterComments/add',
      reason: 'no-allow',
    })
    await harness.ctx.fiber.dispose()
  })

  it('denies member actions when no member policy exists', async () => {
    const harness = createHarness({ mountAccess: false })
    const principal = { kind: 'member', id: 'MEM-1' }
    expect(harness.remoteAccess.policies.size).toBe(0)
    const deny = await denied(harness.gateway('matterAccess', 'whoami', {}, principal))
    expect(deny).toEqual({ code: 'remote-access/denied', action: 'matterAccess/whoami', reason: 'no-allow' })
  })

  it('revokes a member peer, denies the revoked principal, and explains missing members', async () => {
    const harness = createHarness()
    const created = await harness.ownerCall('matterAccess', 'createMember', { request: { name: 'Alice' } }) as {
      member: { id: string }
      token: string
    }
    const request = authRequest({
      headers: { authorization: `Bearer ${created.token}` },
      method: 'POST',
      url: '/api/matterItems/list',
    })
    const peer = authenticateThrough(harness.authentication, request)
    expect(peer).toBeDefined()
    const principal = peer!.principal as MemberPrincipal
    harness.handlers.set('matterItems/list', () => ({ items: [] }))
    expect(await harness.gateway('matterItems', 'list', {}, principal)).toEqual({ items: [] })

    harness.remoteAccess.invalidated.length = 0
    await harness.ownerCall('matterAccess', 'revokeMember', { request: { memberId: 'MEM-1' } })
    expect(harness.connection.created[0].disposeCalls).toBe(1)
    expect(harness.remoteAccess.invalidated).toContainEqual({ kind: 'member', id: 'MEM-1' })
    expect(authenticateThrough(harness.authentication, request)).toBeUndefined()

    const revokedDeny = await denied(harness.gateway('matterAccess', 'whoami', {}, principal))
    expect(revokedDeny).toEqual({
      code: 'remote-access/denied',
      action: 'matterAccess/whoami',
      reason: 'member-revoked',
    })
    const missingDeny = await denied(harness.gateway('matterAccess', 'whoami', {}, { kind: 'member', id: 'MEM-404' }))
    expect(missingDeny).toEqual({
      code: 'remote-access/denied',
      action: 'matterAccess/whoami',
      reason: 'member-not-found',
    })
    await harness.ctx.fiber.dispose()
  })

  it('keeps the M5 anonymous callback route and receipt tokens separate from member RPC authentication', async () => {
    const harness = createHarness()
    const created = await harness.ownerCall('matterAccess', 'createMember', { request: { name: 'Alice' } }) as {
      member: { id: string }
      token: string
    }
    const receiptToken = 'external-receipt-token-example'
    const router = fakeRouter(harness, receiptToken)
    const callbackPath = '/api/matterExternal/callback'

    expect(await router.callbackStatus(`Bearer ${created.token}`)).toBe(401)
    expect(await router.callbackStatus(`Bearer ${receiptToken}`)).toBe(200)
    expect(await router.callbackStatus('Bearer ')).toBe(401)
    expect(await router.callbackStatus(`Bearer ${receiptToken} extra`)).toBe(401)
    expect(harness.connection.created).toEqual([])

    // A receipt token cannot authenticate to the member Provider on Matter RPC.
    expect(await router.rpcStatus(`Bearer ${receiptToken}`, 'POST', '/api/matterItems/list')).toBe(401)
    // SSE GET with a valid member token is rejected by the Provider.
    expect(await router.rpcStatus(`Bearer ${created.token}`, 'GET', '/api/v1/events')).toBe(401)
    // A member token reaches the member Provider on a Matter RPC POST.
    expect(harness.connection.created).toHaveLength(0)
    expect(await router.rpcStatus(`Bearer ${created.token}`, 'POST', '/api/matterAccess/whoami')).toBe(200)
    expect(harness.connection.created).toHaveLength(1)
    // Non-Matter namespaces with a valid member token are not claimed.
    expect(await router.rpcStatus(`Bearer ${created.token}`, 'POST', '/api/session/list')).toBe(401)
    await harness.ctx.fiber.dispose()
  })

  it('cleans up provider, policy, Peers, and service on unload', async () => {
    const harness = createHarness()
    const created = await harness.ownerCall('matterAccess', 'createMember', { request: { name: 'Alice' } }) as {
      member: { id: string }
      token: string
    }
    const request = authRequest({
      headers: { authorization: `Bearer ${created.token}` },
      method: 'POST',
      url: '/api/matterItems/list',
    })
    expect(authenticateThrough(harness.authentication, request)).toBeDefined()
    expect(harness.remoteAccess.policies.has('member')).toBe(true)
    expect(harness.authentication.providers).toHaveLength(1)

    await harness.ctx.fiber.dispose()
    expect(harness.authentication.providers).toEqual([])
    expect(harness.remoteAccess.policies.has('member')).toBe(false)
    expect(harness.connection.created[0].disposeCalls).toBe(1)
    expect(harness.ctx.reflect.get('matterAccess')).toBeUndefined()
    expect(harness.ctx.reflect.get('matterAccessRemote')).toBeUndefined()
    const deny = await denied(harness.gateway('matterAccess', 'whoami', {}, { kind: 'member', id: 'MEM-1' }))
    expect(deny.reason).toBe('no-allow')
  })
})
