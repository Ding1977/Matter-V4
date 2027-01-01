import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import { NotificationError } from '../src/errors.ts'
import {
  NotificationRemoteService,
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
} from '../src/remote.ts'
import { NotificationService } from '../src/service.ts'
import { MemoryNotificationStore } from '../src/store.ts'
import { createClock, invocationOf, notificationOf } from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly remote: NotificationRemoteService
  readonly service: NotificationService
  readonly store: MemoryNotificationStore
  readonly clock: ReturnType<typeof createClock>
}

function createHost(): TestHost {
  const ctx = new Context()
  const clock = createClock()
  const store = new MemoryNotificationStore()
  store.insertNotification(notificationOf())
  const service = new NotificationService({ store, now: clock.read })
  const remote = new NotificationRemoteService(ctx, { notifications: service, resolveCaller })
  return { ctx, remote, service, store, clock }
}

function scoped(
  host: TestHost,
  principal: { readonly kind: string; readonly id?: string },
): NotificationRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterNotificationsRemote') as NotificationRemoteService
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

describe('NotificationRemoteService', () => {
  it('registers the matterNotifications namespace and runs two-method round trips', async () => {
    const host = createHost()
    expect(OWNER_ACTOR).toBe('user:owner')
    expect(host.ctx.reflect.get('matterNotificationsRemote')).toBeInstanceOf(NotificationRemoteService)

    const list = await host.remote.list()
    expect(list).toEqual({ notifications: [notificationOf()] })
    expect(await host.remote.list({ limit: 10 })).toEqual(list)

    host.clock.value = 2_000
    const acked = await host.remote.ack('NTF-1')
    expect(acked).toEqual({ ...notificationOf(), ackAt: 2_000 })
    host.clock.value = 3_000
    expect(await host.remote.ack('NTF-1')).toEqual(acked)
    const serialized = JSON.parse(JSON.stringify(await host.remote.list()))
    expect(serialized).toEqual(await host.remote.list())
  })

  it('validates the invocation principal on both methods', async () => {
    const host = createHost()
    const member = scoped(host, { kind: 'member', id: 'MEM-1' })
    expect(await member.list()).toEqual({ notifications: [notificationOf()] })
    expect((await member.ack('NTF-1')).ackAt).toBe(1_000)
    const bot = scoped(host, { kind: 'bot', id: 'BOT-7' })
    expect(await bot.list()).toEqual({ notifications: [{ ...notificationOf(), ackAt: 1_000 }] })
    const owner = scoped(host, { kind: 'owner' })
    expect(await owner.list()).toEqual({ notifications: [{ ...notificationOf(), ackAt: 1_000 }] })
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
    await expect(mystery.list()).rejects.toBeInstanceOf(UnknownPrincipalError)
    await expect(mystery.ack('NTF-1')).rejects.toBeInstanceOf(UnknownPrincipalError)
    expect(host.store.getNotification('NTF-1')?.ackAt).toBeUndefined()
  })

  it('maps notification errors onto RemoteError and passes other errors through', async () => {
    const host = createHost()
    const missing = await remoteFailure(host.remote.ack('NTF-404'))
    expect(missing.code).toBe('notification/not-found')
    expect(missing.details).toEqual({ notificationId: 'NTF-404' })

    const broken = new NotificationRemoteService(new Context(), {
      notifications: {
        list: () => {
          throw new Error('unexpected list failure')
        },
        ack: () => {
          throw new Error('unexpected ack failure')
        },
      } as never,
      resolveCaller,
    })
    await expect(broken.list()).rejects.toThrow('unexpected list failure')
    await expect(broken.ack('NTF-1')).rejects.toThrow('unexpected ack failure')

    const failingListActor = new NotificationRemoteService(new Context(), {
      notifications: host.service,
      resolveCaller: () => {
        throw new NotificationError('notification/invalid', { field: 'limit', reason: 'bad' })
      },
    })
    const mappedList = await remoteFailure(failingListActor.list())
    expect(mappedList.code).toBe('notification/invalid')
    const failingAckActor = new NotificationRemoteService(new Context(), {
      notifications: host.service,
      resolveCaller: () => {
        throw new NotificationError('notification/invalid', { field: 'limit', reason: 'bad' })
      },
    })
    const mappedAck = await remoteFailure(failingAckActor.ack('NTF-1'))
    expect(mappedAck.code).toBe('notification/invalid')
  })
})
