import { describe, expect, it } from 'vitest'
import { BUILTIN_CAPABILITIES, priorityCapability, registerBuiltinCapabilities } from '../src/capabilities.ts'
import { isItemError } from '../src/errors.ts'
import { CapabilityRegistry } from '../src/registry.ts'
import { ItemService } from '../src/service.ts'
import { MemoryItemStore } from '../src/store.ts'

function setup() {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry({ attachedItemIds: id => store.attachedItemIds(id) })
  registerBuiltinCapabilities(registry)
  const service = new ItemService({ store, registry })
  return { store, registry, service }
}

function errorCode(fn: () => void): string {
  try {
    fn()
  } catch (error) {
    if (isItemError(error)) return error.code
    throw error
  }
  throw new Error('expected function to throw')
}

describe('priority capability', () => {
  it('registers as the thirteenth builtin after assignment', () => {
    const { registry } = setup()
    expect(registry.list()).toHaveLength(13)
    expect(BUILTIN_CAPABILITIES).toHaveLength(13)
    expect(BUILTIN_CAPABILITIES[12]).toBe(priorityCapability)
    expect(registry.get('priority')).toEqual(priorityCapability)
    expect(priorityCapability).toEqual({
      id: 'priority',
      label: '优先级',
      description: '事项的优先级',
      fields: {
        level: { type: 'enum', enum: ['none', 'low', 'medium', 'high', 'urgent'], default: 'none' },
      },
      version: 1,
    })
    expect(priorityCapability.dependsOn).toBeUndefined()
    expect(priorityCapability.derive).toBeUndefined()
  })

  it('defaults level to none on attach and accepts every priority value', () => {
    const { service } = setup()
    const item = service.create({ title: 'Item', actor: 'user:1' })
    const attached = service.attach(item.id, 'priority', { actor: 'user:1' })
    expect(attached.fields.priority).toEqual({ level: 'none' })

    for (const level of ['low', 'medium', 'high', 'urgent', 'none']) {
      const updated = service.setFields(item.id, 'priority', { values: { level }, actor: 'user:1' })
      expect(updated.fields.priority).toEqual({ level })
      const listed = service.list({ where: [{ path: 'priority.level', op: 'eq', value: level }] })
      expect(listed.items.map(entry => entry.id)).toEqual([item.id])
    }
  })

  it('creates with an explicit level and rejects invalid values', () => {
    const { service, store } = setup()
    const urgent = service.create({
      title: 'Urgent',
      capabilities: ['priority'],
      fields: { priority: { level: 'urgent' } },
      actor: 'user:1',
    })
    expect(urgent.fields.priority).toEqual({ level: 'urgent' })
    const invalid = service.create({ title: 'Invalid', actor: 'user:1' })
    expect(errorCode(() => {
      service.setFields(invalid.id, 'priority', { values: { level: 'urgent' }, actor: 'user:1' })
    })).toBe('capability/not-attached')
    service.attach(invalid.id, 'priority', { actor: 'user:1' })
    expect(errorCode(() => {
      service.setFields(invalid.id, 'priority', { values: { level: 'critical' }, actor: 'user:1' })
    })).toBe('item/field-invalid')
    expect(store.attachedItemIds('priority')).toEqual([urgent.id, invalid.id])

    const detached = service.detach(urgent.id, 'priority', { actor: 'user:1' })
    expect(detached.fields.priority).toBeUndefined()
    expect(detached.capabilities).toEqual([])
  })
})
