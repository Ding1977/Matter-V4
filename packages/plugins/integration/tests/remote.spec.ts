import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import { IntegrationError } from '../src/errors.ts'
import { IntegrationProviderRegistry } from '../src/providers.ts'
import {
  IntegrationRemoteService,
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
} from '../src/remote.ts'
import { IntegrationService } from '../src/service.ts'
import { MemoryIntegrationStore } from '../src/store.ts'
import { FakeItemSource, createClock, invocationOf, linkOf } from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly remote: IntegrationRemoteService
  readonly service: IntegrationService
  readonly store: MemoryIntegrationStore
  readonly registry: IntegrationProviderRegistry
  readonly item: FakeItemSource
  readonly clock: ReturnType<typeof createClock>
}

function createHost(): TestHost {
  const ctx = new Context()
  const clock = createClock()
  const store = new MemoryIntegrationStore()
  store.insertLink(linkOf({ id: 'LNK-1', externalId: 'EXT-1' }))
  store.allocateLinkId()
  const item = new FakeItemSource()
  item.put('ITM-1')
  const registry = new IntegrationProviderRegistry()
  registry.register({
    id: 'example',
    sync: () => ({ state: 'open', summary: 'ready' }),
  })
  const service = new IntegrationService({ store, item, providers: registry, now: clock.read })
  const remote = new IntegrationRemoteService(ctx, { integrations: service, resolveCaller })
  return { ctx, remote, service, store, registry, item, clock }
}

function scoped(
  host: TestHost,
  principal: { readonly kind: string; readonly id?: string },
): IntegrationRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterIntegrationsRemote') as IntegrationRemoteService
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

