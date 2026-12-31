import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type Item,
} from '@matter/item'
import { describe, expect, it } from 'vitest'
import type { ItemRemoteService as ItemRemoteServiceType } from '../src/index.ts'
import { ItemRemoteService, planDecisionAnswer, resolveCaller } from '../src/index.ts'

interface TestHost {
  readonly ctx: Context
  readonly store: MemoryItemStore
  readonly service: ItemService
  readonly remote: ItemRemoteService
}

function createHost(): TestHost {
  const ctx = new Context()
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  const store = new MemoryItemStore()
  const service = new ItemService({ store, registry, events: new EventBus(), now: () => 1_000 })
  const remote = new ItemRemoteService(ctx, service, registry, resolveCaller)
  return { ctx, store, service, remote }
}

function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
  const controller = new AbortController()
  return {
    request: { namespace: 'matterItems', method: 'answer', args: {} },
    service: 'matterItems',
    peer: { id: 'peer-1', principal, ctx: undefined, signal: controller.signal, interactions: 'none', dispose: () => Promise.resolve() },
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): ItemRemoteServiceType {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterItems') as ItemRemoteServiceType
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

describe('decision answer rules', () => {
  it('rejects a missing Item, an Item without decision, and an already answered decision', async () => {
    const host = createHost()
    await host.remote.create({ title: 'plain' })

    const missing = await remoteFailure(host.remote.answer('ITM-404', { answer: 'yes' }))
    expect(missing.code).toBe('item/not-found')
    expect(missing.details).toEqual({ itemId: 'ITM-404' })

    const unattached = await remoteFailure(host.remote.answer('ITM-1', { answer: 'yes' }))
    expect(unattached.code).toBe('capability/not-attached')
    expect(unattached.details).toEqual({ itemId: 'ITM-1', capabilityId: 'decision' })

    const answered = await host.remote.create({
      title: 'already done',
      capabilities: ['decision'],
      fields: { decision: { kind: 'question', prompt: 'Done?', state: 'answered', answer: 'yes' } },
    })
    const terminal = await remoteFailure(host.remote.answer(answered.id, { answer: 'again' }))
    expect(terminal.code).toBe('item/invalid')
    expect(terminal.details).toEqual({ field: 'state' })
  })

  it('rejects empty, blank, and non-string answers as item/field-invalid', async () => {
    const host = createHost()
    await host.remote.create({
      title: 'free question',
      capabilities: ['decision'],
      fields: { decision: { kind: 'question', prompt: 'Why?' } },
    })

    for (const answer of ['', '   ', 123 as never]) {
      const failure = await remoteFailure(host.remote.answer('ITM-1', { answer }))
      expect(failure.code).toBe('item/field-invalid')
      expect(failure.details).toEqual({
        capabilityId: 'decision',
        field: 'answer',
        reason: 'answer must be a non-empty string',
      })
    }
  })

  it('requires a decision answer to be a declared option and writes one item/updated event', async () => {
    const host = createHost()
    const created = await host.remote.create({
      title: 'Pick a vendor',
      capabilities: ['decision'],
      fields: { decision: { kind: 'decision', prompt: 'Which vendor?', options: ['A', 'B'] } },
    })

    const invalid = await remoteFailure(host.remote.answer(created.id, { answer: 'C' }))
    expect(invalid.code).toBe('item/field-invalid')
    expect(invalid.details).toEqual({
      capabilityId: 'decision',
      field: 'answer',
      reason: 'answer must be one of the declared options for kind decision',
    })

    const before = host.store.readEvents({ itemId: created.id }).events.length
    const answered = await host.remote.answer(created.id, { answer: 'A' })
    expect(answered.rev).toBe(created.rev + 1)
    expect(answered.fields.decision).toEqual({
      kind: 'decision',
      state: 'answered',
      prompt: 'Which vendor?',
      options: ['A', 'B'],
      answer: 'A',
    })

    const events = host.store.readEvents({ itemId: created.id }).events
    expect(events).toHaveLength(before + 1)
    const last = events.at(-1)
    expect(last).toMatchObject({
      kind: 'item/updated',
      itemId: created.id,
      payload: { item: answered, changed: ['fields.decision'], actor: 'user:owner', at: 1_000 },
    })
  })

  it('requires approval answers to be declared options and rejects missing options', async () => {
    const host = createHost()
    await host.remote.create({
      title: 'approve budget',
      capabilities: ['decision'],
      fields: { decision: { kind: 'approval', prompt: 'Approve?', options: ['approve', 'reject'], recommended: 'approve' } },
    })
    const invalid = await remoteFailure(host.remote.answer('ITM-1', { answer: 'maybe' }))
    expect(invalid.code).toBe('item/field-invalid')
    expect(invalid.details).toEqual({
      capabilityId: 'decision',
      field: 'answer',
      reason: 'answer must be one of the declared options for kind approval',
    })
    const approved = await host.remote.answer('ITM-1', { answer: 'approve' })
    expect(approved.fields.decision).toMatchObject({ state: 'answered', answer: 'approve' })

    await host.remote.create({
      title: 'no options approval',
      capabilities: ['decision'],
      fields: { decision: { kind: 'approval', prompt: 'Approve?' } },
    })
    const noOptions = await remoteFailure(host.remote.answer('ITM-2', { answer: 'approve' }))
    expect(noOptions.code).toBe('item/field-invalid')
    expect(noOptions.details).toEqual({
      capabilityId: 'decision',
      field: 'answer',
      reason: 'answer must be one of the declared options for kind approval',
    })
  })

  it('accepts any non-empty string for questions and checks options for the default kind', async () => {
    const host = createHost()
    await host.remote.create({
      title: 'free question',
      capabilities: ['decision'],
      fields: { decision: { kind: 'question', prompt: 'Why?', options: ['preset'] } },
    })
    const free = await host.remote.answer('ITM-1', { answer: 'because I said so' })
    expect(free.fields.decision).toMatchObject({ state: 'answered', answer: 'because I said so' })

    const defaulted = await host.remote.create({
      title: 'default kind',
      capabilities: ['decision'],
      fields: { decision: { prompt: 'Pick', options: ['yes', 'no'] } },
    })
    expect(defaulted.fields.decision).toMatchObject({ kind: 'decision', state: 'open' })
    const invalid = await remoteFailure(host.remote.answer('ITM-2', { answer: 'maybe' }))
    expect(invalid.code).toBe('item/field-invalid')
    expect(invalid.details).toEqual({
      capabilityId: 'decision',
      field: 'answer',
      reason: 'answer must be one of the declared options for kind decision',
    })
    const picked = await host.remote.answer('ITM-2', { answer: 'yes' })
    expect(picked.fields.decision).toMatchObject({ state: 'answered', answer: 'yes' })
  })

  it('derives the answering actor from the principal and strips a forged actor field', async () => {
    const host = createHost()
    await host.remote.create({
      title: 'question one',
      capabilities: ['decision'],
      fields: { decision: { kind: 'question', prompt: 'One?' } },
    })
    await host.remote.create({
      title: 'question two',
      capabilities: ['decision'],
      fields: { decision: { kind: 'question', prompt: 'Two?' } },
    })

    const forged: { readonly answer: string; readonly actor: string } = { answer: 'owner', actor: 'user:fake' }
    const ownerAnswer = await scoped(host, { kind: 'owner' }).answer('ITM-1', forged)
    expect(ownerAnswer.fields.decision).toMatchObject({ answer: 'owner', state: 'answered' })
    expect(host.store.readEvents({ itemId: 'ITM-1' }).events.at(-1)?.payload.actor).toBe('user:owner')

    const memberAnswer = await scoped(host, { kind: 'member', id: 'USR-7' }).answer('ITM-2', { answer: 'member' })
    expect(memberAnswer.fields.decision).toMatchObject({ answer: 'member', state: 'answered' })
    expect(host.store.readEvents({ itemId: 'ITM-2' }).events.at(-1)?.payload.actor).toBe('user:USR-7')
  })

  it('moves answered decisions out of the open queue into the answered projection', async () => {
    const host = createHost()
    await host.remote.create({
      title: 'first',
      capabilities: ['decision'],
      fields: { decision: { prompt: 'First?', options: ['a', 'b'] } },
    })
    await host.remote.create({
      title: 'second',
      capabilities: ['decision'],
      fields: { decision: { prompt: 'Second?', options: ['a', 'b'] } },
    })

    const openBefore = await host.remote.list({
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      orderBy: [{ path: 'createdAt', dir: 'asc' }],
    })
    expect(openBefore.items.map(item => item.id)).toEqual(['ITM-1', 'ITM-2'])

    await host.remote.answer('ITM-1', { answer: 'a' })

    const openAfter = await host.remote.list({
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      orderBy: [{ path: 'createdAt', dir: 'asc' }],
    })
    expect(openAfter.items.map(item => item.id)).toEqual(['ITM-2'])
    const answered = await host.remote.list({
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'answered' }],
    })
    expect(answered.items.map(item => item.id)).toEqual(['ITM-1'])
    expect(answered.items[0]?.fields.decision).toMatchObject({ state: 'answered', answer: 'a' })
  })
})

