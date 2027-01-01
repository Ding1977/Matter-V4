import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { apply, inject, name } from '../src/host.ts'
import { MATTER_RPC_PATH_PATTERN } from '../src/provider.ts'
import { AccessRemoteService } from '../src/remote.ts'
import { MatterAccessService } from '../src/service.ts'
import {
  authenticateThrough,
  authRequest,
  createFakeAuthentication,
  createFakeConnection,
  createFakeRemoteAccess,
  invocationOf,
} from './helpers.ts'

interface HostFixture {
  readonly ctx: Context
  readonly connection: ReturnType<typeof createFakeConnection>
  readonly authentication: ReturnType<typeof createFakeAuthentication>
  readonly remoteAccess: ReturnType<typeof createFakeRemoteAccess>
}

function setup(): HostFixture {
  const ctx = new Context()
  const connection = createFakeConnection()
  const authentication = createFakeAuthentication()
  const remoteAccess = createFakeRemoteAccess()
  ctx.provide('connection', connection)
  ctx.provide('connection:authentication', authentication)
  ctx.provide('remoteAccess', remoteAccess)
  return { ctx, connection, authentication, remoteAccess }
}

function scopedRemote(ctx: Context, principal: { readonly kind: string; readonly id?: string }): AccessRemoteService {
  return ctx.extend({ invocation: invocationOf(principal) }).get('matterAccessRemote') as AccessRemoteService
}

describe('matter-plugin-access host plugin', () => {
  it('mounts the service, Remote service, provider, and policy with defaults', async () => {
    const fixture = setup()
    expect(name).toBe('matter-plugin-access')
    expect(inject).toEqual(['connection', 'connection:authentication', 'remoteAccess'])
    expect(MATTER_RPC_PATH_PATTERN.test('/api/matterItems/list')).toBe(true)

    apply(fixture.ctx)

    const service = fixture.ctx.get('matterAccess') as MatterAccessService | undefined
    const remote = fixture.ctx.reflect.get('matterAccessRemote') as AccessRemoteService | undefined
    expect(service).toBeInstanceOf(MatterAccessService)
    expect(remote).toBeInstanceOf(AccessRemoteService)
    expect(fixture.ctx.get('matterAccess')).toBe(service)
    expect(fixture.authentication.providers).toHaveLength(1)
    expect(fixture.remoteAccess.policies.has('member')).toBe(true)
    expect(await remote?.listMembers()).toEqual([])
    await fixture.ctx.fiber.dispose()
    expect(fixture.ctx.reflect.get('matterAccess')).toBeUndefined()
    expect(fixture.ctx.reflect.get('matterAccessRemote')).toBeUndefined()
  })

  it('uses the configured clock for member timestamps', async () => {
    const fixture = setup()
    apply(fixture.ctx, { now: () => 4_242 })
    const service = fixture.ctx.get('matterAccess') as MatterAccessService
    const created = service.createMember({ name: 'Timed' })
    expect(created.member.createdAt).toBe(4_242)
    expect(service.revokeMember({ memberId: 'MEM-1' }).revokedAt).toBe(4_242)
    await fixture.ctx.fiber.dispose()
  })

  it('authenticates members, disposes cached Peers on revoke, and invalidates access', async () => {
    const fixture = setup()
    apply(fixture.ctx)
    const created = await scopedRemote(fixture.ctx, { kind: 'owner' }).createMember({ name: 'Alice' })
    const request = authRequest({
      headers: { authorization: `Bearer ${created.token}` },
      method: 'POST',
      url: '/api/matterAccess/whoami',
    })
    const peer = authenticateThrough(fixture.authentication, request)
    expect(peer?.principal).toEqual({ kind: 'member', id: 'MEM-1' })
    expect(fixture.connection.created).toHaveLength(1)
    expect(authenticateThrough(fixture.authentication, request)).toBe(peer)

    fixture.remoteAccess.invalidated.length = 0
    const revoked = await scopedRemote(fixture.ctx, { kind: 'owner' }).revokeMember({ memberId: 'MEM-1' })
    expect(revoked.revokedAt).toBeTypeOf('number')
    expect(fixture.connection.created[0].disposeCalls).toBe(1)
    expect(fixture.remoteAccess.invalidated).toContainEqual({ kind: 'member', id: 'MEM-1' })
    expect(authenticateThrough(fixture.authentication, request)).toBeUndefined()
    await fixture.ctx.fiber.dispose()
    expect(fixture.connection.created[0].disposeCalls).toBe(1)
  })

  it('invalidates access when member actions change and revokes on dispose', async () => {
    const fixture = setup()
    apply(fixture.ctx)
    const service = fixture.ctx.get('matterAccess') as MatterAccessService
    fixture.remoteAccess.invalidated.length = 0
    const dispose = service.registerMemberActions(['matterComments/add'])
    expect(fixture.remoteAccess.invalidated).toEqual([undefined])
    dispose()
    expect(fixture.remoteAccess.invalidated).toEqual([undefined, undefined])

    const created = await scopedRemote(fixture.ctx, { kind: 'owner' }).createMember({ name: 'Alice' })
    authenticateThrough(fixture.authentication, authRequest({
      headers: { authorization: `Bearer ${created.token}` },
      method: 'POST',
      url: '/api/matterItems/list',
    }))
    expect(fixture.connection.created).toHaveLength(1)
    expect(fixture.authentication.providers).toHaveLength(1)
    expect(fixture.remoteAccess.policies.has('member')).toBe(true)

    await fixture.ctx.fiber.dispose()
    expect(fixture.authentication.unregisterCalls.value).toBe(1)
    expect(fixture.authentication.providers).toEqual([])
    expect(fixture.remoteAccess.policies.has('member')).toBe(false)
    expect(fixture.connection.created[0].disposeCalls).toBe(1)
  })
})
