import { Context } from '@deepseek-ai/cordis'
import { MemoryExternalTaskStore } from '@matter/external'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CALLBACK_PATH, type CallbackHandler } from '../src/callback.ts'
import { apply, inject, name } from '../src/host.ts'
import { ExternalRemoteService } from '../src/remote.ts'
import { createClock, createDomain, makeItem } from './helpers.ts'

interface CapturedRoute {
  readonly kind: string
  readonly path: string
  readonly auth?: string
  readonly handler: CallbackHandler
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function createCtx(): { readonly ctx: Context; readonly domain: ReturnType<typeof createDomain> } {
  const ctx = new Context()
  const domain = createDomain()
  ctx.provide('item', domain.items)
  return { ctx, domain }
}

describe('matter-external-controller host plugin', () => {
  it('mounts matterExternal with defaults and warns when webServer is absent', async () => {
    const { ctx } = createCtx()
    const warn = vi.spyOn(ctx.logger, 'warn')
    expect(name).toBe('matter-external-controller')
    expect(inject).toEqual(['item'])

    apply(ctx)

    const remote = ctx.reflect.get('matterExternal') as ExternalRemoteService | undefined
    expect(remote).toBeInstanceOf(ExternalRemoteService)
    expect(await remote?.listExecutors()).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('webServer unavailable'))
    await ctx.fiber.dispose()
  })

  it('registers the callback route, applies config, sweeps overdue tasks, and cleans up', async () => {
    vi.useFakeTimers()
    const { ctx, domain } = createCtx()
    const clock = createClock()
    const warn = vi.spyOn(ctx.logger, 'warn')
    const routes = new Map<string, CapturedRoute>()
    ctx.provide('webServer', {
      register(route: CapturedRoute) {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    })

    apply(ctx, { defaultDeadlineMs: 5_000, overdueSweepMs: 10, now: clock.read })
    const remote = ctx.reflect.get('matterExternal') as ExternalRemoteService
    await vi.advanceTimersByTimeAsync(0)
    expect(routes.has(CALLBACK_PATH)).toBe(true)
    expect(routes.get(CALLBACK_PATH)).toMatchObject({
      kind: 'exact',
      path: CALLBACK_PATH,
      auth: 'anonymous',
    })
    expect(typeof routes.get(CALLBACK_PATH)?.handler).toBe('function')
    expect(warn).not.toHaveBeenCalled()

    const executor = await remote.createExecutor({ name: 'Worker', type: 'system' })
    const dueItem = makeItem(domain.items, 'Due soon')
    const dispatched = await remote.dispatch(dueItem.id, { executorId: executor.id, deadlineAt: 1_500 })
    expect(dispatched.task.deadlineAt).toBe(1_500)
    const defaultedItem = makeItem(domain.items, 'Default deadline')
    const defaulted = await remote.dispatch(defaultedItem.id, { executorId: executor.id })
    expect(defaulted.task.deadlineAt).toBe(1_000 + 5_000)

    clock.value = 1_500
    await vi.advanceTimersByTimeAsync(10)
    const overdue = await remote.getTask(dispatched.task.id)
    expect(overdue?.status).toBe('overdue')
    expect(overdue?.escalationItemId).toBeDefined()
    expect(domain.items.get(overdue?.escalationItemId ?? '')?.capabilities).toEqual(['decision'])
    expect((await remote.getTask(defaulted.task.id))?.status).toBe('dispatched')

    await ctx.fiber.dispose()
    expect(routes.has(CALLBACK_PATH)).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the owner RPC surface when callback route registration fails', async () => {
    const { ctx } = createCtx()
    const warn = vi.spyOn(ctx.logger, 'warn')
    ctx.provide('webServer', {
      register() {
        throw new Error('duplicate route')
      },
    })

    apply(ctx)

    const remote = ctx.reflect.get('matterExternal') as ExternalRemoteService
    expect(await remote.listExecutors()).toEqual([])
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('callback route registration failed'))
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Error: duplicate route'))
    await ctx.fiber.dispose()
  })

  it('mounts the callback route when webServer appears after the plugin', async () => {
    const { ctx } = createCtx()
    const warn = vi.spyOn(ctx.logger, 'warn')
    apply(ctx)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('webServer unavailable'))
    const routes = new Map<string, CapturedRoute>()
    ctx.provide('webServer', {
      register(route: CapturedRoute) {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    })
    await vi.waitFor(() => { expect(routes.has(CALLBACK_PATH)).toBe(true) })
    expect(routes.get(CALLBACK_PATH)).toMatchObject({
      kind: 'exact',
      path: CALLBACK_PATH,
      auth: 'anonymous',
    })
    await ctx.fiber.dispose()
    expect(routes.has(CALLBACK_PATH)).toBe(false)
  })

  it('logs sweep failures without stopping the sweeper timer', async () => {
    vi.useFakeTimers()
    const { ctx } = createCtx()
    const warn = vi.spyOn(ctx.logger, 'warn')
    ctx.provide('webServer', {
      register() {
        return () => undefined
      },
    })
    const sweep = vi.spyOn(MemoryExternalTaskStore.prototype, 'listTasks').mockImplementation(() => {
      throw new Error('sweep boom')
    })

    apply(ctx, { overdueSweepMs: 10 })
    await vi.advanceTimersByTimeAsync(10)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('overdue sweep failed: Error: sweep boom'))
    sweep.mockRestore()
    await ctx.fiber.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})
