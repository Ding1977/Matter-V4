import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import { CommentError } from '../src/errors.ts'
import {
  CommentRemoteService,
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
} from '../src/remote.ts'
import type { CommentService } from '../src/service.ts'
import type { AddCommentRequest } from '../src/types.ts'
import {
  createClock,
  createCommentService,
  invocationOf,
  itemLookupOf,
} from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly remote: CommentRemoteService
  readonly service: CommentService
  readonly clock: ReturnType<typeof createClock>
}

function createHost(): TestHost {
  const ctx = new Context()
  const clock = createClock()
  const { service } = createCommentService({
    now: clock.read,
    item: itemLookupOf(['ITM-1', 'ITM-2']),
  })
  const remote = new CommentRemoteService(ctx, { comments: service, resolveCaller })
  return { ctx, remote, service, clock }
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): CommentRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterCommentsRemote') as CommentRemoteService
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

describe('CommentRemoteService', () => {
  it('registers the matterComments namespace and runs three-method round trips', async () => {
    const host = createHost()
    expect(OWNER_ACTOR).toBe('user:owner')
    expect(host.ctx.reflect.get('matterCommentsRemote')).toBeInstanceOf(CommentRemoteService)

    const first = await host.remote.add('ITM-1', { body: 'hello' })
    expect(first).toEqual({
      id: 'CMT-1',
      itemId: 'ITM-1',
      author: 'user:owner',
      body: 'hello',
      createdAt: 1_000,
    })
    expect(await host.remote.list()).toEqual({ comments: [first] })
    expect(await host.remote.events()).toEqual({
      events: [{
        seq: 1,
        kind: 'comment/added',
        itemId: 'ITM-1',
        payload: { comment: first, actor: 'user:owner', at: 1_000 },
      }],
    })

    host.clock.value = 2_000
    const second = await host.remote.add('ITM-2', { body: 'second' })
    expect(second.id).toBe('CMT-2')
    const listed = await host.remote.list({ itemId: 'ITM-1', limit: 1 })
    expect(listed).toEqual({ comments: [first] })
    const events = await host.remote.events({ itemId: 'ITM-2', since: 0, limit: 10 })
    expect(events.events.map(event => event.seq)).toEqual([2])
    expect(events.next).toBeUndefined()
    const serialized = JSON.parse(JSON.stringify(await host.remote.list()))
    expect(serialized).toEqual(await host.remote.list())
  })

  it('derives the author from the invocation principal and ignores forged request fields', async () => {
    const host = createHost()
    const memberRemote = scoped(host, { kind: 'member', id: 'MEM-1' })
    const memberComment = await memberRemote.add('ITM-1', { body: 'member note' })
    expect(memberComment.author).toBe('user:MEM-1')
    expect(await memberRemote.list()).toEqual({ comments: [memberComment] })
    expect(await memberRemote.events()).toEqual({
      events: [{
        seq: 1,
        kind: 'comment/added',
        itemId: 'ITM-1',
        payload: { comment: memberComment, actor: 'user:MEM-1', at: 1_000 },
      }],
    })

    const ownerRemote = scoped(host, { kind: 'owner' })
    expect((await ownerRemote.add('ITM-1', { body: 'owner note' })).author).toBe('user:owner')
    const botRemote = scoped(host, { kind: 'bot', id: 'BOT-7' })
    expect((await botRemote.add('ITM-1', { body: 'bot note' })).author).toBe('bot:BOT-7')

    const forged = {
      body: 'forged',
      author: 'user:fake',
      actor: 'user:fake',
      createdAt: 1,
    } as AddCommentRequest & { readonly author: string; readonly actor: string; readonly createdAt: number }
    const created = await host.remote.add('ITM-1', forged)
    expect(created.author).toBe('user:owner')
    expect(created.createdAt).toBe(1_000)
    expect(created.body).toBe('forged')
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
    await expect(mystery.add('ITM-1', { body: 'hi' })).rejects.toBeInstanceOf(UnknownPrincipalError)
    await expect(mystery.list()).rejects.toBeInstanceOf(UnknownPrincipalError)
    await expect(mystery.events()).rejects.toBeInstanceOf(UnknownPrincipalError)
    expect(host.service.list().comments).toEqual([])
  })

  it('maps comment errors onto RemoteError and passes other errors through', async () => {
    const host = createHost()
    const invalid = await remoteFailure(host.remote.add('ITM-1', { body: '   ' }))
    expect(invalid.code).toBe('comment/invalid')
    expect(invalid.details).toEqual({ field: 'body', reason: 'body must be a non-empty string' })

    const missing = await remoteFailure(host.remote.add('ITM-404', { body: 'hi' }))
    expect(missing.code).toBe('comment/item-not-found')
    expect(missing.details).toEqual({ itemId: 'ITM-404' })

    const broken = new CommentRemoteService(new Context(), {
      comments: {
        add: () => {
          throw new Error('unexpected failure')
        },
        list: () => {
          throw new Error('unexpected failure')
        },
        events: () => {
          throw new Error('unexpected failure')
        },
      } as never,
      resolveCaller,
    })
    await expect(broken.add('ITM-1', { body: 'hi' })).rejects.toThrow('unexpected failure')
    await expect(broken.list()).rejects.toThrow('unexpected failure')
    await expect(broken.events()).rejects.toThrow('unexpected failure')

    const failingActor = new CommentRemoteService(new Context(), {
      comments: host.service,
      resolveCaller: () => {
        throw new CommentError('comment/invalid', { field: 'body', reason: 'bad' })
      },
    })
    const mapped = await remoteFailure(failingActor.list())
    expect(mapped.code).toBe('comment/invalid')
    const failingAddActor = new CommentRemoteService(new Context(), {
      comments: host.service,
      resolveCaller: () => {
        throw new CommentError('comment/invalid', { field: 'body', reason: 'bad' })
      },
    })
    await remoteFailure(failingAddActor.add('ITM-1', { body: 'hi' }))
  })
})
