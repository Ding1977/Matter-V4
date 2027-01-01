import { Context } from '@deepseek-ai/cordis'
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { CommentService } from '../src/service.ts'
import { MemoryCommentStore } from '../src/store.ts'
import type { Comment, NewCommentEvent } from '../src/types.ts'

/** Mutable test clock. */
export interface TestClock {
  value: number
  readonly read: () => number
}

/** Create a deterministic clock starting at `start`. */
export function createClock(start = 1_000): TestClock {
  const clock: TestClock = {
    value: start,
    read: () => clock.value,
  }
  return clock
}

/** Build an Item lookup that recognizes only the given ids. */
export function itemLookupOf(ids: readonly string[], seen?: string[]): { get(id: string): unknown } {
  const known = new Set(ids)
  return {
    get(id: string) {
      seen?.push(id)
      return known.has(id) ? { id } : undefined
    },
  }
}

/** Create a CommentService with an isolated store, fake Item lookup, and optional clock. */
export function createCommentService(options: {
  ids?: readonly string[]
  now?: () => number
  store?: MemoryCommentStore
  item?: { get(id: string): unknown }
  seen?: string[]
} = {}): { service: CommentService; store: MemoryCommentStore; item: { get(id: string): unknown } } {
  const store = options.store ?? new MemoryCommentStore()
  const item = options.item ?? itemLookupOf(options.ids ?? ['ITM-1', 'ITM-2'], options.seen)
  const service = new CommentService({
    store,
    item,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  return { service, store, item }
}

/** Build a Comment record with sensible defaults. */
export function commentOf(overrides: Partial<Comment> = {}): Comment {
  return {
    id: 'CMT-1',
    itemId: 'ITM-1',
    author: 'user:owner',
    body: 'hello',
    createdAt: 1_000,
    ...overrides,
  }
}

/** Build the `comment/added` event that accompanies a comment. */
export function eventOf(
  comment: Comment,
  overrides: { readonly actor?: string; readonly at?: number } = {},
): NewCommentEvent<'comment/added'> {
  return {
    kind: 'comment/added',
    itemId: comment.itemId,
    payload: {
      comment,
      actor: overrides.actor ?? comment.author,
      at: overrides.at ?? comment.createdAt,
    },
  }
}

/** Build a minimal RemoteInvocation with the given principal. */
export function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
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
    request: { namespace: 'matterComments', method: 'add', args: {} },
    service: 'matterCommentsRemote',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

/** Create a fresh Cordis context. */
export function createContext(): Context {
  return new Context()
}
