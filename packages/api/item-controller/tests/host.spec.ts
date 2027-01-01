import { Context } from '@deepseek-ai/cordis'
import { ItemService } from '@matter/item'
import { describe, expect, it, vi } from 'vitest'
import { ItemRemoteService } from '../src/remote.ts'
import { apply, inject, name } from '../src/host.ts'
import { SSE_PATH } from '../src/sse.ts'

interface CapturedRoute {
  readonly kind: string
  readonly path: string
  readonly auth?: string
  readonly handler: unknown
}

describe('matter-item-controller host plugin', () => {
  it('publishes the item kernel service and mounts the matterItems Remote service', async () => {
    const ctx = new Context()
    expect(name).toBe('matter-item-controller')
    expect(inject).toEqual([])

    apply(ctx)

    const kernel = ctx.get('item')
    expect(kernel).toBeInstanceOf(ItemService)
    const remote = ctx.reflect.get('matterItems') as ItemRemoteService | undefined
    expect(remote).toBeInstanceOf(ItemRemoteService)

    const capabilities = await remote?.capabilities()
    expect(capabilities?.map(descriptor => descriptor.id)).toEqual([
      'children',
      'cycle',
      'phase',
      'milestone',
      'acceptance',
      'progress',
      'decision',
      'document',
      'dependency',
      'geo',
      'schedule',
      'assignment',
      'priority',
    ])

    const created = await remote?.create({ title: 'Host Item' })
    expect(created).toMatchObject({ id: 'ITM-1', title: 'Host Item', status: 'todo' })
    expect(kernel?.get('ITM-1')).toMatchObject({ title: 'Host Item' })
  })

  it('registers the SSE route when a webserver is present and removes it on dispose', async () => {
    const ctx = new Context()
    const routes = new Map<string, CapturedRoute>()
    ctx.provide('webServer', {
      register(route: CapturedRoute) {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    })

    apply(ctx)

    await vi.waitFor(() => { expect(routes.has(SSE_PATH)).toBe(true) })
    expect(routes.get(SSE_PATH)).toMatchObject({ kind: 'exact', path: SSE_PATH, auth: 'required' })

    await ctx.fiber.dispose()
    expect(routes.has(SSE_PATH)).toBe(false)
  })

  it('removes the SSE route when the injected webserver is withdrawn', async () => {
    const ctx = new Context()
    const routes = new Map<string, CapturedRoute>()
    const removeWebServer = ctx.provide('webServer', {
      register(route: CapturedRoute) {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    })

    apply(ctx)

    await vi.waitFor(() => { expect(routes.has(SSE_PATH)).toBe(true) })
    removeWebServer()
    await vi.waitFor(() => { expect(routes.has(SSE_PATH)).toBe(false) })
    await ctx.fiber.dispose()
  })
})
