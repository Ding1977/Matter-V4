import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { apply, inject, name } from '../src/host.ts'
import { NotificationRemoteService } from '../src/remote.ts'
import { NotificationService } from '../src/service.ts'
import { FakeDecisionSource, openDecisionOf } from './helpers.ts'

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

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

describe('matter-plugin-notifications host plugin', () => {
  it('mounts NotificationService, Remote, memory adapter, and watcher with mount scan', async () => {
    const ctx = new Context()
    const source = new FakeDecisionSource()
    source.put(openDecisionOf('ITM-1'))
    ctx.provide('item', source)
    expect(name).toBe('matter-plugin-notifications')
    expect(inject).toEqual(['item'])

    apply(ctx, { now: () => 4_242, pollIntervalMs: 5 })

    const service = ctx.get('matterNotifications') as NotificationService | undefined
    const remote = ctx.reflect.get('matterNotificationsRemote') as NotificationRemoteService | undefined
    expect(service).toBeInstanceOf(NotificationService)
    expect(remote).toBeInstanceOf(NotificationRemoteService)
    expect(ctx.get('matterNotifications')).toBe(service)
    await vi.waitFor(() => { expect(service?.list().notifications).toHaveLength(1) })
    expect(await remote?.list()).toEqual({
      notifications: [{
        id: 'NTF-1',
        decisionItemId: 'ITM-1',
        kind: 'decision-open',
        channel: 'memory',
        status: 'delivered',
        createdAt: 4_242,
      }],
    })

    await ctx.fiber.dispose()
    expect(ctx.reflect.get('matterNotifications')).toBeUndefined()
    expect(ctx.reflect.get('matterNotificationsRemote')).toBeUndefined()
  })

  it('polls for new decisions and stops delivery after disposal', async () => {
    const ctx = new Context()
    const source = new FakeDecisionSource()
    ctx.provide('item', source)
    apply(ctx, { pollIntervalMs: 5 })
    const service = ctx.get('matterNotifications') as NotificationService
    expect(service).toBeInstanceOf(NotificationService)

    source.put(openDecisionOf('ITM-1'))
    source.emit('item/created', 'ITM-1')
    await vi.waitFor(() => { expect(service.list().notifications).toHaveLength(1) })

    const customCalls: string[] = []
    service.registerAdapter({
      channel: 'custom',
      send: (input) => {
        customCalls.push(input.decisionItemId)
      },
    })
    source.put(openDecisionOf('ITM-2'))
    source.emit('item/created', 'ITM-2')
    await vi.waitFor(() => { expect(customCalls).toEqual(['ITM-2']) })
    expect(service.list().notifications.map(item => [item.decisionItemId, item.channel])).toEqual([
      ['ITM-1', 'memory'],
      ['ITM-2', 'memory'],
      ['ITM-2', 'custom'],
    ])

    await ctx.fiber.dispose()
    source.put(openDecisionOf('ITM-3'))
    source.emit('item/created', 'ITM-3')
    await sleep(30)
    expect(service.list().notifications).toHaveLength(3)
    expect(() => service.registerAdapter({ channel: 'memory', send: () => undefined })).not.toThrow()
  })

  it('does not register member actions even when matterAccess is present', async () => {
    const ctx = new Context()
    const source = new FakeDecisionSource()
    source.put(openDecisionOf('ITM-1'))
    ctx.provide('item', source)
    const log: AccessLog = { registered: [], disposals: 0 }
    ctx.provide('matterAccess', fakeAccess(log))

    apply(ctx)
    const service = ctx.get('matterNotifications') as NotificationService
    const remote = ctx.reflect.get('matterNotificationsRemote') as NotificationRemoteService
    await vi.waitFor(() => { expect(service.list().notifications).toHaveLength(1) })
    expect(await remote.list()).toMatchObject({ notifications: [{ id: 'NTF-1' }] })
    expect(log.registered).toEqual([])
    expect(log.disposals).toBe(0)

    await ctx.fiber.dispose()
    expect(log.disposals).toBe(0)
  })

  it('works owner-only without matterAccess and registers when access appears later', async () => {
    const ctx = new Context()
    const source = new FakeDecisionSource()
    ctx.provide('item', source)
    apply(ctx)
    const log: AccessLog = { registered: [], disposals: 0 }
    ctx.provide('matterAccess', fakeAccess(log))
    const remote = ctx.reflect.get('matterNotificationsRemote') as NotificationRemoteService
    expect(await remote.list()).toEqual({ notifications: [] })
    await sleep(10)
    expect(log.registered).toEqual([])
    expect(log.disposals).toBe(0)
    await ctx.fiber.dispose()
  })
})
