import { describe, expect, it } from 'vitest'
import { isItemError } from '../src/errors.ts'
import type { FieldDef } from '../src/types.ts'
import { validateFieldValues } from '../src/validate.ts'

function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

function validate(fields: Record<string, FieldDef>, values: Record<string, unknown>) {
  return validateFieldValues('cycle', fields, values)
}

describe('validateFieldValues', () => {
  it('accepts valid values for every field type', () => {
    const fields: Record<string, FieldDef> = {
      name: { type: 'string' },
      count: { type: 'number' },
      done: { type: 'boolean' },
      start: { type: 'date' },
      kind: { type: 'enum', enum: ['task', 'bug'] },
      tags: { type: 'string[]' },
      parent: { type: 'ref', ref: 'item' },
      meta: { type: 'object' },
    }
    const values = {
      name: 'x',
      count: 0,
      done: false,
      start: '2026-12-31T00:00:00.000Z',
      kind: 'task',
      tags: ['a', 'b'],
      parent: 'ITM-1',
      meta: { nested: true },
    }
    expect(validate(fields, values)).toEqual(values)
  })

  it('rejects invalid values for every field type', () => {
    const cases: Array<[FieldDef, unknown]> = [
      [{ type: 'string' }, 1],
      [{ type: 'number' }, '1'],
      [{ type: 'number' }, Number.NaN],
      [{ type: 'number' }, Number.POSITIVE_INFINITY],
      [{ type: 'boolean' }, 'true'],
      [{ type: 'date' }, 'not-a-date'],
      [{ type: 'date' }, 123],
      [{ type: 'enum', enum: ['a'] }, 1],
      [{ type: 'string[]' }, 'a'],
      [{ type: 'string[]' }, ['a', 1]],
      [{ type: 'ref', ref: 'item' }, 1],
      [{ type: 'object' }, null],
      [{ type: 'object' }, []],
      [{ type: 'object' }, 'x'],
    ]
    for (const [def, value] of cases) {
      const { code, details } = codeOf(() => validate({ field: def }, { field: value }))
      expect(code).toBe('item/field-invalid')
      expect(details).toMatchObject({ capabilityId: 'cycle', field: 'field' })
    }
  })

  it('rejects invalid enum members', () => {
    const { code, details } = codeOf(() => validate({ kind: { type: 'enum', enum: ['a', 'b'] } }, { kind: 'c' }))
    expect(code).toBe('item/field-invalid')
    expect(details).toMatchObject({ capabilityId: 'cycle', field: 'kind' })
  })

  it('rejects enum values when no enum members are declared', () => {
    const { code, details } = codeOf(() => validate({ kind: { type: 'enum' } }, { kind: 'a' }))
    expect(code).toBe('item/field-invalid')
    expect(details).toEqual({ capabilityId: 'cycle', field: 'kind', reason: 'expected one of ' })
  })

  it('rejects unknown types', () => {
    const { code, details } = codeOf(() => validate({ x: { type: 'nope' as never } }, { x: 1 }))
    expect(code).toBe('item/field-invalid')
    expect(details).toMatchObject({ capabilityId: 'cycle', field: 'x' })
  })

  it('rejects undeclared keys', () => {
    const { code, details } = codeOf(() => validate({ name: { type: 'string' } }, { name: 'a', extra: 1 }))
    expect(code).toBe('item/field-unknown')
    expect(details).toEqual({ capabilityId: 'cycle', field: 'extra' })
  })

  it('rejects missing required fields', () => {
    const { code, details } = codeOf(() => validate({ name: { type: 'string', required: true } }, {}))
    expect(code).toBe('item/field-required')
    expect(details).toEqual({ capabilityId: 'cycle', field: 'name' })
  })

  it('accepts required fields when present', () => {
    expect(validate({ name: { type: 'string', required: true } }, { name: 'a' })).toEqual({ name: 'a' })
  })

  it('treats undefined as missing for required fields', () => {
    const { code } = codeOf(() => validate({ name: { type: 'string', required: true } }, { name: undefined }))
    expect(code).toBe('item/field-required')
  })

  it('applies defaults when values are omitted', () => {
    const fields: Record<string, FieldDef> = {
      status: { type: 'string', default: 'new' },
      count: { type: 'number', default: 0 },
    }
    expect(validate(fields, {})).toEqual({ status: 'new', count: 0 })
  })

  it('prefers provided values over defaults', () => {
    const fields: Record<string, FieldDef> = { status: { type: 'string', default: 'new' } }
    expect(validate(fields, { status: 'done' })).toEqual({ status: 'done' })
  })

  it('omits unspecified optional fields and returns a new object', () => {
    const fields: Record<string, FieldDef> = { name: { type: 'string' }, note: { type: 'string' } }
    const values = { name: 'a' }
    const result = validate(fields, values)
    expect(result).toEqual({ name: 'a' })
    expect('note' in result).toBe(false)
    expect(result).not.toBe(values)
  })

  it('accepts empty values when nothing is required', () => {
    expect(validate({ name: { type: 'string' } }, {})).toEqual({})
    expect(validate({}, {})).toEqual({})
  })
})
