import { describe, expect, it } from 'vitest'
import { isItemError } from '../src/errors.ts'
import { CapabilityRegistry } from '../src/registry.ts'
import type { Capability } from '../src/types.ts'

function base(id = 'cycle', extra: Partial<Capability> = {}): Capability {
  return { id, label: 'Cycle', fields: {}, version: 1, ...extra }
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

describe('CapabilityRegistry', () => {
  it('registers and returns the same capability object', () => {
    const registry = new CapabilityRegistry()
    const cycle = base()
    registry.register(cycle)
    expect(registry.get('cycle')).toBe(cycle)
  })

  it('lists capabilities in registration order', () => {
    const registry = new CapabilityRegistry()
    registry.register(base('a'))
    registry.register(base('b'))
    registry.register(base('c'))
    expect(registry.list().map(capability => capability.id)).toEqual(['a', 'b', 'c'])
  })

  it('rejects duplicate ids', () => {
    const registry = new CapabilityRegistry()
    registry.register(base())
    const { code } = codeOf(() => registry.register(base()))
    expect(code).toBe('capability/duplicate')
  })

  it.each([null, 'cycle', 1])('rejects non-object capability definitions %j', definition => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(definition as never))
    expect(code).toBe('capability/invalid')
  })

  it.each([null, 'string', []])('rejects non-object field definitions %j', field => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: field as never } })))
    expect(code).toBe('capability/invalid')
  })

  it.each(['', 'Bad', 'a:b:c', '1abc'])('rejects invalid id %j', id => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base(id)))
    expect(code).toBe('capability/invalid')
  })

  it.each(['', '   '])('rejects empty label %j', label => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { label })))
    expect(code).toBe('capability/invalid')
  })

  it.each([0, 1.5])('rejects invalid version %j', version => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { version })))
    expect(code).toBe('capability/invalid')
  })

  it.each([null, []])('rejects non-object fields %j', fields => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: fields as never })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects blank field names', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { '  ': { type: 'string' } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects unknown field types', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: { type: 'nope' as never } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects non-boolean required', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: { type: 'string', required: 'yes' as never } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects enum on non-enum fields', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: { type: 'string', enum: ['a'] } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects empty enum arrays', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: { type: 'enum', enum: [] } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects non-string enum entries', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: { type: 'enum', enum: [1] as never } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects ref on non-ref fields', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { name: { type: 'string', ref: 'item' } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects invalid ref values', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { fields: { parent: { type: 'ref', ref: 'project' as never } } })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects self-dependency', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { dependsOn: ['cycle'] })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects unregistered dependency', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('progress', { dependsOn: ['children'] })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects non-array dependsOn', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { dependsOn: 'children' as never })))
    expect(code).toBe('capability/invalid')
  })

  it('rejects blank dependsOn entries', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.register(base('cycle', { dependsOn: ['  '] })))
    expect(code).toBe('capability/invalid')
  })

  it('accepts dependencies on already registered capabilities', () => {
    const registry = new CapabilityRegistry()
    registry.register(base('children'))
    registry.register(base('progress', { dependsOn: ['children'] }))
    expect(registry.get('progress')?.dependsOn).toEqual(['children'])
  })

  it('rejects unregistering unknown ids', () => {
    const registry = new CapabilityRegistry()
    const { code } = codeOf(() => registry.unregister('missing'))
    expect(code).toBe('capability/unknown')
  })

  it('rejects unregistering a capability other capabilities depend on', () => {
    const registry = new CapabilityRegistry()
    registry.register(base('children'))
    registry.register(base('progress', { dependsOn: ['children'] }))
    const { code, details } = codeOf(() => registry.unregister('children'))
    expect(code).toBe('capability/in-use')
    expect((details as { usedBy: string[] }).usedBy).toContain('progress')
  })

  it('rejects unregistering a capability attached to an Item', () => {
    const registry = new CapabilityRegistry({ attachedItemIds: () => ['ITM-1'] })
    registry.register(base())
    const { code, details } = codeOf(() => registry.unregister('cycle'))
    expect(code).toBe('capability/in-use')
    expect((details as { usedBy: string[] }).usedBy).toContain('ITM-1')
  })

  it('removes an unused capability on unregister', () => {
    const registry = new CapabilityRegistry()
    registry.register(base('a'))
    registry.register(base('b'))
    registry.unregister('a')
    expect(registry.get('a')).toBeUndefined()
    expect(registry.list().map(capability => capability.id)).toEqual(['b'])
  })
})
