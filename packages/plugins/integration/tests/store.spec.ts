import { describe, expect, it } from 'vitest'
import { IntegrationError } from '../src/errors.ts'
import { MemoryIntegrationStore } from '../src/store.ts'
import { linkOf } from './helpers.ts'

function failureOf(run: () => unknown): IntegrationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationError)
    return error as IntegrationError
  }
  throw new Error('expected an IntegrationError')
}

function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function seed(
  store: MemoryIntegrationStore,
  id: string,
  overrides: Parameters<typeof linkOf>[0] = {},
): void {
  store.insertLink(linkOf({ id, ...overrides }))
}

describe('MemoryIntegrationStore', () => {
  it('allocates LNK-<n> ids, inserts, reads, finds, updates, and deletes links', () => {
    const store = new MemoryIntegrationStore()
    expect(store.allocateLinkId()).toBe('LNK-1')
    expect(store.allocateLinkId()).toBe('LNK-2')
    expect(store.allocateLinkId()).toBe('LNK-3')

    const first = linkOf({ id: 'LNK-1' })
    const second = linkOf({ id: 'LNK-2', externalId: 'EXT-2', provider: 'other' })
    store.insertLink(first)
    store.insertLink(second)
    expect(store.getLink('LNK-1')).toEqual(first)
    expect(store.getLink('LNK-404')).toBeUndefined()
    expect(store.findLink('ITM-1', 'example', 'EXT-1')).toEqual(first)
    expect(store.findLink('ITM-1', 'other', 'EXT-2')).toEqual(second)
    expect(store.findLink('ITM-1', 'missing', 'EXT-1')).toBeUndefined()
    expect(store.findLink('ITM-404', 'example', 'EXT-1')).toBeUndefined()

    const updated = { ...first, state: 'open', updatedAt: 2_000 }
    store.putLink(updated)
    expect(store.getLink('LNK-1')).toEqual(updated)
    expect(() => store.putLink(linkOf({ id: 'LNK-404' }))).toThrow('Integration link LNK-404 does not exist')
    expect(() => store.putLink({ ...updated, id: 'LNK-2', externalId: 'EXT-1', provider: 'example' }))
      .toThrow('item ITM-1 already linked to example/EXT-1')

    store.deleteLink('LNK-2')
    expect(store.getLink('LNK-2')).toBeUndefined()
    expect(() => store.deleteLink('LNK-2')).toThrow('Integration link LNK-2 does not exist')
  })

  it('rejects duplicate ids and duplicate item/provider/externalId triples', () => {
    const store = new MemoryIntegrationStore()
    const first = linkOf()
    store.insertLink(first)
    expect(() => store.insertLink(first)).toThrow('Integration link LNK-1 already exists')
    expect(() =>
      store.insertLink(linkOf({ id: 'LNK-2', externalId: 'EXT-1', provider: 'example' })),
    ).toThrow('item ITM-1 already linked to example/EXT-1')

    store.insertLink(linkOf({ id: 'LNK-2', externalId: 'EXT-2' }))
    store.insertLink(linkOf({ id: 'LNK-3', itemId: 'ITM-2', externalId: 'EXT-1' }))
    expect(store.findLink('ITM-1', 'example', 'EXT-2')?.id).toBe('LNK-2')
    expect(store.findLink('ITM-2', 'example', 'EXT-1')?.id).toBe('LNK-3')
  })

  it('sorts, filters, and pages links ascending without gaps or duplicates', () => {
    const store = new MemoryIntegrationStore()
    seed(store, 'LNK-3', { itemId: 'ITM-2', provider: 'other', externalId: 'EXT-3', createdAt: 2_000, updatedAt: 2_000 })
    seed(store, 'LNK-1', { createdAt: 1_000, updatedAt: 1_000 })
    seed(store, 'LNK-10', { externalId: 'EXT-10', createdAt: 1_000, updatedAt: 1_000 })
    seed(store, 'LNK-2', { itemId: 'ITM-2', externalId: 'EXT-2', createdAt: 1_500, updatedAt: 1_500 })

    expect(store.listLinks().links.map(item => item.id)).toEqual(['LNK-1', 'LNK-10', 'LNK-2', 'LNK-3'])
    expect(store.listLinks({ itemId: 'ITM-2' }).links.map(item => item.id)).toEqual(['LNK-2', 'LNK-3'])
    expect(store.listLinks({ provider: 'other' }).links.map(item => item.id)).toEqual(['LNK-3'])
    expect(store.listLinks({ itemId: 'ITM-2', provider: 'example' }).links.map(item => item.id)).toEqual(['LNK-2'])
    expect(store.listLinks({ itemId: 'ITM-404', provider: 'example' }).links).toEqual([])
    expect(store.listLinks({ limit: 4 }).next).toBeUndefined()

    const first = store.listLinks({ limit: 2 })
    expect(first.links.map(item => item.id)).toEqual(['LNK-1', 'LNK-10'])
    expect(first.next).toBeTypeOf('string')
    const second = store.listLinks({ limit: 2, cursor: first.next })
    expect(second.links.map(item => item.id)).toEqual(['LNK-2', 'LNK-3'])
    expect(second.next).toBeUndefined()

    const tieFirst = store.listLinks({ limit: 1 })
    expect(tieFirst.links.map(item => item.id)).toEqual(['LNK-1'])
    const tieSecond = store.listLinks({ limit: 1, cursor: tieFirst.next })
    expect(tieSecond.links.map(item => item.id)).toEqual(['LNK-10'])
    const afterTie = store.listLinks({ limit: 1, cursor: tieSecond.next })
    expect(afterTie.links.map(item => item.id)).toEqual(['LNK-2'])
    const last = store.listLinks({ limit: 1, cursor: afterTie.next })
    expect(last.links.map(item => item.id)).toEqual(['LNK-3'])
    expect(last.next).toBeUndefined()
  })

  it('applies the default list page size of 50 and caps explicit limits at 200', () => {
    const store = new MemoryIntegrationStore()
    for (let index = 1; index <= 205; index += 1) {
      seed(store, `LNK-${String(index)}`, {
        externalId: `EXT-${String(index)}`,
        createdAt: index,
        updatedAt: index,
      })
    }
    const defaults = store.listLinks()
    expect(defaults.links).toHaveLength(50)
    expect(defaults.links[0]?.id).toBe('LNK-1')
    expect(defaults.next).toBeTypeOf('string')
    const max = store.listLinks({ limit: 200 })
    expect(max.links).toHaveLength(200)
    expect(max.next).toBeTypeOf('string')
    const last = store.listLinks({ limit: 200, cursor: max.next })
    expect(last.links.map(item => item.id)).toEqual([
      'LNK-201',
      'LNK-202',
      'LNK-203',
      'LNK-204',
      'LNK-205',
    ])
    expect(last.next).toBeUndefined()
  })

  it('rejects invalid limits, filters, and cursors with integration/invalid', () => {
    const store = new MemoryIntegrationStore()
    seed(store, 'LNK-1')

    for (const limit of [0, 201, 1.5, 'ten' as never]) {
      const error = failureOf(() => store.listLinks({ limit }))
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({
        field: 'limit',
        reason: 'limit must be an integer between 1 and 200',
      })
    }
    for (const field of ['itemId', 'provider'] as const) {
      const error = failureOf(() => store.listLinks({ [field]: 7 as never }))
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({ field, reason: `${field} must be a string` })
    }
    const badProvider = failureOf(() => store.listLinks({ provider: 'Bad_Provider' }))
    expect(badProvider.code).toBe('integration/invalid')
    expect(badProvider.details).toEqual({
      field: 'provider',
      reason: 'provider id must match ^[a-z][a-z0-9-]{0,31}$',
    })

    const badMalformed = Buffer.from('not json', 'utf8').toString('base64url')
    const cases: readonly [string, string][] = [
      [badMalformed, 'cursor is not valid base64url JSON'],
      [encodeCursor({}), 'cursor must encode a [createdAt, id] array'],
      [encodeCursor([1]), 'cursor must encode exactly two values'],
      [encodeCursor(['x', 'LNK-1']), 'cursor createdAt must be a finite number'],
      [Buffer.from('[1e400,"LNK-1"]', 'utf8').toString('base64url'), 'cursor createdAt must be a finite number'],
      [encodeCursor([1, 2]), 'cursor id must be a string'],
    ]
    for (const [cursor, reason] of cases) {
      const error = failureOf(() => store.listLinks({ cursor }))
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({ field: 'cursor', reason })
    }
  })
})
