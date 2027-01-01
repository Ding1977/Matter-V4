import { describe, expect, it } from 'vitest'
import { IntegrationError } from '../src/errors.ts'
import { IntegrationProviderRegistry } from '../src/providers.ts'
import { IntegrationService } from '../src/service.ts'
import { MemoryIntegrationStore } from '../src/store.ts'
import type { IntegrationLink, IntegrationProvider, LinkItemRequest } from '../src/types.ts'
import { FakeItemSource, createClock, linkOf } from './helpers.ts'

function failureOf(run: () => unknown): IntegrationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationError)
    return error as IntegrationError
  }
  throw new Error('expected an IntegrationError')
}

async function asyncFailureOf(run: () => unknown): Promise<IntegrationError> {
  try {
    await run()
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationError)
    return error as IntegrationError
  }
  throw new Error('expected an IntegrationError')
}

function createService(): {
  store: MemoryIntegrationStore
  item: FakeItemSource
  clock: ReturnType<typeof createClock>
  registry: IntegrationProviderRegistry
  service: IntegrationService
} {
  const store = new MemoryIntegrationStore()
  const item = new FakeItemSource()
  item.put('ITM-1')
  item.put('ITM-2')
  const clock = createClock()
  const registry = new IntegrationProviderRegistry()
  registry.register({ id: 'example', sync: () => ({ state: 'open' }) })
  const service = new IntegrationService({
    store,
    item,
    providers: registry,
    now: clock.read,
  })
  return { store, item, clock, registry, service }
}

function requestOf(overrides: Partial<LinkItemRequest> = {}): LinkItemRequest {
  return { provider: 'example', externalId: 'EXT-1', ...overrides }
}

describe('IntegrationService linkItem and listLinks', () => {
  it('creates links with allocated ids, optional url, and timestamps', () => {
    const { service, store, item } = createService()
    const created = service.linkItem('ITM-1', requestOf({ url: 'https://example.test/issue/1' }))
    expect(created).toEqual({
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-1',
      url: 'https://example.test/issue/1',
      createdAt: 1_000,
      updatedAt: 1_000,
    })
    expect(store.getLink('LNK-1')).toEqual(created)
    expect(item.getCalls).toEqual(['ITM-1'])

    const bare = service.linkItem('ITM-1', requestOf({ externalId: 'EXT-2' }))
    expect(bare).toEqual({
      id: 'LNK-2',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-2',
      createdAt: 1_000,
      updatedAt: 1_000,
    })
    expect(bare).not.toHaveProperty('url')
    service.linkItem('ITM-2', requestOf({ externalId: 'EXT-1' }))
  })

  it('rejects duplicate links for the same item/provider/externalId triple', () => {
    const { service } = createService()
    service.linkItem('ITM-1', requestOf())
    const error = failureOf(() => service.linkItem('ITM-1', requestOf()))
    expect(error.code).toBe('integration/invalid')
    expect(error.details).toEqual({
      field: 'externalId',
      reason: 'item ITM-1 is already linked to example/EXT-1',
    })
    expect(service.linkItem('ITM-2', requestOf()).id).toBe('LNK-2')
    expect(service.linkItem('ITM-1', requestOf({ externalId: 'EXT-2' })).id).toBe('LNK-3')
  })

  it('validates itemId, request fields, item existence, and provider registration', () => {
    const { service } = createService()
    for (const itemId of ['', 7 as never]) {
      const error = failureOf(() => service.linkItem(itemId, requestOf()))
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({ field: 'itemId', reason: 'itemId must be a non-empty string' })
    }
    for (const request of ['nope', null, []]) {
      const error = failureOf(() => service.linkItem('ITM-1', request as never))
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({ field: 'request', reason: 'request must be an object' })
    }
    for (const provider of [7, 'Bad_Provider']) {
      const error = failureOf(() =>
        service.linkItem('ITM-1', requestOf({ provider: provider as never })),
      )
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({
        field: 'provider',
        reason: 'provider id must match ^[a-z][a-z0-9-]{0,31}$',
      })
    }
    for (const externalId of [7, '', 'x'.repeat(201)]) {
      const error = failureOf(() =>
        service.linkItem('ITM-1', requestOf({ externalId: externalId as never })),
      )
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({
        field: 'externalId',
        reason: 'externalId must be between 1 and 200 characters',
      })
    }
    for (const url of [7, 'x'.repeat(1001)]) {
      const error = failureOf(() =>
        service.linkItem('ITM-1', requestOf({ url: url as never })),
      )
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({
        field: 'url',
        reason: 'url must be at most 1000 characters',
      })
    }

    const missingItem = failureOf(() => service.linkItem('ITM-404', requestOf()))
    expect(missingItem.code).toBe('integration/item-not-found')
    expect(missingItem.details).toEqual({ itemId: 'ITM-404' })

    const missingProvider = failureOf(() =>
      service.linkItem('ITM-1', requestOf({ provider: 'github' })),
    )
    expect(missingProvider.code).toBe('integration/provider-not-found')
    expect(missingProvider.details).toEqual({ provider: 'github' })
  })

  it('strips caller fields from link requests and accepts boundary values', () => {
    const { service } = createService()
    const link = service.linkItem('ITM-1', {
      provider: 'example',
      externalId: 'x'.repeat(200),
      url: 'u'.repeat(1000),
      actor: 'user:fake',
      owner: 'user:fake',
    } as never)
    expect(link).not.toHaveProperty('actor')
    expect(link).not.toHaveProperty('owner')
    expect(link.externalId).toHaveLength(200)
    expect(link.url).toHaveLength(1000)
  })

  it('lists links with filters and cursor pagination through the store', () => {
    const { service, clock } = createService()
    service.linkItem('ITM-1', requestOf({ externalId: 'EXT-1' }))
    clock.value = 2_000
    service.linkItem('ITM-1', requestOf({ externalId: 'EXT-2' }))
    clock.value = 3_000
    service.linkItem('ITM-2', requestOf({ externalId: 'EXT-3' }))

    expect(service.listLinks().links.map(link => link.id)).toEqual(['LNK-1', 'LNK-2', 'LNK-3'])
    expect(service.listLinks({ itemId: 'ITM-1' }).links.map(link => link.id)).toEqual(['LNK-1', 'LNK-2'])
    expect(service.listLinks({ provider: 'example' }).links).toHaveLength(3)
    const page = service.listLinks({ limit: 2 })
    expect(page.links.map(link => link.id)).toEqual(['LNK-1', 'LNK-2'])
    expect(page.next).toBeTypeOf('string')
    expect(service.listLinks({ limit: 2, cursor: page.next }).links.map(link => link.id)).toEqual(['LNK-3'])
  })
})

