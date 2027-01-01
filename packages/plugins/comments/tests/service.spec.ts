import { describe, expect, it } from 'vitest'
import { CommentError } from '../src/errors.ts'
import { MemoryCommentStore } from '../src/store.ts'
import type { AddCommentRequest, Comment } from '../src/types.ts'
import { commentOf, createClock, createCommentService, eventOf, itemLookupOf } from './helpers.ts'

function failureOf(run: () => unknown): CommentError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(CommentError)
    return error as CommentError
  }
  throw new Error('expected a CommentError')
}

function seed(store: MemoryCommentStore, comment: Comment): void {
  store.insertComment(comment, eventOf(comment))
}

describe('CommentService', () => {
  it('validates body trimming, length, NUL rejection, and writes comment plus event atomically', () => {
    const clock = createClock()
    const seen: string[] = []
    const { service, store } = createCommentService({ now: clock.read, seen })

    const cases: readonly [unknown, { field: string; reason: string }][] = [
      [42, { field: 'body', reason: 'body must be a string' }],
      ['a\u0000b', { field: 'body', reason: 'body must not contain NUL characters' }],
      ['   ', { field: 'body', reason: 'body must be a non-empty string' }],
      ['x'.repeat(4001), { field: 'body', reason: 'body must be at most 4000 characters' }],
    ]
    for (const [body, details] of cases) {
      const error = failureOf(() => service.add('ITM-1', { body } as AddCommentRequest, 'user:owner'))
      expect(error.code).toBe('comment/invalid')
      expect(error.details).toEqual(details)
    }
    expect(service.list().comments).toEqual([])
    expect(service.events().events).toEqual([])
    expect(seen).toEqual([])

    const created = service.add('ITM-1', { body: '  hello  ' }, 'user:MEM-1')
    expect(created).toEqual({
      id: 'CMT-1',
      itemId: 'ITM-1',
      author: 'user:MEM-1',
      body: 'hello',
      createdAt: 1_000,
    })
    expect(seen).toEqual(['ITM-1'])
    expect(store.getComment('CMT-1')).toEqual(created)
    expect(service.events({ itemId: 'ITM-1' })).toEqual({
      events: [{
        seq: 1,
        kind: 'comment/added',
        itemId: 'ITM-1',
        payload: { comment: created, actor: 'user:MEM-1', at: 1_000 },
      }],
    })

    const maxBody = service.add('ITM-1', { body: 'y'.repeat(4000) }, 'user:owner')
    expect(maxBody.body).toHaveLength(4000)
    expect(maxBody.id).toBe('CMT-2')
  })

  it('rejects missing and malformed Item ids with comment/item-not-found', () => {
    const { service, store } = createCommentService()
    const missing = failureOf(() => service.add('ITM-404', { body: 'hi' }, 'user:owner'))
    expect(missing.code).toBe('comment/item-not-found')
    expect(missing.details).toEqual({ itemId: 'ITM-404' })

    const empty = failureOf(() => service.add('', { body: 'hi' }, 'user:owner'))
    expect(empty.code).toBe('comment/item-not-found')
    expect(empty.details).toEqual({ itemId: '' })

    const nonString = failureOf(() => service.add(42 as never, { body: 'hi' }, 'user:owner'))
    expect(nonString.code).toBe('comment/item-not-found')
    expect(nonString.details).toEqual({ itemId: '42' })

    expect(service.list().comments).toEqual([])
    expect(store.readEvents().events).toEqual([])
  })

  it('uses Date.now by default for createdAt and event time', () => {
    const { service } = createCommentService()
    const created = service.add('ITM-1', { body: 'timed' }, 'user:owner')
    expect(Number.isFinite(created.createdAt)).toBe(true)
    expect(created.createdAt).toBeGreaterThan(0)
    expect(service.events().events[0]?.payload.at).toBe(created.createdAt)
  })

  it('allocates ids past non-comment ids and the highest existing numeric id', () => {
    const store = new MemoryCommentStore()
    seed(store, commentOf({ id: 'CUSTOM', createdAt: 1 }))
    seed(store, commentOf({ id: 'CMT-2', createdAt: 2 }))
    seed(store, commentOf({ id: 'CMT-1', createdAt: 3 }))
    const { service } = createCommentService({ store, ids: ['ITM-1'] })
    expect(service.add('ITM-1', { body: 'next' }, 'user:owner').id).toBe('CMT-3')
  })

  it('scans every list page when allocating an id beyond the maximum page size', () => {
    const store = new MemoryCommentStore()
    for (let index = 1; index <= 201; index += 1) {
      seed(store, commentOf({ id: `CMT-${String(index)}`, createdAt: index }))
    }
    const { service } = createCommentService({ store, ids: ['ITM-1'] })
    expect(service.add('ITM-1', { body: 'beyond' }, 'user:owner').id).toBe('CMT-202')
  })

  it('delegates list and events queries with filters, defaults, and pagination', () => {
    const clock = createClock()
    const item = itemLookupOf(['ITM-1', 'ITM-2'])
    const { service } = createCommentService({ now: clock.read, item })
    const first = service.add('ITM-1', { body: 'one' }, 'user:owner')
    clock.value = 2_000
    const second = service.add('ITM-2', { body: 'two' }, 'user:MEM-1')
    clock.value = 3_000
    const third = service.add('ITM-1', { body: 'three' }, 'user:owner')

    expect(service.list().comments).toEqual([first, second, third])
    expect(service.list({ itemId: 'ITM-1' }).comments).toEqual([first, third])
    const page = service.list({ itemId: 'ITM-1', limit: 1 })
    expect(page.comments).toEqual([first])
    expect(page.next).toBeTypeOf('string')
    expect(service.list({ itemId: 'ITM-1', limit: 1, cursor: page.next }).comments).toEqual([third])

    expect(service.events().events.map(event => event.seq)).toEqual([1, 2, 3])
    expect(service.events({ itemId: 'ITM-2' }).events.map(event => event.seq)).toEqual([2])
    const eventPage = service.events({ since: 1, limit: 1 })
    expect(eventPage.events.map(event => event.seq)).toEqual([2])
    expect(eventPage.next).toBe(2)
    expect(service.events({ since: eventPage.next }).events.map(event => event.seq)).toEqual([3])
  })
})
