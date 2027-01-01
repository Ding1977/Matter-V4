import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import { AccessError } from '../src/errors.ts'
import { UnknownPrincipalError, resolveCaller } from '../src/members.ts'
import { AccessRemoteService } from '../src/remote.ts'
import { MatterAccessService } from '../src/service.ts'
import { MemoryMemberStore } from '../src/store.ts'
import { createAccessService, invocationOf } from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly remote: AccessRemoteService
  readonly service: MatterAccessService
}

function createHost(): TestHost {
  const ctx = new Context()
  const { service } = createAccessService()
  const remote = new AccessRemoteService(ctx, { access: service, resolveCaller })
  return { ctx, remote, service }
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): AccessRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterAccessRemote') as AccessRemoteService
}

async function remoteFailure(promise: Promise<unknown>): Promise<RemoteError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    return error as RemoteError
  }
  throw new Error('expected the call to fail')
}

describe('AccessRemoteService', () => {
  it('registers the matterAccess namespace and runs five-method round trips', async () => {
    const host = createHost()
    expect(host.ctx.reflect.get('matterAccessRemote')).toBeInstanceOf(AccessRemoteService)

    const created = await host.remote.createMember({ name: 'Alice' })
    expect(created.member).toEqual({ id: 'MEM-1', name: 'Alice', createdAt: created.member.createdAt })
    expect(created.token).toMatch(/^mat_[A-Za-z0-9_-]{43}$/)
    expect(await host.remote.getMember('MEM-1')).toEqual(created.member)
    expect(await host.remote.getMember('MEM-404')).toBeNull()
    expect(await host.remote.getMember('bad-id')).toBeNull()
    expect(await host.remote.listMembers()).toEqual([created.member])

    const revoked = await host.remote.revokeMember({ memberId: 'MEM-1' })
    expect(revoked.revokedAt).toBeTypeOf('number')
    expect(await host.remote.getMember('MEM-1')).toEqual(revoked)
    expect(await host.remote.listMembers()).toEqual([revoked])
    expect(await host.remote.whoami()).toEqual({ actor: 'user:owner', kind: 'owner' })
    expect(await scoped(host, { kind: 'owner' }).whoami()).toEqual({ actor: 'user:owner', kind: 'owner' })
    expect(await scoped(host, { kind: 'member', id: 'MEM-1' }).whoami()).toEqual({
      actor: 'user:MEM-1',
      kind: 'member',
      id: 'MEM-1',
    })
    const listed = await host.remote.listMembers()
    expect(JSON.parse(JSON.stringify(listed))).toEqual(listed)
  })

  it('maps access errors onto RemoteError and passes other errors through', async () => {
    const host = createHost()
    const invalid = await remoteFailure(host.remote.createMember({ name: '  ' }))
    expect(invalid.code).toBe('access/invalid')
    expect(invalid.details).toEqual({ field: 'name', reason: 'name must be a non-empty string' })

    const missing = await remoteFailure(host.remote.revokeMember({ memberId: 'MEM-404' }))
    expect(missing.code).toBe('access/not-found')
    expect(missing.details).toEqual({ memberId: 'MEM-404' })

    const badId = await remoteFailure(host.remote.revokeMember({ memberId: '' }))
    expect(badId.code).toBe('access/invalid')

    const broken = new AccessRemoteService(new Context(), {
      access: {
        getMember: () => {
          throw new Error('unexpected failure')
        },
      } as never,
      resolveCaller,
    })
    await expect(broken.getMember('MEM-1')).rejects.toThrow('unexpected failure')

    const mappingResolver = new AccessRemoteService(new Context(), {
      access: host.service,
      resolveCaller: () => {
        throw new AccessError('access/invalid', { field: 'caller', reason: 'bad caller' })
      },
    })
    const mapped = await remoteFailure(mappingResolver.listMembers())
    expect(mapped.code).toBe('access/invalid')
    expect(mapped.details).toEqual({ field: 'caller', reason: 'bad caller' })
  })

  it('derives callers from invocation principals and ignores forged actor fields', async () => {
    const host = createHost()
    const forged = { name: 'Forged', actor: 'user:fake', owner: 'user:fake' } as { name: string }
    const created = await host.remote.createMember(forged)
    expect(created.member.id).toBe('MEM-1')
    expect(created.member.name).toBe('Forged')

    const mystery = scoped(host, { kind: 'mystery' })
    const thrown = await mystery.listMembers().then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(thrown).toBeInstanceOf(UnknownPrincipalError)
    const missingId = await scoped(host, { kind: 'member' }).whoami().then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(missingId).toBeInstanceOf(UnknownPrincipalError)
  })

  it('exposes the custom caller resolver on every method', async () => {
    const ctx = new Context()
    const { service } = createAccessService()
    const resolved: (RemoteInvocation | undefined)[] = []
    const remote = new AccessRemoteService(ctx, {
      access: service,
      resolveCaller: (invocation) => {
        resolved.push(invocation)
        return 'user:custom'
      },
    })
    await remote.createMember({ name: 'Alice' })
    await remote.getMember('MEM-1')
    await remote.listMembers()
    await remote.revokeMember({ memberId: 'MEM-1' })
    await remote.whoami()
    expect(resolved).toHaveLength(5)
  })
})
