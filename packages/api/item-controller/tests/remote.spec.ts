import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type Capability,
} from '@matter/item'
import { describe, expect, it } from 'vitest'
import type { CreateItemRequest, ItemRemoteService as ItemRemoteServiceType } from '../src/index.ts'
import { ItemRemoteService, UnknownPrincipalError, resolveCaller } from '../src/index.ts'

interface TestHost {
  readonly ctx: Context
  readonly store: MemoryItemStore
  readonly registry: CapabilityRegistry
  readonly service: ItemService
  readonly remote: ItemRemoteService
}

const RICH_CAPABILITY: Capability = {
  id: 'rich',
  label: 'Rich',
  description: 'Fields covering every optional descriptor branch.',
  version: 1,
  fields: {
    stage: { type: 'enum', enum: ['draft', 'done'], required: true, default: 'draft' },
    owner: { type: 'ref', ref: 'member' },
    estimate: { type: 'number', min: 0, max: 10, default: 0 },
  },
}

const BROKEN_CAPABILITY: Capability = {
  id: 'broken',
  label: 'Broken',
  version: 1,
  fields: {},
  derive: () => {
    throw new Error('boom')
  },
}

function createHost(): TestHost {
  const ctx = new Context()
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  registry.register({ id: 'plain', label: 'Plain', version: 1, fields: {} })
  registry.register(RICH_CAPABILITY)
  registry.register(BROKEN_CAPABILITY)
  const store = new MemoryItemStore()
  const service = new ItemService({ store, registry, events: new EventBus(), now: () => 1_000 })
  const remote = new ItemRemoteService(ctx, service, registry, resolveCaller)
  return { ctx, store, registry, service, remote }
}

function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
  const controller = new AbortController()
  const peer = {
    id: 'peer-1',
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none',
    dispose: () => Promise.resolve(),
  }
  return {
    request: { namespace: 'matterItems', method: 'create', args: {} },
    service: 'matterItems',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): ItemRemoteServiceType {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterItems') as ItemRemoteServiceType
}

