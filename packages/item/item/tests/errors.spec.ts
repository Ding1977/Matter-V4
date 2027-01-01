import { describe, expect, it } from 'vitest'
import {
  ITEM_ERROR_CODES,
  ItemError,
  isItemError,
  type ItemErrorDetailMap,
} from '../src/errors.ts'

describe('ItemError', () => {
  it('exposes code, message, and details', () => {
    const error = new ItemError('item/conflict', { itemId: 'ITM-1', rev: 3 })
    expect(error.code).toBe('item/conflict')
    expect(error.message).toBe('item/conflict')
    expect(error.details).toEqual({ itemId: 'ITM-1', rev: 3 })
    expect(error.name).toBe('ItemError')
  })

  it('accepts a custom message', () => {
    const error = new ItemError('item/not-found', { itemId: 'ITM-2' }, 'missing')
    expect(error.message).toBe('missing')
  })

  it('serializes to the JSON-safe shape', () => {
    const error = new ItemError('item/transition-invalid', { itemId: 'ITM-1', from: 'done', to: 'canceled' })
    expect(JSON.parse(JSON.stringify(error))).toEqual({
      code: 'item/transition-invalid',
      message: 'item/transition-invalid',
      details: { itemId: 'ITM-1', from: 'done', to: 'canceled' },
    })
  })

  it('guards kernel errors', () => {
    expect(isItemError(new ItemError('item/not-found', { itemId: 'ITM-1' }))).toBe(true)
    expect(isItemError(new Error('x'))).toBe(false)
    expect(isItemError(null)).toBe(false)
  })

  it('declares unique error codes with matching detail shapes', () => {
    const seen = new Set<string>(ITEM_ERROR_CODES)
    expect(seen.size).toBe(ITEM_ERROR_CODES.length)
    const shapes: { [K in keyof ItemErrorDetailMap]: ItemErrorDetailMap[K] } = {
      'item/not-found': { itemId: 'ITM-1' },
      'item/invalid': { reason: 'empty' },
      'item/conflict': { itemId: 'ITM-1', rev: 1 },
      'item/transition-invalid': { itemId: 'ITM-1', from: 'todo', to: 'done' },
      'item/cycle': { itemId: 'ITM-1', parentId: 'ITM-2' },
      'item/parent-not-found': { parentId: 'ITM-9' },
      'item/field-unknown': { capabilityId: 'cycle', field: 'nope' },
      'item/field-invalid': { capabilityId: 'cycle', field: 'start', reason: 'bad date' },
      'item/field-required': { capabilityId: 'cycle', field: 'start' },
      'capability/unknown': { capabilityId: 'missing' },
      'capability/duplicate': { capabilityId: 'cycle' },
      'capability/invalid': { reason: 'bad id' },
      'capability/dependency-missing': { capabilityId: 'progress', missing: ['children'] },
      'capability/already-attached': { itemId: 'ITM-1', capabilityId: 'cycle' },
      'capability/not-attached': { itemId: 'ITM-1', capabilityId: 'cycle' },
      'capability/in-use': { capabilityId: 'children', usedBy: ['progress'] },
      'capability/no-derive': { capabilityId: 'cycle' },
      'capability/derive-failed': { itemId: 'ITM-1', capabilityId: 'progress', reason: 'boom' },
    }
    expect(Object.keys(shapes).sort()).toEqual([...ITEM_ERROR_CODES].sort())
  })
})
