import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { apply, inject, name } from '../src/host.ts'
import { TeamRemoteService } from '../src/remote.ts'
import { TeamService } from '../src/service.ts'

interface AccessLog {
  readonly registered: (readonly string[])[]
  disposals: number
}

function fakeAccess(log: AccessLog): { registerMemberActions(actions: readonly string[]): () => void } {
  return {
    registerMemberActions(actions) {
      log.registered.push(actions)
      return () => {
        log.disposals += 1
      }
    },
  }
}

describe('matter-plugin-team host plugin', () => {
  it('mounts TeamService and the matterTeams Remote service with defaults', async () => {
    const ctx = new Context()
    expect(name).toBe('matter-plugin-team')
    expect(inject).toEqual([])

    apply(ctx)

    const service = ctx.get('matterTeams') as TeamService | undefined
    const remote = ctx.reflect.get('matterTeamsRemote') as TeamRemoteService | undefined
    expect(service).toBeInstanceOf(TeamService)
    expect(remote).toBeInstanceOf(TeamRemoteService)
    expect(ctx.get('matterTeams')).toBe(service)
    expect(await remote?.listTeams()).toEqual([])

    await ctx.fiber.dispose()
    expect(ctx.reflect.get('matterTeams')).toBeUndefined()
    expect(ctx.reflect.get('matterTeamsRemote')).toBeUndefined()
  })

  it('uses the configured clock for team timestamps', async () => {
    const ctx = new Context()
    apply(ctx, { now: () => 4_242 })
    const service = ctx.get('matterTeams') as TeamService
    const team = service.createTeam({ name: 'Timed' })
    expect(team.createdAt).toBe(4_242)
    expect(team.updatedAt).toBe(4_242)
    await ctx.fiber.dispose()
  })

  it('registers member read-only actions when matterAccess is present and revokes on dispose', async () => {
    const ctx = new Context()
    const log: AccessLog = { registered: [], disposals: 0 }
    ctx.provide('matterAccess', fakeAccess(log))

    apply(ctx)
    await vi.waitFor(() => { expect(log.registered).toHaveLength(1) })
    expect(log.registered[0]).toEqual(['matterTeams/getTeam', 'matterTeams/listTeams'])
    expect(log.disposals).toBe(0)

    await ctx.fiber.dispose()
    expect(log.disposals).toBe(1)
  })

  it('keeps owner-only behavior when matterAccess is absent and registers when it appears', async () => {
    const ctx = new Context()
    const log: AccessLog = { registered: [], disposals: 0 }
    apply(ctx)
    const remote = ctx.reflect.get('matterTeamsRemote') as TeamRemoteService
    expect(await remote.createTeam({ name: 'Owner Only' })).toMatchObject({ id: 'TEAM-1' })
    expect(log.registered).toEqual([])

    ctx.provide('matterAccess', fakeAccess(log))
    await vi.waitFor(() => { expect(log.registered).toHaveLength(1) })
    expect(log.registered[0]).toEqual(['matterTeams/getTeam', 'matterTeams/listTeams'])

    await ctx.fiber.dispose()
    expect(log.disposals).toBe(1)
  })
})
