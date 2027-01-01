import { describe, expect, it } from 'vitest'
import {
  MEMORY_CHANNEL,
  NotificationAdapterRegistry,
  deliverViaAdapter,
  memoryAdapter,
} from '../src/adapters.ts'
import { NotificationError } from '../src/errors.ts'
import type { AdapterSendInput, NotificationAdapter } from '../src/types.ts'
import { notificationOf } from './helpers.ts'

function failureOf(run: () => unknown): NotificationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(NotificationError)
    return error as NotificationError
  }
  throw new Error('expected a NotificationError')
}

function sendInputOf(): AdapterSendInput {
  const notification = notificationOf()
  return {
    notification,
    decisionItemId: notification.decisionItemId,
    itemTitle: 'Decision ITM-1',
  }
}

describe('notification adapters', () => {
  it('provides a built-in memory adapter that always succeeds', async () => {
    expect(MEMORY_CHANNEL).toBe('memory')
    expect(memoryAdapter.channel).toBe('memory')
    expect(memoryAdapter.send(sendInputOf())).toBeUndefined()
  })

  it('isolates adapter errors as failed outcomes with message text', async () => {
    const input = sendInputOf()
    const ok: NotificationAdapter = { channel: 'ok', send: () => undefined }
    expect(await deliverViaAdapter(ok, input)).toEqual({ status: 'delivered' })

    const asyncOk: NotificationAdapter = {
      channel: 'async-ok',
      send: () => Promise.resolve(),
    }
    expect(await deliverViaAdapter(asyncOk, input)).toEqual({ status: 'delivered' })

    const syncThrow: NotificationAdapter = {
      channel: 'sync-throw',
      send: () => {
        throw new Error('sync down')
      },
    }
    expect(await deliverViaAdapter(syncThrow, input)).toEqual({ status: 'failed', error: 'sync down' })

    const asyncThrow: NotificationAdapter = {
      channel: 'async-throw',
      send: () => Promise.reject(new Error('async down')),
    }
    expect(await deliverViaAdapter(asyncThrow, input)).toEqual({ status: 'failed', error: 'async down' })

    const unnamed: NotificationAdapter = {
      channel: 'unnamed',
      send: () => {
        throw new Error('')
      },
    }
    expect(await deliverViaAdapter(unnamed, input)).toEqual({ status: 'failed', error: 'Error' })

    const nonError: NotificationAdapter = {
      channel: 'non-error',
      send: () => {
        throw 'plain failure'
      },
    }
    expect(await deliverViaAdapter(nonError, input)).toEqual({ status: 'failed', error: 'plain failure' })
  })

  it('registers adapters by unique channel with idempotent disposers', () => {
    const registry = new NotificationAdapterRegistry()
    const first: NotificationAdapter = { channel: 'first', send: () => undefined }
    const second: NotificationAdapter = { channel: 'second', send: () => undefined }
    const disposeFirst = registry.register(first)
    registry.register(second)
    expect(registry.list()).toEqual([first, second])

    const duplicate = failureOf(() => registry.register({ channel: 'first', send: () => undefined }))
    expect(duplicate.code).toBe('notification/invalid')
    expect(duplicate.details).toEqual({ field: 'channel', reason: 'channel first is already registered' })

    const empty = failureOf(() => registry.register({ channel: '   ', send: () => undefined }))
    expect(empty.code).toBe('notification/invalid')
    expect(empty.details).toEqual({ field: 'channel', reason: 'channel must be a non-empty string' })
    const nonString = failureOf(() => registry.register({ channel: 42, send: () => undefined } as never))
    expect(nonString.code).toBe('notification/invalid')

    disposeFirst()
    expect(registry.list()).toEqual([second])
    disposeFirst()
    expect(registry.list()).toEqual([second])
  })

  it('keeps a replacement adapter when an old disposer runs after dispose', () => {
    const registry = new NotificationAdapterRegistry()
    const oldAdapter: NotificationAdapter = { channel: 'same', send: () => undefined }
    const newAdapter: NotificationAdapter = { channel: 'same', send: () => undefined }
    const disposeOld = registry.register(oldAdapter)
    registry.dispose()
    expect(registry.list()).toEqual([])
    registry.register(newAdapter)
    disposeOld()
    expect(registry.list()).toEqual([newAdapter])
    registry.dispose()
    expect(registry.list()).toEqual([])
  })
})