describe('IntegrationRemoteService', () => {
  it('registers the matterIntegrations namespace and runs four-method round trips', async () => {
    const host = createHost()
    expect(OWNER_ACTOR).toBe('user:owner')
    expect(host.ctx.reflect.get('matterIntegrationsRemote')).toBeInstanceOf(IntegrationRemoteService)

    const created = await host.remote.linkItem('ITM-1', {
      provider: 'example',
      externalId: 'EXT-2',
      url: 'https://example.test/2',
    })
    expect(created).toEqual({
      id: 'LNK-2',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-2',
      url: 'https://example.test/2',
      createdAt: 1_000,
      updatedAt: 1_000,
    })

    const listed = await host.remote.listLinks()
    expect(listed.links.map(link => link.id)).toEqual(['LNK-1', 'LNK-2'])
    expect(await host.remote.listLinks({ itemId: 'ITM-1', limit: 10 })).toEqual(listed)
    expect(await host.remote.listLinks({ provider: 'example' })).toEqual(listed)

    host.clock.value = 2_000
    const synced = await host.remote.syncLink(created.id)
    expect(synced).toEqual({
      id: 'LNK-2',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-2',
      url: 'https://example.test/2',
      state: 'open',
      summary: 'ready',
      lastSyncedAt: 2_000,
      createdAt: 1_000,
      updatedAt: 2_000,
    })
    expect(JSON.parse(JSON.stringify(await host.remote.listLinks()))).toEqual(await host.remote.listLinks())

    const removed = await host.remote.unlinkLink(created.id)
    expect(removed).toEqual(synced)
    expect((await host.remote.listLinks()).links.map(link => link.id)).toEqual(['LNK-1'])
  })

  it('validates invocation principals on all four methods', async () => {
    const host = createHost()
    const member = scoped(host, { kind: 'member', id: 'MEM-1' })
    expect(await member.listLinks()).toEqual({ links: [linkOf({ id: 'LNK-1', externalId: 'EXT-1' })] })
    expect((await member.linkItem('ITM-1', { provider: 'example', externalId: 'EXT-M' })).id).toBe('LNK-2')
    const bot = scoped(host, { kind: 'bot', id: 'BOT-7' })
    expect((await bot.syncLink('LNK-2')).state).toBe('open')
    const owner = scoped(host, { kind: 'owner' })
    expect((await owner.unlinkLink('LNK-2')).id).toBe('LNK-2')
  })

  it('resolves owner, member, and bot actors and rejects unknown principals', () => {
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
  })

  it('rejects unknown principals on every Remote method without degrading to owner', async () => {
    const host = createHost()
    const mystery = scoped(host, { kind: 'mystery' })
    await expect(mystery.linkItem('ITM-1', { provider: 'example', externalId: 'EXT-X' }))
      .rejects.toBeInstanceOf(UnknownPrincipalError)
    await expect(mystery.listLinks()).rejects.toBeInstanceOf(UnknownPrincipalError)
    await expect(mystery.syncLink('LNK-1')).rejects.toBeInstanceOf(UnknownPrincipalError)
    await expect(mystery.unlinkLink('LNK-1')).rejects.toBeInstanceOf(UnknownPrincipalError)
    expect(host.store.getLink('LNK-1')).toBeDefined()
    expect(host.store.listLinks().links).toHaveLength(1)
  })

  it('maps integration errors onto RemoteError and passes other errors through', async () => {
    const host = createHost()
    const missingSync = await remoteFailure(host.remote.syncLink('LNK-404'))
    expect(missingSync.code).toBe('integration/link-not-found')
    expect(missingSync.details).toEqual({ linkId: 'LNK-404' })
    const missingUnlink = await remoteFailure(host.remote.unlinkLink('LNK-404'))
    expect(missingUnlink.code).toBe('integration/link-not-found')
    const invalidLink = await remoteFailure(
      host.remote.linkItem('ITM-1', { provider: 'Bad_Provider', externalId: 'EXT-X' }),
    )
    expect(invalidLink.code).toBe('integration/invalid')
    expect(invalidLink.details).toEqual({
      field: 'provider',
      reason: 'provider id must match ^[a-z][a-z0-9-]{0,31}$',
    })
    const invalidList = await remoteFailure(host.remote.listLinks({ limit: 0 }))
    expect(invalidList.code).toBe('integration/invalid')
    expect(invalidList.details).toEqual({
      field: 'limit',
      reason: 'limit must be an integer between 1 and 200',
    })
    const missingItem = await remoteFailure(
      host.remote.linkItem('ITM-404', { provider: 'example', externalId: 'EXT-X' }),
    )
    expect(missingItem.code).toBe('integration/item-not-found')
    expect(missingItem.details).toEqual({ itemId: 'ITM-404' })
    const missingProvider = await remoteFailure(
      host.remote.linkItem('ITM-1', { provider: 'github', externalId: 'EXT-X' }),
    )
    expect(missingProvider.code).toBe('integration/provider-not-found')
    expect(missingProvider.details).toEqual({ provider: 'github' })

    const broken = new IntegrationRemoteService(new Context(), {
      integrations: {
        linkItem: () => {
          throw new Error('unexpected link failure')
        },
        listLinks: () => {
          throw new Error('unexpected list failure')
        },
        syncLink: () => {
          throw new Error('unexpected sync failure')
        },
        unlinkLink: () => {
          throw new Error('unexpected unlink failure')
        },
      } as never,
      resolveCaller,
    })
    await expect(broken.linkItem('ITM-1', { provider: 'example', externalId: 'EXT-X' }))
      .rejects.toThrow('unexpected link failure')
    await expect(broken.listLinks()).rejects.toThrow('unexpected list failure')
    await expect(broken.syncLink('LNK-1')).rejects.toThrow('unexpected sync failure')
    await expect(broken.unlinkLink('LNK-1')).rejects.toThrow('unexpected unlink failure')

    const failingActor = (): string => {
      throw new IntegrationError('integration/invalid', { field: 'limit', reason: 'bad' })
    }
    const failing = new IntegrationRemoteService(new Context(), {
      integrations: host.service,
      resolveCaller: failingActor,
    })
    const mappedLink = await remoteFailure(
      failing.linkItem('ITM-1', { provider: 'example', externalId: 'EXT-X' }),
    )
    expect(mappedLink.code).toBe('integration/invalid')
    const mappedList = await remoteFailure(failing.listLinks())
    expect(mappedList.code).toBe('integration/invalid')
    const mappedSync = await remoteFailure(failing.syncLink('LNK-1'))
    expect(mappedSync.code).toBe('integration/invalid')
    const mappedUnlink = await remoteFailure(failing.unlinkLink('LNK-1'))
    expect(mappedUnlink.code).toBe('integration/invalid')
  })
})
