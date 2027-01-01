import { describe, expect, it } from 'vitest'
import { CommentError } from '../src/errors.ts'
import { MemoryCommentStore } from '../src/store.ts'
import type { Comment, NewCommentEvent } from '../src/types.ts'
import { commentOf, eventOf } from './helpers.ts'

function failureOf(run: () => unknown): CommentError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(CommentError)
    return error as CommentError
  }
  throw new Error('expected a CommentError')
}

function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function seed(store: MemoryCommentStore, comment: Comment, event?: NewCommentEvent): void {
  store.insertComment(comment, event ?? eventOf(comment))
}

describe('MemoryCommentStore', () => {
  it('inserts comments and appends comment/added events with a shared monotonic seq', () => {
    const store = new MemoryCommentStore()
    const first = commentOf()
    const second = commentOf({ id: 'CMT-2', itemId: 'ITM-2', createdAt: 2_000, author: 'user:MEM-1' })
    store.insertComment(first, eventOf(first))
    store.insertComment(second, eventOf(second, { at: 2_000 }))

    expect(store.getComment('CMT-1')).toEqual(first)
    expect(store.getComment('CMT-2')).toEqual(second)
    expect(store.getComment('CMT-404')).toBeUndefined()

    const third = commentOf({ id: 'CMT-3', createdAt: 3_000 })
    const appended = store.appendEvent(eventOf(third, { at: 3_000 }))
    expect(appended.seq).toBe(3)
    expect(appended.kind).toBe('comment/added')
    expect(appended.itemId).toBe('ITM-1')
    expect(appended.payload).toEqual({ comment: third, actor: 'user:owner', at: 3_000 })

    const events = store.readEvents()
    expect(events.events.map(event => event.seq)).toEqual([1, 2, 3])
    expect(events.events[1]).toMatchObject({
      kind: 'comment/added',
      itemId: 'ITM-2',
      payload: { actor: 'user:MEM-1', at: 2_000, comment: { id: 'CMT-2' } },
    })
    expect(events.next).toBeUndefined()
  })

  it('rejects duplicate ids and mismatched events without partial writes', () => {
    const store = new MemoryCommentStore()
    const first = commentOf()
    seed(store, first)
    expect(() => store.insertComment(first, eventOf(first))).toThrow('Comment CMT-1 already exists')

    const second = commentOf({ id: 'CMT-2', itemId: 'ITM-1' })
    const wrongItem: NewCommentEvent = {
      kind: 'comment/added',
      itemId: 'ITM-9',
      payload: eventOf(second).payload,
    }
    expect(() => store.insertComment(second, wrongItem)).toThrow(
      'event comment/added does not match Item ITM-1',
    )
    const wrongComment: NewCommentEvent = {
      kind: 'comment/added',
      itemId: 'ITM-1',
      payload: eventOf(commentOf({ id: 'CMT-99' })).payload,
    }
    expect(() => store.insertComment(second, wrongComment)).toThrow(
      'event comment/added does not target Comment CMT-2',
    )
    expect(store.getComment('CMT-2')).toBeUndefined()
    expect(store.readEvents().events.map(event => event.seq)).toEqual([1])
  })

  it('sorts, filters, and pages comments ascending without gaps or duplicates', () => {
    const store = new MemoryCommentStore()
    seedAt(store, 'CMT-3', 'ITM-2', 2_000)
    seedAt(store, 'CMT-1', 'ITM-1', 1_000)
    seedAt(store, 'CMT-10', 'ITM-1', 1_000)
    seedAt(store, 'CMT-2', 'ITM-1', 1_500)

    expect(store.listComments().comments.map(comment => comment.id)).toEqual([
      'CMT-1',
      'CMT-10',
      'CMT-2',
      'CMT-3',
    ])
    expect(store.listComments({ itemId: 'ITM-1' }).comments.map(comment => comment.id)).toEqual([
      'CMT-1',
      'CMT-10',
      'CMT-2',
    ])
    expect(store.listComments({ itemId: 'ITM-404' }).comments).toEqual([])
    expect(store.listComments({ itemId: 'ITM-1', limit: 3 }).next).toBeUndefined()

    const first = store.listComments({ limit: 2 })
    expect(first.comments.map(comment => comment.id)).toEqual(['CMT-1', 'CMT-10'])
    expect(first.next).toBeTypeOf('string')
    const second = store.listComments({ limit: 2, cursor: first.next })
    expect(second.comments.map(comment => comment.id)).toEqual(['CMT-2', 'CMT-3'])
    expect(second.next).toBeUndefined()

    const tieFirst = store.listComments({ limit: 1 })
    expect(tieFirst.comments.map(comment => comment.id)).toEqual(['CMT-1'])
    const tieSecond = store.listComments({ limit: 1, cursor: tieFirst.next })
    expect(tieSecond.comments.map(comment => comment.id)).toEqual(['CMT-10'])
    expect(tieSecond.next).toBeTypeOf('string')
  })

  it('applies the default list page size of 50 and caps explicit limits at 200', () => {
    const store = new MemoryCommentStore()
    for (let index = 1; index <= 205; index += 1) {
      seed(store, commentOf({ id: `CMT-${String(index)}`, createdAt: index }))
    }
    const defaults = store.listComments()
    expect(defaults.comments).toHaveLength(50)
    expect(defaults.next).toBeTypeOf('string')
    const max = store.listComments({ limit: 200 })
    expect(max.comments).toHaveLength(200)
    expect(max.next).toBeTypeOf('string')
    const last = store.listComments({ limit: 200, cursor: max.next })
    expect(last.comments.map(comment => comment.id)).toEqual(['CMT-201', 'CMT-202', 'CMT-203', 'CMT-204', 'CMT-205'])
    expect(last.next).toBeUndefined()
  })

  it('rejects invalid list limits and cursors with comment/invalid', () => {
    const store = new MemoryCommentStore()
    seedAt(store, 'CMT-1', 'ITM-1', 1_000)

    for (const limit of [0, 201, 1.5, 'ten' as never]) {
      const error = failureOf(() => store.listComments({ limit }))
      expect(error.code).toBe('comment/invalid')
      expect(error.details).toEqual({ field: 'limit', reason: 'limit must be an integer between 1 and 200' })
    }

    const badMalformed = Buffer.from('not json', 'utf8').toString('base64url')
    const cases: readonly [string, string][] = [
      [badMalformed, 'cursor is not valid base64url JSON'],
      [encodeCursor({}), 'cursor must encode a [createdAt, id] array'],
      [encodeCursor([1]), 'cursor must encode exactly two values'],
      [encodeCursor(['x', 'CMT-1']), 'cursor createdAt must be a finite number'],
      [Buffer.from('[1e400,"CMT-1"]', 'utf8').toString('base64url'), 'cursor createdAt must be a finite number'],
      [encodeCursor([1, 2]), 'cursor id must be a string'],
    ]
    for (const [cursor, reason] of cases) {
      const error = failureOf(() => store.listComments({ cursor }))
      expect(error.code).toBe('comment/invalid')
      expect(error.details).toEqual({ field: 'cursor', reason })
    }
  })

  it('reads events filtered by itemId, since, and limit with monotonic seq', () => {
    const store = new MemoryCommentStore()
    seedAt(store, 'CMT-1', 'ITM-1', 1_000)
    seedAt(store, 'CMT-2', 'ITM-2', 2_000)
    seedAt(store, 'CMT-3', 'ITM-1', 3_000)
    seedAt(store, 'CMT-4', 'ITM-1', 4_000)

    expect(store.readEvents().events.map(event => event.seq)).toEqual([1, 2, 3, 4])
    expect(store.readEvents({ itemId: 'ITM-1' }).events.map(event => event.seq)).toEqual([1, 3, 4])
    expect(store.readEvents({ itemId: 'ITM-404' }).events).toEqual([])
    expect(store.readEvents({ since: 2 }).events.map(event => event.seq)).toEqual([3, 4])
    expect(store.readEvents({ since: 0 }).events.map(event => event.seq)).toEqual([1, 2, 3, 4])

    const page = store.readEvents({ limit: 2 })
    expect(page.events.map(event => event.seq)).toEqual([1, 2])
    expect(page.next).toBe(2)
    const nextPage = store.readEvents({ since: page.next, limit: 2 })
    expect(nextPage.events.map(event => event.seq)).toEqual([3, 4])
    expect(nextPage.next).toBeUndefined()
    expect(store.readEvents({ limit: 4 }).next).toBeUndefined()

    for (const limit of [0, 201, 1.5]) {
      const error = failureOf(() => store.readEvents({ limit }))
      expect(error.code).toBe('comment/invalid')
      expect(error.details).toEqual({ field: 'limit', reason: 'limit must be an integer between 1 and 200' })
    }
    for (const since of [-1, 1.5, 'two' as never]) {
      const error = failureOf(() => store.readEvents({ since }))
      expect(error.code).toBe('comment/invalid')
      expect(error.details).toEqual({ field: 'since', reason: 'since must be a non-negative integer' })
    }
  })

  it('applies the default events page size of 100', () => {
    const store = new MemoryCommentStore()
    for (let index = 1; index <= 102; index += 1) {
      seed(store, commentOf({ id: `CMT-${String(index)}`, createdAt: index }))
    }
    const defaults = store.readEvents()
    expect(defaults.events).toHaveLength(100)
    expect(defaults.events[0]?.seq).toBe(1)
    expect(defaults.next).toBe(100)
    const rest = store.readEvents({ since: defaults.next })
    expect(rest.events.map(event => event.seq)).toEqual([101, 102])
    expect(rest.next).toBeUndefined()
  })
})

function seedAt(store: MemoryCommentStore, id: string, itemId: string, createdAt: number): void {
  seed(store, commentOf({ id, itemId, createdAt }))
}
