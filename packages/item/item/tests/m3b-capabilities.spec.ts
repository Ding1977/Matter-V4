import { describe, expect, it } from 'vitest'
import { validateFieldValues } from '../src/validate.ts'
import {
  BUILTIN_CAPABILITIES,
  dependencyCapability,
  geoCapability,
  registerBuiltinCapabilities,
  scheduleCapability,
} from '../src/capabilities.ts'
import { isItemError } from '../src/errors.ts'
import { CapabilityRegistry } from '../src/registry.ts'
import { ItemService } from '../src/service.ts'
import { MemoryItemStore } from '../src/store.ts'
import type { Capability } from '../src/types.ts'

function setup() {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry({ attachedItemIds: id => store.attachedItemIds(id) })
  registerBuiltinCapabilities(registry)
  const service = new ItemService({ store, registry })
  return { store, registry, service }
}

function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

function registerField(field: Capability['fields'][string]): { code: string; details: unknown } {
  const registry = new CapabilityRegistry()
  return codeOf(() => registry.register({ id: 'custom', label: 'Custom', version: 1, fields: { value: field } }))
}

describe('M3b builtin capabilities', () => {
  it('appends dependency, geo, and schedule as the ninth, tenth, and eleventh builtins', () => {
    expect(BUILTIN_CAPABILITIES).toHaveLength(13)
    expect(BUILTIN_CAPABILITIES.map(capability => capability.id)).toEqual([
      'children',
      'cycle',
      'phase',
      'milestone',
      'acceptance',
      'progress',
      'decision',
      'document',
      'dependency',
      'geo',
      'schedule',
      'assignment',
      'priority',
    ])
    expect(BUILTIN_CAPABILITIES[8]).toBe(dependencyCapability)
    expect(BUILTIN_CAPABILITIES[9]).toBe(geoCapability)
    expect(BUILTIN_CAPABILITIES[10]).toBe(scheduleCapability)
  })

  it('declares the new capabilities without required fields, derive, or dependsOn', () => {
    const { registry } = setup()
    expect(registry.list()).toHaveLength(13)
    expect(dependencyCapability).toEqual({
      id: 'dependency',
      label: '依赖关系',
      description: '该 Item 被哪些 Item 阻塞；元素为 Item id，单方向',
      fields: { blockedBy: { type: 'string[]' } },
      version: 1,
    })
    expect(geoCapability).toEqual({
      id: 'geo',
      label: '位置',
      description: '经纬度坐标与可选展示名',
      fields: {
        lat: { type: 'number', min: -90, max: 90 },
        lng: { type: 'number', min: -180, max: 180 },
        label: { type: 'string' },
      },
      version: 1,
    })
    expect(scheduleCapability).toEqual({
      id: 'schedule',
      label: '排期',
      description: 'Item 自身的计划起止',
      fields: {
        start: { type: 'date' },
        end: { type: 'date' },
      },
      version: 1,
    })
    for (const capability of [dependencyCapability, geoCapability, scheduleCapability]) {
      expect(capability.dependsOn).toBeUndefined()
      expect(capability.derive).toBeUndefined()
      expect(capability.version).toBe(1)
      for (const field of Object.values(capability.fields)) {
        expect(field.required).toBeUndefined()
      }
    }
  })

  it('writes dependency, geo, and schedule fields', () => {
    const { service } = setup()
    const item = service.create({ title: 'Item', actor: 'user:1' })
    const withDependency = service.attach(item.id, 'dependency', {
      values: { blockedBy: ['ITM-10', 'ITM-11'] },
      actor: 'user:1',
    })
    expect(withDependency.fields.dependency).toEqual({ blockedBy: ['ITM-10', 'ITM-11'] })
    const withGeo = service.attach(item.id, 'geo', {
      values: { lat: 31.23, lng: 121.47 },
      actor: 'user:1',
    })
    expect(withGeo.fields.geo).toEqual({ lat: 31.23, lng: 121.47 })
    const withLabel = service.setFields(item.id, 'geo', {
      values: { label: '上海' },
      actor: 'user:1',
    })
    expect(withLabel.fields.geo).toEqual({ lat: 31.23, lng: 121.47, label: '上海' })
    const withSchedule = service.attach(item.id, 'schedule', {
      values: { start: '2027-01-01', end: '2027-01-15' },
      actor: 'user:1',
    })
    expect(withSchedule.fields.schedule).toEqual({ start: '2027-01-01', end: '2027-01-15' })
  })
})

