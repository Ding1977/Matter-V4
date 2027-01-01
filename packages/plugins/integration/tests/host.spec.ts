import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject, name } from '../src/host.ts'
import { IntegrationRemoteService } from '../src/remote.ts'
import { IntegrationService } from '../src/service.ts'
import { FakeItemSource, jsonResponse } from './helpers.ts'

async function remoteFailure(promise: Promise<unknown>): Promise<RemoteError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    return error as RemoteError
  }
  throw new Error('expected the call to fail')
}

describe('matter-plugin-integration host plugin', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('mounts IntegrationService, Remote, and the built-in example provider', async () => {
    const ctx = new Context()
    const item = new FakeItemSource()
    item.put('ITM-1')
    ctx.provide('item', item)
    expect(name).toBe('matter-plugin-integration')
    expect(inject).toEqual(['item'])

    apply(ctx)

    const service = ctx.get('matterIntegrations') as IntegrationService | undefined
    const remote = ctx.reflect.get('matterIntegrationsRemote') as IntegrationRemoteService | undefined
    expect(service).toBeInstanceOf(IntegrationService)
    expect(remote).toBeInstanceOf(IntegrationRemoteService)
    expect(await remote?.listLinks()).toEqual({ links: [] })
    const link = await remote?.linkItem('ITM-1', {
      provider: 'example',
      externalId: 'EXT-1',
      url: 'https://example.test/1',
    })
    expect(link).toMatchObject({
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-1',
    })
    expect(typeof link?.createdAt).toBe('number')
    const unconfigured = await remoteFailure(remote!.syncLink('LNK-1'))
    expect(unconfigured.code).toBe('integration/provider-failed')
    expect(unconfigured.details).toEqual({
      linkId: 'LNK-1',
      provider: 'example',
      reason: 'example-endpoint-not-configured',
    })
    expect((await remote?.listLinks())?.links[0]).not.toHaveProperty('state')

    await ctx.fiber.dispose()
    expect(ctx.reflect.get('matterIntegrations')).toBeUndefined()
    expect(ctx.reflect.get('matterIntegrationsRemote')).toBeUndefined()
    expect(service).toBeInstanceOf(IntegrationService)
    expect(() => service?.registerProvider({ id: 'example', sync: () => ({ state: 'open' }) }))
      .not.toThrow()
  })

  it('uses the configured clock for link timestamps', async () => {
    const ctx = new Context()
    const item = new FakeItemSource()
    item.put('ITM-1')
    ctx.provide('item', item)
    apply(ctx, { now: () => 4_242 })
    const remote = ctx.reflect.get('matterIntegrationsRemote') as IntegrationRemoteService
    const link = await remote.linkItem('ITM-1', { provider: 'example', externalId: 'EXT-1' })
    expect(link.createdAt).toBe(4_242)
    expect(link.updatedAt).toBe(4_242)
    await ctx.fiber.dispose()
  })

  it('synchronizes through the configured loopback endpoint and timeout', async () => {
    const ctx = new Context()
    const item = new FakeItemSource()
    item.put('ITM-1')
    ctx.provide('item', item)
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    const fetchCalls: { readonly url: string; readonly init: unknown }[] = []
    vi.stubGlobal('fetch', (url: string, init: unknown) => {
      fetchCalls.push({ url, init })
      return Promise.resolve(jsonResponse({ state: 'in-progress', summary: 'Fake status' }))
    })
    apply(ctx, {
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      syncTimeoutMs: 50,
      now: () => 7_000,
    })
    const remote = ctx.reflect.get('matterIntegrationsRemote') as IntegrationRemoteService
    const created = await remote.linkItem('ITM-1', { provider: 'example', externalId: 'EXT-7' })
    const synced = await remote.syncLink(created.id)
    expect(synced).toEqual({
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-7',
      state: 'in-progress',
      summary: 'Fake status',
      lastSyncedAt: 7_000,
      createdAt: 7_000,
      updatedAt: 7_000,
    })
    expect(timeoutSpy).toHaveBeenCalledWith(50)
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.url).toBe(
      'http://127.0.0.1:4321/issue?provider=example&externalId=EXT-7',
    )
    expect((fetchCalls[0]?.init as { readonly method?: string }).method).toBe('GET')
    await ctx.fiber.dispose()
  })
})