describe('planDecisionAnswer', () => {
  function itemWith(decision?: Readonly<Record<string, unknown>>): Item {
    const host = createHost()
    const created = host.service.create({ title: 'decision', capabilities: ['decision'], actor: 'system' })
    return decision === undefined ? { ...created, fields: {} } : { ...created, fields: { decision } }
  }

  it('fails on a missing Item, unattached capability, and answered state', () => {
    expect(() => planDecisionAnswer(undefined, 'ITM-9', 'yes')).toThrow(
      expect.objectContaining({ code: 'item/not-found', details: { itemId: 'ITM-9' } }),
    )
    const plain = createHost()
    const created = plain.service.create({ title: 'plain', actor: 'system' })
    expect(() => planDecisionAnswer(created, created.id, 'yes')).toThrow(
      expect.objectContaining({
        code: 'capability/not-attached',
        details: { itemId: created.id, capabilityId: 'decision' },
      }),
    )
    expect(() => planDecisionAnswer(itemWith({ state: 'answered' }), 'ITM-1', 'yes')).toThrow(
      expect.objectContaining({ code: 'item/invalid', details: { field: 'state' } }),
    )
  })

  it('treats missing fields, kind, and options as the default decision kind with no options', () => {
    expect(() => planDecisionAnswer(itemWith(), 'ITM-1', 'yes')).toThrow(
      expect.objectContaining({
        code: 'item/field-invalid',
        details: {
          capabilityId: 'decision',
          field: 'answer',
          reason: 'answer must be one of the declared options for kind decision',
        },
      }),
    )
    expect(() => planDecisionAnswer(itemWith({ options: 'not-an-array' }), 'ITM-1', 'yes')).toThrow(
      expect.objectContaining({
        code: 'item/field-invalid',
        details: {
          capabilityId: 'decision',
          field: 'answer',
          reason: 'answer must be one of the declared options for kind decision',
        },
      }),
    )
  })

  it('returns the answer and answered state for an accepted answer', () => {
    const item = itemWith({ kind: 'question' })
    expect(planDecisionAnswer(item, item.id, 'free text')).toEqual({ answer: 'free text', state: 'answered' })
  })
})
