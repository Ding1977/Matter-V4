import { describe, expect, it } from 'vitest'
import { RemoteError, type RemoteErrorCode, type RemoteErrorDetailsMap } from '@deepseek-ai/dsh-typert-protocol'
import { BOT_ERROR_CODES, BotError, type BotErrorCode, type BotErrorDetailMap } from '@matter/bot'
import { ITEM_ERROR_CODES, ItemError, type ItemErrorCode, type ItemErrorDetailMap } from '@matter/item'
import { botFailureOf, botRemoteErrorOf } from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<BotErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  BotErrorDetailMap[BotErrorCode] extends RemoteErrorDetailsMap[BotErrorCode] ? true : false
>
type _ConflictDetails = Assert<
  RemoteErrorDetailsMap['bot/conflict'] extends { readonly folder: string } ? true : false
>
type _RunActiveDetails = Assert<
  RemoteErrorDetailsMap['bot/run-active'] extends { readonly itemId: string; readonly runId: string } ? true : false
>
type _ItemDetailsMerged = Assert<
  ItemErrorDetailMap[ItemErrorCode] extends RemoteErrorDetailsMap[ItemErrorCode] ? true : false
>

const BOT_DETAILS: { readonly [K in BotErrorCode]: BotErrorDetailMap[K] } = {
  'bot/not-found': { botId: 'BOT-1' },
  'bot/invalid': { field: 'name', reason: 'too long' },
  'bot/conflict': { folder: 'worker' },
  'bot/not-assigned': { itemId: 'ITM-1' },
  'bot/run-not-found': { runId: 'RUN-x' },
  'bot/run-active': { itemId: 'ITM-1', runId: 'RUN-1' },
  'bot/home-failed': { folder: 'worker', reason: 'EEXIST' },
}

function remoteOf(error: unknown): RemoteError {
  const result = botRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('bot error mapping', () => {
  it('keeps the seven bot error codes and their details in the key set', () => {
    expect(BOT_ERROR_CODES).toHaveLength(7)
    expect(Object.keys(BOT_DETAILS).sort()).toEqual([...BOT_ERROR_CODES].sort())
    expect(BOT_ERROR_CODES).toEqual([
      'bot/not-found',
      'bot/invalid',
      'bot/conflict',
      'bot/not-assigned',
      'bot/run-not-found',
      'bot/run-active',
      'bot/home-failed',
    ])
  })

  it('maps every bot/* code with its details and message', () => {
    for (const code of BOT_ERROR_CODES) {
      const details = BOT_DETAILS[code]
      const error = new BotError<BotErrorCode>(code, details, `domain ${code}`)
      expect(botFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('maps kernel ItemError failures with the item-controller rule', () => {
    expect(ITEM_ERROR_CODES).toHaveLength(18)
    const error = new ItemError('item/not-found', { itemId: 'ITM-9' }, 'missing item')
    expect(botFailureOf(error)).toBeUndefined()
    const remote = remoteOf(error)
    expect(remote.code).toBe('item/not-found')
    expect(remote.message).toBe('missing item')
    expect(remote.details).toEqual({ itemId: 'ITM-9' })
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(botFailureOf(plain)).toBeUndefined()
    expect(botRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(botFailureOf(value)).toBeUndefined()
    expect(botRemoteErrorOf(value)).toBe(value)
    expect(botFailureOf(null)).toBeUndefined()
  })
})
