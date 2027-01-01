import { describe, expect, it } from 'vitest'
import { BUILTIN_CAPABILITIES, assignmentCapability, registerBuiltinCapabilities } from '../src/capabilities.ts'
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

describe('assignment capability', () => {
  it('registers as the twelfth builtin after schedule', () => {
    const { registry } = setup()
    expect(registry.list()).toHaveLength(12)
    expect(BUILTIN_CAPABILITIES).toHaveLength(12)
    expect(BUILTIN_CAPABILITIES[11]).toBe(assignmentCapability)
    expect(registry.get('assignment')).toEqual(assignmentCapability)
    expect(assignmentCapability).toMatchObject({
      id: 'assignment',
      label: '指派',
      description: '该 Item 当前归哪个 Bot 负责',
      version: 1,
    })
    expect(assignmentCapability.fields).toEqual({ assignee: { type: 'string' } })
    expect(assignmentCapability.dependsOn).toBeUndefined()
    expect(assignmentCapability.derive).toBeUndefined()
    for (const field of Object.values(assignmentCapability.fields)) {
      expect(field.required).toBeUndefined()
    }
  })

  it('attaches, reassigns, filters by assignee, and detaches', () => {
    const { service, store } = setup()
    const first = service.create({ title: 'First', actor: 'user:owner' })
    const second = service.create({ title: 'Second', actor: 'user:owner' })
    const attached = service.attach(first.id, 'assignment', {
      values: { assignee: 'BOT-1' },
      actor: 'user:owner',
    })
    expect(attached.capabilities).toEqual(['assignment'])
    expect(attached.fields.assignment).toEqual({ assignee: 'BOT-1' })
    expect(attached.rev).toBe(2)

    const reassigned = service.setFields(first.id, 'assignment', {
      values: { assignee: 'BOT-2' },
      actor: 'user:owner',
    })
    expect(reassigned.fields.assignment).toEqual({ assignee: 'BOT-2' })
    expect(reassigned.rev).toBe(3)

    const listed = service.list({
      capability: 'assignment',
      where: [{ path: 'assignment.assignee', op: 'eq', value: 'BOT-2' }],
    })
    expect(listed.items.map(item => item.id)).toEqual([first.id])
    expect(service.list({
      capability: 'assignment',
      where: [{ path: 'assignment.assignee', op: 'eq', value: 'BOT-1' }],
    }).items).toEqual([])

    const secondAttached = service.attach(second.id, 'assignment', {
      values: { assignee: 'BOT-1' },
      actor: 'user:owner',
    })
    expect(secondAttached.fields.assignment).toEqual({ assignee: 'BOT-1' })
    expect(store.attachedItemIds('assignment')).toEqual([first.id, second.id])
  })

  it('detaches assignment and clears its fields', () => {
    const { service } = setup()
    const item = service.create({
      title: 'Assigned',
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
      actor: 'user:owner',
    })
    const detached = service.detach(item.id, 'assignment', { actor: 'user:owner' })
    expect(detached.capabilities).toEqual([])
    expect(detached.fields.assignment).toBeUndefined()
  })
})