describe('FieldDef min and max', () => {
  it('accepts bounds at the inclusive edges of geo.lat and geo.lng', () => {
    const { service } = setup()
    const item = service.create({ title: 'Edge', capabilities: ['geo'], actor: 'user:1' })
    for (const values of [
      { lat: -90, lng: -180 },
      { lat: 90, lng: 180 },
      { lat: 0, lng: 0 },
    ]) {
      const updated = service.setFields(item.id, 'geo', { values, actor: 'user:1' })
      expect(updated.fields.geo).toEqual(values)
    }
  })

  it('rejects out-of-range lat and lng as item/field-invalid', () => {
    const { service } = setup()
    const item = service.create({ title: 'Out', capabilities: ['geo'], actor: 'user:1' })
    for (const [field, value] of [['lat', 91], ['lat', -91], ['lng', -181], ['lng', 181]] as const) {
      const { code, details } = codeOf(() => {
        service.setFields(item.id, 'geo', { values: { [field]: value }, actor: 'user:1' })
      })
      expect(code).toBe('item/field-invalid')
      expect(details).toMatchObject({ capabilityId: 'geo', field })
      expect((details as { reason: string }).reason.length).toBeGreaterThan(0)
    }
  })

  it('applies only the declared bound when one of min or max is absent', () => {
    const registry = new CapabilityRegistry()
    registry.register({
      id: 'lower',
      label: 'Lower',
      version: 1,
      fields: { score: { type: 'number', min: 0 } },
    })
    registry.register({
      id: 'upper',
      label: 'Upper',
      version: 1,
      fields: { score: { type: 'number', max: 10 } },
    })
    const store = new MemoryItemStore()
    const service = new ItemService({ store, registry })
    const item = service.create({ title: 'Bounds', capabilities: ['lower', 'upper'], actor: 'user:1' })
    expect(service.setFields(item.id, 'lower', { values: { score: 100 }, actor: 'user:1' }).fields.lower).toEqual({ score: 100 })
    expect(service.setFields(item.id, 'upper', { values: { score: -100 }, actor: 'user:1' }).fields.upper).toEqual({ score: -100 })
    expect(codeOf(() => service.setFields(item.id, 'lower', { values: { score: -1 }, actor: 'user:1' })).code)
      .toBe('item/field-invalid')
    expect(codeOf(() => service.setFields(item.id, 'upper', { values: { score: 11 }, actor: 'user:1' })).code)
      .toBe('item/field-invalid')
  })

  it('ignores min and max on non-number field types when validating values', () => {
    const fields = { name: { type: 'string' as const, min: 0, max: 1 } }
    expect(validateFieldValues('custom', fields, { name: 'any' })).toEqual({ name: 'any' })
  })

  it('rejects min and max on non-number fields at registration', () => {
    expect(registerField({ type: 'string', min: 0 }).code).toBe('capability/invalid')
    expect(registerField({ type: 'string', max: 1 }).code).toBe('capability/invalid')
    expect(registerField({ type: 'date', min: 0, max: 1 }).code).toBe('capability/invalid')
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '1' as never])(
    'rejects non-finite min %j at registration',
    min => {
      expect(registerField({ type: 'number', min }).code).toBe('capability/invalid')
    },
  )

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '1' as never])(
    'rejects non-finite max %j at registration',
    max => {
      expect(registerField({ type: 'number', max }).code).toBe('capability/invalid')
    },
  )

  it('rejects min greater than max at registration', () => {
    const { code, details } = registerField({ type: 'number', min: 10, max: 0 })
    expect(code).toBe('capability/invalid')
    expect(details).toMatchObject({ capabilityId: 'custom' })
    const registry = new CapabilityRegistry()
    registry.register({ id: 'equal', label: 'Equal', version: 1, fields: { value: { type: 'number', min: 5, max: 5 } } })
    expect(registry.get('equal')?.fields.value).toEqual({ type: 'number', min: 5, max: 5 })
  })
})
