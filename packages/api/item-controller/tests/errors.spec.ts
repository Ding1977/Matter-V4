import { describe, expect, it } from 'vitest'
import { RemoteError, type RemoteErrorCode, type RemoteErrorDetailsMap } from '@deepseek-ai/dsh-typert-protocol'
import { ITEM_ERROR_CODES, ItemError, type ItemErrorCode, type ItemErrorDetailMap } from '@matter/item'
import { itemFailureOf, itemRemoteErrorOf } from '../src/index.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<ItemErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  ItemErrorDetailMap[ItemErrorCode] extends RemoteErrorDetailsMap[ItemErrorCode] ? true : false
>
type _ConflictDetails = Assert<
  RemoteErrorDetailsMap['item/conflict'] extends { readonly itemId: string; readonly rev: number } ? true : false
>

const DETAILS: { readonly [K in ItemErrorCode]: ItemErrorDetailMap[K] } = {
  'item/not-found': { itemId: 'ITM-1' },
  'item/invalid': { field: 'title', reason: 'too long' },
  'item/conflict': { itemId: 'ITM-1', rev: 3 },
  'item/transition-invalid': { itemId: 'ITM-1', from: 'todo', to: 'done' },
  'item/cycle': { itemId: 'ITM-1', parentId: 'ITM-2' },
  'item/parent-not-found': { parentId: 'ITM-9' },
  'item/field-unknown': { capabilityId: 'cycle', field: 'nope' },
  'item/field-invalid': { capabilityId: 'cycle', field: 'start', reason: 'bad date' },
  'item/field-required': { capabilityId: 'cycle', field: 'start' },
  'capability/unknown': { capabilityId: 'nope' },
  'capability/duplicate': { capabilityId: 'cycle' },
  'capability/invalid': { capabilityId: 'cycle', reason: 'bad descriptor' },
  'capability/dependency-missing': { capabilityId: 'cycle', missing: ['parent'] },
  'capability/already-attached': { itemId: 'ITM-1', capabilityId: 'cycle' },
  'capability/not-attached': { itemId: 'ITM-1', capabilityId: 'cycle' },
  'capability/in-use': { capabilityId: 'cycle', usedBy: ['ITM-1'] },
  'capability/no-derive': { capabilityId: 'cycle' },
  'capability/derive-failed': { itemId: 'ITM-1', capabilityId: 'cycle', reason: 'boom' },
}

function remoteOf(error: unknown): RemoteError {
  const result = itemRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('kernel error mapping', () => {
  it('maps all 18 kernel error codes with their details', () => {
    expect(ITEM_ERROR_CODES).toHaveLength(18)
    for (const code of ITEM_ERROR_CODES) {
      const details = DETAILS[code]
      const error = new ItemError<ItemErrorCode>(code, details, `kernel ${code}`)
      expect(itemFailureOf(error)).toEqual({ code, message: `kernel ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`kernel ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('preserves conflict, field-invalid, and capability/unknown details', () => {
    const conflict = remoteOf(new ItemError('item/conflict', { itemId: 'ITM-1', rev: 3 }, 'stale rev'))
    expect(conflict.code).toBe('item/conflict')
    expect(conflict.details).toEqual({ itemId: 'ITM-1', rev: 3 })

    const fieldInvalid = remoteOf(new ItemError('item/field-invalid', DETAILS['item/field-invalid']))
    expect(fieldInvalid.code).toBe('item/field-invalid')
    expect(fieldInvalid.details).toEqual({ capabilityId: 'cycle', field: 'start', reason: 'bad date' })

    const unknownCapability = remoteOf(new ItemError('capability/unknown', DETAILS['capability/unknown']))
    expect(unknownCapability.code).toBe('capability/unknown')
    expect(unknownCapability.details).toEqual({ capabilityId: 'nope' })
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(itemFailureOf(plain)).toBeUndefined()
    expect(itemRemoteErrorOf(plain)).toBe(plain)

    const value = { reason: 'not an error' }
    expect(itemFailureOf(value)).toBeUndefined()
    expect(itemRemoteErrorOf(value)).toBe(value)
    expect(itemFailureOf(null)).toBeUndefined()
  })
})
