/** Validation of capability field values against declared field definitions. */
import { ItemError } from './errors.ts'
import type { FieldDef } from './types.ts'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkValue(def: FieldDef, value: unknown): string | undefined {
  switch (def.type) {
    case 'string':
      return typeof value === 'string' ? undefined : 'expected string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? undefined : 'expected finite number'
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'expected boolean'
    case 'date':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? undefined : 'expected ISO 8601 date string'
    case 'enum': {
      if (typeof value !== 'string') return 'expected string enum value'
      const allowed = def.enum ?? []
      return allowed.includes(value) ? undefined : `expected one of ${allowed.join(', ')}`
    }
    case 'string[]':
      return Array.isArray(value) && value.every(entry => typeof entry === 'string') ? undefined : 'expected string array'
    case 'ref':
      return typeof value === 'string' ? undefined : 'expected ref string'
    case 'object':
      return isPlainObject(value) ? undefined : 'expected object'
    default:
      return `unknown field type ${String((def as { type?: unknown }).type)}`
  }
}

/**
 * Validate values against a capability's field definitions; returns values with defaults applied.
 *
 * Rejects undeclared keys, invalid types, and missing required fields; `undefined` values count as
 * missing and are never copied into the result.
 */
export function validateFieldValues(
  capabilityId: string,
  fields: Readonly<Record<string, FieldDef>>,
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  for (const key of Object.keys(values)) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) {
      throw new ItemError('item/field-unknown', { capabilityId, field: key })
    }
  }

  const result: Record<string, unknown> = {}
  for (const [name, def] of Object.entries(fields)) {
    const value = values[name]
    if (value !== undefined) {
      const reason = checkValue(def, value)
      if (reason !== undefined) throw new ItemError('item/field-invalid', { capabilityId, field: name, reason })
      result[name] = value
      continue
    }
    if (def.default !== undefined) {
      result[name] = def.default
      continue
    }
    if (def.required === true) throw new ItemError('item/field-required', { capabilityId, field: name })
  }
  return result
}
