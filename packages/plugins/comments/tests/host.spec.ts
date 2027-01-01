import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { apply, inject, name } from '../src/host.ts'
import { CommentRemoteService } from '../src/remote.ts'
import { CommentService } from '../src/service.ts'
import { itemLookupOf } from './helpers.ts'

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

const ITEMS = ['ITM-1']

describe('matter-plugin-comments host plugin', () => {
  it('mounts CommentService and the matterComments Remote service with defaults', async () => {
    const ctx = new Context()
    ctx.provide('item', itemLookupOf(ITEMS))
    expect(name).toBe('matter-plugin-comments')
    expect(inject).toEqual(['item'])

    apply(ctx)

    const service = ctx.get('matterComments') as CommentService | undefined
    const remote = ctx.reflect.get('matterCommentsRemote') as CommentRemoteService | undefined
    expect(service).toBeInstanceOf(CommentService)
    expect(remote).toBeInstanceOf(CommentRemoteService)
    expect(ctx.get('matterComments')).toBe(service)
    expect(await remote?.list()).toEqual({ comments: [] })
    const created = await remote?.add('ITM-1', { body: 'host comment' })
    expect(created).toMatchObject({ id: 'CMT-1', itemId: 'ITM-1', author: 'user:owner' })
    expect(await remote?.events()).toMatchObject({ events: [{ seq: 1 }] })

    await ctx.fiber.dispose()
    expect(ctx.reflect.get('matterComments')).toBeUndefined()
    expect(ctx.reflect.get('matterCommentsRemote')).toBeUndefined()
  })

  it('uses the configured clock for comment and event timestamps', async () => {
    const ctx = new Context()
    ctx.provide('item', itemLookupOf(ITEMS))
    apply(ctx, { now: () => 4_242 })
    const service = ctx.get('matterComments') as CommentService
    const created = service.add('ITM-1', { body: 'Timed' }, 'user:owner')
    expect(created.createdAt).toBe(4_242)
    expect(service.events().events[0]?.payload.at).toBe(4_242)
    await ctx.fiber.dispose()
  })

  it('registers member actions when matterAccess is present and revokes on dispose', async () => {
    const ctx = new Context()
    ctx.provide('item', itemLookupOf(ITEMS))
    const log: AccessLog = { registered: [], disposals: 0 }
    ctx.provide('matterAccess', fakeAccess(log))

    apply(ctx)
    await vi.waitFor(() => { expect(log.registered).toHaveLength(1) })
    expect(log.registered[0]).toEqual([
      'matterComments/add',
      'matterComments/list',
      'matterComments/events',
    ])
    expect(log.disposals).toBe(0)

    await ctx.fiber.dispose()
    expect(log.disposals).toBe(1)
  })

  it('keeps owner-only comments working without matterAccess and registers when it appears', async () => {
    const ctx = new Context()
    ctx.provide('item', itemLookupOf(ITEMS))
    const log: AccessLog = { registered: [], disposals: 0 }
    apply(ctx)
    const remote = ctx.reflect.get('matterCommentsRemote') as CommentRemoteService
    expect(await remote.add('ITM-1', { body: 'Owner Only' })).toMatchObject({
      id: 'CMT-1',
      author: 'user:owner',
    })
    expect(log.registered).toEqual([])

    ctx.provide('matterAccess', fakeAccess(log))
    await vi.waitFor(() => { expect(log.registered).toHaveLength(1) })
    expect(log.registered[0]).toEqual([
      'matterComments/add',
      'matterComments/list',
      'matterComments/events',
    ])

    await ctx.fiber.dispose()
    expect(log.disposals).toBe(1)
  })
})
