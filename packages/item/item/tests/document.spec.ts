import { describe, expect, it } from 'vitest'
import { BUILTIN_CAPABILITIES, documentCapability, registerBuiltinCapabilities } from '../src/capabilities.ts'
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

function errorOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

const BLOCKS = JSON.stringify([
  { id: 'b1', type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Migration', styles: {} }], children: [] },
  {
    id: 'b2',
    type: 'matterItemView',
    props: {
      view: 'list',
      capability: 'acceptance',
      parentId: 'ITM-20',
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'desc' },
      limit: 20,
    },
    content: [],
    children: [],
  },
])

describe('document capability', () => {
  it('registers as the eighth builtin with no required fields or derive', () => {
    const { registry } = setup()
    expect(registry.list()).toHaveLength(8)
    expect(BUILTIN_CAPABILITIES).toHaveLength(8)
    expect(registry.list().map(capability => capability.id).at(-1)).toBe('document')
    expect(registry.get('document')).toEqual(documentCapability)
    expect(documentCapability).toMatchObject({
      id: 'document',
      label: '文档',
      description: '以序列化块树存储的文档正文',
      version: 1,
    })
    expect(documentCapability.fields).toEqual({ blocks: { type: 'string' } })
    expect(documentCapability.dependsOn).toBeUndefined()
    expect(documentCapability.derive).toBeUndefined()
    for (const field of Object.values(documentCapability.fields)) {
      expect(field.required).toBeUndefined()
    }
  })

  it('attaches without values and leaves blocks unset', () => {
    const { service } = setup()
    const item = service.create({ title: 'Doc', actor: 'user:1' })
    const attached = service.attach(item.id, 'document', { actor: 'user:1' })
    expect(attached.capabilities).toEqual(['document'])
    expect(attached.fields.document).toEqual({})
    expect(attached.rev).toBe(2)
  })

  it('creates and updates a document Item with serialized blocks', () => {
    const { service } = setup()
    const created = service.create({
      title: 'Remote contract migration',
      capabilities: ['document'],
      fields: { document: { blocks: '[]' } },
      actor: 'user:1',
    })
    expect(created.fields.document).toEqual({ blocks: '[]' })

    const saved = service.setFields(created.id, 'document', {
      values: { blocks: BLOCKS },
      actor: 'user:1',
    })
    expect(saved.rev).toBe(2)
    expect(saved.fields.document).toEqual({ blocks: BLOCKS })

    const listed = service.list({
      capability: 'document',
      where: [{ path: 'document.blocks', op: 'contains', value: 'matterItemView' }],
    })
    expect(listed.items.map(item => item.id)).toEqual([created.id])
    expect(listed.items[0]?.fields.document?.blocks).toBe(BLOCKS)
  })

  it('keeps document fields independent from other attached capabilities', () => {
    const { service } = setup()
    const item = service.create({
      title: 'Doc with acceptance',
      capabilities: ['document', 'acceptance'],
      fields: {
        document: { blocks: '[]' },
        acceptance: { criteria: ['blocks round-trip'] },
      },
      actor: 'bot:1',
    })
    const saved = service.setFields(item.id, 'document', {
      values: { blocks: BLOCKS },
      actor: 'user:1',
    })
    expect(saved.fields.document).toEqual({ blocks: BLOCKS })
    expect(saved.fields.acceptance).toEqual({ criteria: ['blocks round-trip'] })

    const updated = service.setFields(item.id, 'acceptance', {
      values: { criteria: ['updated'] },
      actor: 'user:1',
    })
    expect(updated.fields.document).toEqual({ blocks: BLOCKS })
    expect(updated.fields.acceptance).toEqual({ criteria: ['updated'] })
  })

  it('rejects non-string blocks values with item/field-invalid', () => {
    const { service } = setup()
    const item = service.create({
      title: 'Bad doc',
      capabilities: ['document'],
      actor: 'user:1',
    })
    const { code, details } = errorOf(() => {
      service.setFields(item.id, 'document', { values: { blocks: ['paragraph'] }, actor: 'user:1' })
    })
    expect(code).toBe('item/field-invalid')
    expect(details).toMatchObject({ capabilityId: 'document', field: 'blocks' })
  })
})
