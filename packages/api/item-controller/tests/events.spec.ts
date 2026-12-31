import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
} from '@matter/item'
import { describe, expect, it } from 'vitest'
import { ItemRemoteService, resolveCaller } from '../src/index.ts'

function createHost() {
  const ctx = new Context()
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  const store = new MemoryItemStore()
  const service = new ItemService({ store, registry, events: new EventBus(), now: () => 1_000 })
  const remote = new ItemRemoteService(ctx, service, registry, resolveCaller)
  return { store, service, remote }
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

describe('matterItems/events', () => {
  it('returns every event of one Item in ascending seq order', async () => {
    const host = createHost()
    await host.remote.create({ title: 'first' })
    await host.remote.create({ title: 'second' })
    await host.remote.attach('ITM-1', 'decision', {
      values: { kind: 'question', prompt: 'Why?', sessionId: 'ses-1' },
    })
    await host.remote.setFields('ITM-1', 'decision', { values: { answer: 'because', state: 'answered' } })
    await host.remote.update('ITM-2', { title: 'renamed' })

    const page = await host.remote.events({ itemId: 'ITM-1' })
    expect(page.events.map(event => event.kind)).toEqual(['item/created', 'capability/attached', 'item/updated'])
    expect(page.events.map(event => event.seq)).toEqual([1, 3, 4])
    expect(page.events.every(event => event.itemId === 'ITM-1')).toBe(true)
    expect(page.next).toBeUndefined()
    expect(JSON.parse(JSON.stringify(page))).toEqual(page)

    const answered = page.events.at(-1)
    expect(answered).toMatchObject({
      kind: 'item/updated',
      payload: {
        changed: ['fields.decision'],
        actor: 'user:owner',
        at: 1_000,
        item: { id: 'ITM-1', rev: 3, fields: { decision: { state: 'answered', answer: 'because' } } },
      },
    })

    const all = await host.remote.events({})
    expect(all.events.map(event => event.seq)).toEqual([1, 2, 3, 4, 5])
    expect(all.events.map(event => event.itemId)).toEqual(['ITM-1', 'ITM-2', 'ITM-1', 'ITM-1', 'ITM-2'])

    const missing = await host.remote.events({ itemId: 'ITM-404' })
    expect(missing).toEqual({ events: [] })
  })

  it('pages by since and next without gaps or duplicates', async () => {
    const host = createHost()
    await host.remote.create({ title: 'item' })
    for (const title of ['a', 'b', 'c']) await host.remote.update('ITM-1', { title })

    const collected: number[] = []
    let since: number | undefined
    let pages = 0
    for (;;) {
      const page = await host.remote.events({ itemId: 'ITM-1', since, limit: 2 })
      expect(page.events.length).toBeLessThanOrEqual(2)
      collected.push(...page.events.map(event => event.seq))
      pages += 1
      if (page.next === undefined) break
      expect(page.next).toBe(page.events.at(-1)?.seq)
      since = page.next
    }
    expect(pages).toBe(2)
    expect(collected).toEqual([1, 2, 3, 4])

    const exact = await host.remote.events({ itemId: 'ITM-1', since: 3, limit: 1 })
    expect(exact.events.map(event => event.seq)).toEqual([4])
    expect(exact.next).toBeUndefined()
  })

  it('rejects an out-of-range limit as item/invalid', async () => {
    const host = createHost()
    await host.remote.create({ title: 'item' })

    for (const limit of [0, 501, 1.5]) {
      const failure = await remoteFailure(host.remote.events({ limit }))
      expect(failure.code).toBe('item/invalid')
      expect(failure.details).toEqual({
        field: 'limit',
        reason: 'limit must be an integer between 1 and 500',
      })
    }
  })
})
