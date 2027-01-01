import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import { TeamError } from '../src/errors.ts'
import { TeamRemoteService, UnknownPrincipalError, resolveCaller } from '../src/remote.ts'
import type { CreateTeamRequest } from '../src/types.ts'
import { createTeamService, invocationOf } from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly remote: TeamRemoteService
  readonly service: ReturnType<typeof createTeamService>['service']
}

function createHost(): TestHost {
  const ctx = new Context()
  const { service } = createTeamService()
  const remote = new TeamRemoteService(ctx, { teams: service, resolveCaller })
  return { ctx, remote, service }
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): TeamRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterTeamsRemote') as TeamRemoteService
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

describe('TeamRemoteService', () => {
  it('registers the matterTeams namespace and runs five-method round trips', async () => {
    const host = createHost()
    expect(host.ctx.reflect.get('matterTeamsRemote')).toBeInstanceOf(TeamRemoteService)

    const created = await host.remote.createTeam({ name: 'Core', description: 'Main team' })
    expect(created).toEqual({
      id: 'TEAM-1',
      name: 'Core',
      description: 'Main team',
      owner: 'user:owner',
      members: [],
      createdAt: created.createdAt,
      updatedAt: created.createdAt,
    })
    expect(await host.remote.getTeam('TEAM-1')).toEqual(created)
    expect(await host.remote.getTeam('TEAM-404')).toBeNull()
    expect(await host.remote.getTeam('bad-id')).toBeNull()
    expect(await host.remote.listTeams()).toEqual([created])

    const added = await host.remote.addMember('TEAM-1', { actor: 'user:alice' })
    expect(added.members).toEqual(['user:alice'])
    const duplicate = await host.remote.addMember('TEAM-1', { actor: 'user:alice' })
    expect(duplicate).toEqual(added)
    const removed = await host.remote.removeMember('TEAM-1', { actor: 'user:alice' })
    expect(removed.members).toEqual([])
    const absent = await host.remote.removeMember('TEAM-1', { actor: 'user:alice' })
    expect(absent).toEqual(removed)

    const listed = await host.remote.listTeams()
    expect(JSON.parse(JSON.stringify(listed))).toEqual(listed)
  })

  it('maps team errors onto RemoteError and passes other errors through', async () => {
    const host = createHost()
    const invalid = await remoteFailure(host.remote.createTeam({ name: '  ' }))
    expect(invalid.code).toBe('team/invalid')
    expect(invalid.details).toEqual({ field: 'name', reason: 'name must be a non-empty string' })

    await host.remote.createTeam({ name: 'Core' })
    const conflict = await remoteFailure(host.remote.createTeam({ name: 'Core' }))
    expect(conflict.code).toBe('team/conflict')
    expect(conflict.details).toEqual({ name: 'Core' })

    const missing = await remoteFailure(host.remote.addMember('TEAM-404', { actor: 'user:alice' }))
    expect(missing.code).toBe('team/not-found')
    expect(missing.details).toEqual({ teamId: 'TEAM-404' })

    const badActor = await remoteFailure(host.remote.removeMember('TEAM-1', { actor: 'bad' }))
    expect(badActor.code).toBe('team/invalid')
    expect(badActor.details).toEqual({
      field: 'actor',
      reason: 'actor must match ^(?:user|bot):[A-Za-z0-9._-]+$',
    })

    const broken = new TeamRemoteService(new Context(), {
      teams: {
        createTeam: () => {
          throw new Error('unexpected failure')
        },
      } as never,
      resolveCaller,
    })
    await expect(broken.createTeam({ name: 'Core' })).rejects.toThrow('unexpected failure')
  })

  it('derives actors from the invocation and ignores forged caller actor fields', async () => {
    const host = createHost()

    expect(resolveCaller(undefined)).toBe('user:owner')
    expect(resolveCaller(invocationOf({ kind: 'owner' }))).toBe('user:owner')
    expect(resolveCaller(invocationOf({ kind: 'member', id: 'MEM-1' }))).toBe('user:MEM-1')
    expect(resolveCaller(invocationOf({ kind: 'bot', id: 'BOT-7' }))).toBe('bot:BOT-7')

    const missingId = invocationOf({ kind: 'member' })
    expect(() => resolveCaller(missingId)).toThrow(UnknownPrincipalError)
    const emptyId = invocationOf({ kind: 'member', id: '' })
    expect(() => resolveCaller(emptyId)).toThrow(UnknownPrincipalError)
    const mystery = invocationOf({ kind: 'mystery' })
    try {
      resolveCaller(mystery)
      throw new Error('expected UnknownPrincipalError')
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownPrincipalError)
      const unknown = error as UnknownPrincipalError
      expect(unknown.code).toBe('identity/unknown-principal')
      expect(unknown.principalKind).toBe('mystery')
      expect(unknown.name).toBe('UnknownPrincipalError')
    }

    const memberRemote = scoped(host, { kind: 'member', id: 'MEM-1' })
    await memberRemote.createTeam({ name: 'Member Team' })
    expect(host.service.listTeams().map(team => team.name)).toEqual(['Member Team'])
    expect(await scoped(host, { kind: 'bot', id: 'BOT-1' }).listTeams()).toHaveLength(1)
    expect(await scoped(host, { kind: 'owner' }).getTeam('TEAM-1')).not.toBeNull()

    const forged: CreateTeamRequest & { readonly actor: string; readonly owner: string } = {
      name: 'Forged',
      actor: 'user:fake',
      owner: 'user:fake',
    }
    const created = await host.remote.createTeam(forged)
    expect(created.owner).toBe('user:owner')

    const mysteryRemote = scoped(host, { kind: 'mystery' })
    const thrown = await mysteryRemote.listTeams().then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(thrown).toBeInstanceOf(UnknownPrincipalError)

    const failingActor = new TeamRemoteService(new Context(), {
      teams: host.service,
      resolveCaller: () => {
        throw new TeamError('team/invalid', { field: 'actor', reason: 'bad' })
      },
    })
    const mapped = await remoteFailure(failingActor.listTeams())
    expect(mapped.code).toBe('team/invalid')
  })
})
