import { describe, expect, it } from 'vitest'
import {
  BUILTIN_CAPABILITIES,
  acceptanceCapability,
  childrenCapability,
  cycleCapability,
  decisionCapability,
  documentCapability,
  milestoneCapability,
  phaseCapability,
  progressCapability,
  registerBuiltinCapabilities,
} from '../src/capabilities.ts'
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

describe('builtin capabilities', () => {
  it('registers builtins in the expected order', () => {
    const registry = new CapabilityRegistry()
    registerBuiltinCapabilities(registry)
    expect(registry.list().map(capability => capability.id)).toEqual([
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
  })

  it('declares the expected field definitions without required fields', () => {
    expect(childrenCapability.fields).toEqual({})
    expect(progressCapability.fields).toEqual({})
    expect(cycleCapability.fields).toEqual({
      start: { type: 'date' },
      end: { type: 'date' },
    })
    expect(phaseCapability.fields).toEqual({
      name: { type: 'string' },
      start: { type: 'date' },
      end: { type: 'date' },
    })
    expect(milestoneCapability.fields).toEqual({
      title: { type: 'string' },
      targetDate: { type: 'date' },
    })
    expect(acceptanceCapability.fields).toEqual({
      criteria: { type: 'string[]' },
    })
    expect(decisionCapability.fields).toEqual({
      kind: { type: 'enum', enum: ['decision', 'question', 'approval'], default: 'decision' },
      state: { type: 'enum', enum: ['open', 'answered'], default: 'open' },
      prompt: { type: 'string' },
      options: { type: 'string[]' },
      recommended: { type: 'string' },
      answer: { type: 'string' },
      sessionId: { type: 'string' },
    })
    expect(documentCapability.fields).toEqual({
      blocks: { type: 'string' },
    })
    expect(progressCapability.dependsOn).toEqual(['children'])
    for (const capability of BUILTIN_CAPABILITIES) {
      expect(capability.version).toBe(1)
      for (const field of Object.values(capability.fields)) {
        expect(field.required).toBeUndefined()
      }
    }
  })

  it('derives children as the array of child Items', () => {
    const { service } = setup()
    const parent = service.create({ title: 'Parent', capabilities: ['children'], actor: 'user:1' })
    const first = service.create({ title: 'First', parentId: parent.id, actor: 'user:1' })
    const second = service.create({ title: 'Second', parentId: parent.id, actor: 'user:1' })
    const derived = service.derive(parent.id, 'children') as { id: string }[]
    expect(derived.map(item => item.id)).toEqual([first.id, second.id])
  })

  it('derives progress from child statuses', () => {
    const { service } = setup()
    const parent = service.create({
      title: 'Parent',
      capabilities: ['children', 'progress'],
      actor: 'user:1',
    })
    expect(service.derive(parent.id, 'progress')).toEqual({ done: 0, total: 0, ratio: 0 })

    service.create({ title: 'Done child', parentId: parent.id, status: 'done', actor: 'user:1' })
    service.create({ title: 'Open child', parentId: parent.id, actor: 'user:1' })
    expect(service.derive(parent.id, 'progress')).toEqual({ done: 1, total: 2, ratio: 0.5 })
  })

  it('attaches derived progress values in list views', () => {
    const { service } = setup()
    const parent = service.create({
      title: 'Parent',
      capabilities: ['children', 'progress'],
      actor: 'user:1',
    })
    const child = service.create({ title: 'Child', parentId: parent.id, actor: 'user:1' })
    service.update(child.id, { status: 'in_progress', actor: 'user:1' })
    service.update(child.id, { status: 'done', actor: 'user:1' })

    const result = service.list({ include: ['progress'] })
    const view = result.items.find(item => item.id === parent.id)
    expect(view?.derived).toEqual({ progress: { done: 1, total: 1, ratio: 1 } })
  })

  it('attaches builtin capabilities without values', () => {
    const { service } = setup()
    const item = service.create({ title: 'Item', actor: 'user:1' })
    for (const capability of BUILTIN_CAPABILITIES) {
      const updated = service.attach(item.id, capability.id, { actor: 'user:1' })
      expect(updated.capabilities).toContain(capability.id)
    }
  })
})