describe('IntegrationService syncLink and unlinkLink', () => {
  it('synchronizes state, summary, lastSyncedAt, and updatedAt while preserving identity', async () => {
    const { service, registry, clock } = createService()
    let result: { state: string; summary?: string } = { state: 'open', summary: 'ready' }
    registry.register({
      id: 'custom',
      sync: () => result,
    })
    const created = service.linkItem('ITM-1', requestOf({ provider: 'custom', url: 'https://example.test/1' }))
    clock.value = 2_000
    const synced = await service.syncLink(created.id)
    expect(synced).toEqual({
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'custom',
      externalId: 'EXT-1',
      url: 'https://example.test/1',
      state: 'open',
      summary: 'ready',
      lastSyncedAt: 2_000,
      createdAt: 1_000,
      updatedAt: 2_000,
    })
    expect(service.listLinks().links[0]).toEqual(synced)

    clock.value = 3_000
    result = { state: 'closed' }
    const second = await service.syncLink(created.id)
    expect(second).toEqual({
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'custom',
      externalId: 'EXT-1',
      url: 'https://example.test/1',
      state: 'closed',
      lastSyncedAt: 3_000,
      createdAt: 1_000,
      updatedAt: 3_000,
    })
    expect(second).not.toHaveProperty('summary')

    const bareLink = service.linkItem('ITM-2', requestOf({ provider: 'custom', externalId: 'EXT-2' }))
    const bareSynced = await service.syncLink(bareLink.id)
    expect(bareSynced).not.toHaveProperty('url')
  })

  it('rejects malformed or unknown link ids and missing providers', async () => {
    const { service, registry } = createService()
    for (const linkId of ['BAD', 7 as never]) {
      const error = failureOf(() => service.unlinkLink(linkId))
      expect(error.code).toBe('integration/link-not-found')
      expect(error.details).toEqual({ linkId: String(linkId) })
    }
    const missingUnlink = failureOf(() => service.unlinkLink('LNK-404'))
    expect(missingUnlink.details).toEqual({ linkId: 'LNK-404' })
    const malformedSync = await asyncFailureOf(() => service.syncLink('BAD'))
    expect(malformedSync.code).toBe('integration/link-not-found')
    const missingSync = await asyncFailureOf(() => service.syncLink('LNK-404'))
    expect(missingSync.code).toBe('integration/link-not-found')
    expect(missingSync.details).toEqual({ linkId: 'LNK-404' })

    registry.register({ id: 'custom', sync: () => ({ state: 'open' }) })
    const link = service.linkItem('ITM-1', requestOf({ provider: 'custom' }))
    registry.dispose()
    registry.register({ id: 'example', sync: () => ({ state: 'open' }) })
    const noProvider = await asyncFailureOf(() => service.syncLink(link.id))
    expect(noProvider.code).toBe('integration/provider-not-found')
    expect(noProvider.details).toEqual({ provider: 'custom' })
  })

  it('leaves the stored link unchanged when a provider fails or returns invalid data', async () => {
    const { service, registry, store } = createService()
    const original = linkOf({
      id: 'LNK-1',
      provider: 'custom',
      state: 'old',
      summary: 'old summary',
      lastSyncedAt: 500,
      createdAt: 500,
      updatedAt: 500,
    })
    store.insertLink(original)
    store.allocateLinkId()
    const serviceWithStore = new IntegrationService({
      store,
      item: new FakeItemSource(),
      providers: registry,
    })

    const cases: readonly [IntegrationProvider['sync'], string][] = [
      [() => { throw new IntegrationError('integration/provider-failed', { linkId: 'OTHER', provider: 'other', reason: 'custom-reason' }) }, 'custom-reason'],
      [() => { throw new IntegrationError('integration/invalid', { field: 'x', reason: 'y' }) }, 'integration/invalid'],
      [() => { throw new Error('boom') }, 'boom'],
      [() => { throw new Error('') }, 'Error'],
      [() => { throw 'plain' }, 'plain'],
      [() => Promise.reject(new Error('async boom')), 'async boom'],
      [() => ({ state: 7 }) as never, 'invalid-response'],
      [() => ({ state: 'x'.repeat(101) }), 'state-too-long'],
    ]
    for (const [sync, reason] of cases) {
      const disposer = registry.register({ id: 'custom', sync })
      const error = await asyncFailureOf(() => serviceWithStore.syncLink('LNK-1'))
      expect(error.code).toBe('integration/provider-failed')
      expect(error.details).toEqual({ linkId: 'LNK-1', provider: 'custom', reason })
      expect(store.getLink('LNK-1')).toEqual(original)
      disposer()
    }
  })

  it('unlinks an existing link, returns the original record, and rejects a second unlink', async () => {
    const { service } = createService()
    const created = service.linkItem('ITM-1', requestOf({ url: 'https://example.test/1' }))
    const removed = service.unlinkLink(created.id)
    expect(removed).toEqual(created)
    expect(service.listLinks().links).toEqual([])
    const missing = failureOf(() => service.unlinkLink(created.id))
    expect(missing.code).toBe('integration/link-not-found')
    expect(missing.details).toEqual({ linkId: created.id })
    expect(service.linkItem('ITM-1', requestOf()).id).toBe('LNK-2')
  })

  it('registers providers, rejects duplicates, and disposes all providers', async () => {
    const { service, registry } = createService()
    const custom: IntegrationProvider = { id: 'custom', sync: () => ({ state: 'open' }) }
    const dispose = service.registerProvider(custom)
    expect(registry.get('custom')).toBe(custom)
    const duplicate = failureOf(() => service.registerProvider(custom))
    expect(duplicate.code).toBe('integration/invalid')
    expect(duplicate.details).toEqual({
      field: 'provider',
      reason: 'provider custom is already registered',
    })
    dispose()
    expect(registry.get('custom')).toBeUndefined()

    service.registerProvider(custom)
    service.dispose()
    expect(registry.list()).toEqual([])
    expect(() => service.registerProvider(custom)).not.toThrow()
  })

  it('creates its own registry and default clock when options omit them', () => {
    const store = new MemoryIntegrationStore()
    const item = new FakeItemSource()
    item.put('ITM-1')
    const service = new IntegrationService({ store, item })
    const noProvider = failureOf(() => service.linkItem('ITM-1', requestOf()))
    expect(noProvider.code).toBe('integration/provider-not-found')
    expect(service.registerProvider({ id: 'example', sync: () => ({ state: 'open' }) })).toBeTypeOf('function')
    const link = service.linkItem('ITM-1', requestOf())
    expect(link.id).toBe('LNK-1')
    expect(typeof link.createdAt).toBe('number')
    const missing = failureOf(() => service.linkItem('ITM-1', requestOf({ provider: 'missing' })))
    expect(missing.code).toBe('integration/provider-not-found')
    expect(missing.details).toEqual({ provider: 'missing' })
  })
})
