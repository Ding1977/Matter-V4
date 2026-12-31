import { describe, expect, it } from 'vitest'
import { BUILTIN_CAPABILITIES, decisionCapability, registerBuiltinCapabilities } from '../src/capabilities.ts'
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

describe('decision capability', () => {
  it('registers as the seventh builtin with no required fields or derive', () => {
    const { registry } = setup()
    expect(registry.list()).toHaveLength(7)
    expect(BUILTIN_CAPABILITIES).toHaveLength(7)
    expect(registry.list().map(capability => capability.id).at(-1)).toBe('decision')
    expect(registry.get('decision')).toEqual(decisionCapability)
    expect(decisionCapability).toMatchObject({
      id: 'decision',
      label: '决策',
      description: '需要人拍板、回答或批准的事项',
      version: 1,
    })
    expect(decisionCapability.dependsOn).toBeUndefined()
    expect(decisionCapability.derive).toBeUndefined()
    for (const field of Object.values(decisionCapability.fields)) {
      expect(field.required).toBeUndefined()
    }
  })

  it('fills kind=decision and state=open when attached without values', () => {
    const { service } = setup()
    const item = service.create({ title: 'Pick a vendor', actor: 'user:1' })
    const attached = service.attach(item.id, 'decision', { actor: 'user:1' })
    expect(attached.capabilities).toEqual(['decision'])
    expect(attached.fields.decision).toEqual({ kind: 'decision', state: 'open' })
    expect(attached.rev).toBe(2)
  })

  it('keeps decision fields independent from other attached capabilities', () => {
    const { service } = setup()
    const item = service.create({
      title: 'Pick a vendor',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'approval',
          prompt: 'Approve the budget?',
          options: ['approve', 'reject'],
          recommended: 'approve',
          sessionId: 'ses-1',
        },
      },
      actor: 'bot:1',
    })
    expect(item.fields.decision).toEqual({
      kind: 'approval',
      state: 'open',
      prompt: 'Approve the budget?',
      options: ['approve', 'reject'],
      recommended: 'approve',
      sessionId: 'ses-1',
    })

    const withAcceptance = service.attach(item.id, 'acceptance', {
      values: { criteria: ['budget approved'] },
      actor: 'user:1',
    })
    expect(withAcceptance.capabilities).toEqual(['decision', 'acceptance'])
    expect(withAcceptance.fields.decision).toEqual(item.fields.decision)
    expect(withAcceptance.fields.acceptance).toEqual({ criteria: ['budget approved'] })

    const answered = service.setFields(item.id, 'decision', {
      values: { answer: 'approve', state: 'answered' },
      actor: 'user:1',
    })
    expect(answered.fields.decision).toMatchObject({ answer: 'approve', state: 'answered' })
    expect(answered.fields.acceptance).toEqual({ criteria: ['budget approved'] })
  })

  it('filters open decisions by capability and the indexed state path', () => {
    const { service } = setup()
    const open = service.create({
      title: 'Open decision',
      capabilities: ['decision'],
      fields: { decision: { prompt: 'Which vendor?' } },
      actor: 'bot:1',
    })
    const answered = service.create({
      title: 'Answered decision',
      capabilities: ['decision'],
      fields: { decision: { prompt: 'Done?', answer: 'yes', state: 'answered' } },
      actor: 'bot:1',
    })
    service.create({ title: 'No decision', actor: 'bot:1' })

    const queue = service.list({
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      orderBy: [{ path: 'createdAt', dir: 'asc' }],
    })
    expect(queue.items.map(item => item.id)).toEqual([open.id])
    expect(queue.items[0]?.fields.decision).toMatchObject({ kind: 'decision', state: 'open' })
    expect(answered.fields.decision).toMatchObject({ state: 'answered' })
  })
})
