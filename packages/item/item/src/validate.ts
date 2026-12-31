/** Validation of capability field values against declared field definitions. */
import { z, type ZodType } from 'zod'
import { ItemError } from './errors.ts'
import type { FieldDef } from './types.ts'

function schemaFor(def: FieldDef): ZodType | undefined {
  switch (def.type) {
    case 'string':
      return z.string()
    case 'number': {
      let schema = z.number()
      if (def.min !== undefined) schema = schema.min(def.min)
      if (def.max !== undefined) schema = schema.max(def.max)
      return schema
    }
    case 'boolean':
      return z.boolean()
    case 'date':
      return z.string().refine(value => !Number.isNaN(Date.parse(value)), { message: 'expected ISO 8601 date string' })
    case 'enum':
      return z.enum((def.enum ?? []) as [string, ...string[]])
    case 'string[]':
      return z.array(z.string())
    case 'ref':
      return z.string()
    case 'object':
      return z.record(z.string(), z.unknown())
    default:
      return undefined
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
    if (value === undefined) {
      if (def.default !== undefined) {
        result[name] = def.default
        continue
      }
      if (def.required === true) throw new ItemError('item/field-required', { capabilityId, field: name })
      continue
    }
    const schema = schemaFor(def)
    if (schema === undefined) {
      throw new ItemError('item/field-invalid', {
        capabilityId,
        field: name,
        reason: `unknown field type ${String(def.type)}`,
      })
    }
    const parsed = z.object({ [name]: schema }).safeParse({ [name]: value })
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      throw new ItemError('item/field-invalid', {
        capabilityId,
        field: String(issue.path[0]),
        reason: issue.message,
      })
    }
    result[name] = parsed.data[name]
  }
  return result
}