function lastActor(host: TestHost): string | undefined {
  const events = host.store.readEvents({ since: 0 }).events
  return events.at(-1)?.payload.actor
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

describe('ItemRemoteService', () => {
  it('registers the matterItems namespace and lists projected capability descriptors', async () => {
    const host = createHost()
    expect(host.ctx.reflect.get('matterItems')).toBeInstanceOf(ItemRemoteService)

    const descriptors = await host.remote.capabilities()
    expect(descriptors.map(descriptor => descriptor.id)).toEqual([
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
      'plain',
      'rich',
      'broken',
    ])
    const rich = descriptors.find(descriptor => descriptor.id === 'rich')
    expect(rich).toEqual({
      id: 'rich',
      label: 'Rich',
      description: 'Fields covering every optional descriptor branch.',
      fields: {
        stage: { type: 'enum', enum: ['draft', 'done'], required: true, default: 'draft' },
        owner: { type: 'ref', ref: 'member' },
        estimate: { type: 'number', min: 0, max: 10, default: 0 },
      },
      version: 1,
    })
    expect(rich).not.toHaveProperty('derive')
    const plain = descriptors.find(descriptor => descriptor.id === 'plain')
    expect(plain).toEqual({ id: 'plain', label: 'Plain', fields: {}, version: 1 })
    expect(plain).not.toHaveProperty('description')
    const progress = descriptors.find(descriptor => descriptor.id === 'progress')
    expect(progress?.dependsOn).toEqual(['children'])
    const geo = descriptors.find(descriptor => descriptor.id === 'geo')
    expect(geo?.fields).toEqual({
      lat: { type: 'number', min: -90, max: 90 },
      lng: { type: 'number', min: -180, max: 180 },
      label: { type: 'string' },
    })
    expect(JSON.parse(JSON.stringify(descriptors))).toEqual(descriptors)
  })

  it('reads, creates, updates, attaches, writes fields, and detaches Items', async () => {
    const host = createHost()
    const created = await host.remote.create({ title: '开一家店', requestId: 'req-1' })
    expect(created).toMatchObject({ id: 'ITM-1', title: '开一家店', status: 'todo', rev: 1 })

    expect(await host.remote.get('ITM-1')).toEqual(created)
    expect(await host.remote.get('ITM-404')).toBeNull()

    const attached = await host.remote.attach('ITM-1', 'rich')
    expect(attached).toMatchObject({ rev: 2, capabilities: ['rich'], fields: { rich: { stage: 'draft', estimate: 0 } } })

    const cycle = await host.remote.attach('ITM-1', 'cycle', { values: { start: '2026-01-01' } })
    expect(cycle.fields.cycle).toEqual({ start: '2026-01-01' })

    const updated = await host.remote.update('ITM-1', { title: '改标题', expectedRev: 3 })
    expect(updated).toMatchObject({ title: '改标题', rev: 4 })

    const fields = await host.remote.setFields('ITM-1', 'cycle', { values: { start: '2026-02-01' } })
    expect(fields.fields.cycle).toEqual({ start: '2026-02-01' })

    const detached = await host.remote.detach('ITM-1', 'cycle')
    expect(detached.capabilities).toEqual(['rich'])
    expect(detached.fields).not.toHaveProperty('cycle')

    const listed = await host.remote.list()
    expect(listed.items.map(item => item.id)).toEqual(['ITM-1'])
    const filtered = await host.remote.list({ where: [{ path: 'title', op: 'eq', value: '改标题' }] })
    expect(filtered.items.map(item => item.id)).toEqual(['ITM-1'])

    const withDerived = await host.remote.get('ITM-1', { include: ['rich'] })
    expect(withDerived?.derived).toBeUndefined()
  })

  it('accepts an explicit empty detach request', async () => {
    const host = createHost()
    await host.remote.create({ title: 'detach' })
    await host.remote.attach('ITM-1', 'cycle')
    const detached = await host.remote.detach('ITM-1', 'cycle', {})
    expect(detached.capabilities).toEqual([])
  })

  it('derives capability values and maps derivation failures', async () => {
    const host = createHost()
    await host.remote.create({ title: 'parent' })
    await host.remote.attach('ITM-1', 'children')
    await host.remote.attach('ITM-1', 'progress')
    await host.remote.attach('ITM-1', 'cycle')
    await host.remote.attach('ITM-1', 'broken')

    expect(await host.remote.derive('ITM-1', 'progress')).toEqual({ done: 0, total: 0, ratio: 0 })
    expect(await host.remote.get('ITM-1', { include: ['progress'] })).toMatchObject({
      derived: { progress: { done: 0, total: 0, ratio: 0 } },
    })

    const noDerive = await remoteFailure(host.remote.derive('ITM-1', 'cycle'))
    expect(noDerive.code).toBe('capability/no-derive')
    expect(noDerive.details).toEqual({ capabilityId: 'cycle' })

    const failed = await remoteFailure(host.remote.derive('ITM-1', 'broken'))
    expect(failed.code).toBe('capability/derive-failed')
    expect(failed.details).toEqual({ itemId: 'ITM-1', capabilityId: 'broken', reason: 'boom' })

    const missing = await remoteFailure(host.remote.derive('ITM-404', 'progress'))
    expect(missing.code).toBe('item/not-found')
    expect(missing.details).toEqual({ itemId: 'ITM-404' })
  })

  it('maps kernel ItemErrors onto RemoteError with their details', async () => {
    const host = createHost()
    await host.remote.create({ title: 'conflicts' })

    const missing = await remoteFailure(host.remote.update('ITM-404', { title: 'x' }))
    expect(missing.code).toBe('item/not-found')
    expect(missing.details).toEqual({ itemId: 'ITM-404' })

    await host.remote.update('ITM-1', { title: 'rev 2', expectedRev: 1 })
    const conflict = await remoteFailure(host.remote.update('ITM-1', { title: 'stale', expectedRev: 1 }))
    expect(conflict.code).toBe('item/conflict')
    expect(conflict.details).toEqual({ itemId: 'ITM-1', rev: 2 })

    const unknownCapability = await remoteFailure(host.remote.attach('ITM-1', 'nope'))
    expect(unknownCapability.code).toBe('capability/unknown')
    expect(unknownCapability.details).toEqual({ capabilityId: 'nope' })

    const fieldInvalid = await remoteFailure(host.remote.attach('ITM-1', 'rich', { values: { stage: 'bad' } }))
    expect(fieldInvalid.code).toBe('item/field-invalid')
    expect(fieldInvalid.details).toMatchObject({ capabilityId: 'rich', field: 'stage' })

    const invalidTitle = await remoteFailure(host.remote.create({ title: '   ' }))
    expect(invalidTitle.code).toBe('item/invalid')
    expect(invalidTitle.details).toEqual({ field: 'title', reason: 'title must be a non-empty string' })
  })

  it('derives the actor from the invocation and ignores a forged actor field', async () => {
    const host = createHost()
    await host.remote.create({ title: 'in-process' })
    expect(lastActor(host)).toBe('user:owner')

    await scoped(host, { kind: 'owner' }).create({ title: 'owner' })
    expect(lastActor(host)).toBe('user:owner')

    await scoped(host, { kind: 'member', id: 'USR-1' }).create({ title: 'member' })
    expect(lastActor(host)).toBe('user:USR-1')

    await scoped(host, { kind: 'bot', id: 'BOT-7' }).create({ title: 'bot' })
    expect(lastActor(host)).toBe('bot:BOT-7')

    const forged: CreateItemRequest & { readonly actor: string } = { title: 'forged', actor: 'user:fake' }
    const created = await host.remote.create(forged)
    expect(created.title).toBe('forged')
    expect(lastActor(host)).toBe('user:owner')
  })

  it('passes unknown failures through unchanged', async () => {
    const host = createHost()
    const mystery = scoped(host, { kind: 'mystery' })
    await expect(mystery.create({ title: 'rejected' })).rejects.toBeInstanceOf(UnknownPrincipalError)
    const error = await mystery.create({ title: 'rejected' }).then(
      () => undefined,
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(UnknownPrincipalError)
    expect((error as UnknownPrincipalError).code).toBe('identity/unknown-principal')
    expect((error as UnknownPrincipalError).principalKind).toBe('mystery')
  })
})
