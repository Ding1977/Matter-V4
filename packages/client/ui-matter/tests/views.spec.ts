import { describe, expect, it } from 'vitest'
import type { CapabilityDescriptor, Item } from '../src/client/contract/index.ts'
import { toBoardViewModel, toListViewModel, toTableViewModel } from '../src/client/domain/index.ts'

const items: Item[] = [
  {
    id: 'ITM-1',
    title: 'Parent',
    status: 'in_progress',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: ['milestone', 'acceptance'],
    fields: {
      milestone: { title: 'M1' },
      acceptance: { criteria: ['first', 'second'] },
    },
  },
  {
    id: 'ITM-2',
    title: 'Done child',
    status: 'done',
    rev: 1,
    createdAt: 2,
    updatedAt: 2,
    parentId: 'ITM-1',
    capabilities: [],
    fields: {},
  },
  {
    id: 'ITM-3',
    title: 'Open child',
    status: 'open',
    rev: 1,
    createdAt: 3,
    updatedAt: 3,
    parentId: 'ITM-1',
    capabilities: [],
    fields: {},
  },
]

const descriptors: CapabilityDescriptor[] = [
  {
    id: 'milestone',
    label: 'Milestone',
    fields: {
      title: { type: 'string' },
      targetDate: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'acceptance',
    label: 'Acceptance',
    fields: {
      criteria: { type: 'string[]' },
    },
    version: 1,
  },
  {
    id: 'cycle',
    label: 'Cycle',
    fields: {
      start: { type: 'date' },
      end: { type: 'date' },
    },
    version: 1,
  },
]

describe('toListViewModel', () => {
  it('maps Items to list rows', () => {
    expect(toListViewModel(items)).toEqual({
      rows: [
        { id: 'ITM-1', title: 'Parent', status: 'in_progress' },
        { id: 'ITM-2', title: 'Done child', status: 'done' },
        { id: 'ITM-3', title: 'Open child', status: 'open' },
      ],
    })
  })
})

describe('toTableViewModel', () => {
  it('builds columns from built-ins and attached capability fields only', () => {
    const view = toTableViewModel(items, descriptors)
    expect(view.columns).toEqual([
      { path: 'title', label: 'title' },
      { path: 'status', label: 'status' },
      { path: 'milestone.title', label: 'Milestone · title' },
      { path: 'milestone.targetDate', label: 'Milestone · targetDate' },
      { path: 'acceptance.criteria', label: 'Acceptance · criteria' },
    ])
    expect(view.columns.some(column => column.path.startsWith('cycle.'))).toBe(false)
  })

  it('stringifies cell values and leaves missing fields empty', () => {
    const view = toTableViewModel(items, descriptors)
    expect(view.rows[0]).toEqual({
      id: 'ITM-1',
      cells: {
        title: 'Parent',
        status: 'in_progress',
        'milestone.title': 'M1',
        'milestone.targetDate': '',
        'acceptance.criteria': 'first, second',
      },
    })
    expect(view.rows[1]?.cells['milestone.title']).toBe('')
  })

  it('stringifies numbers, booleans, and nested objects', () => {
    const item: Item = {
      ...items[0],
      capabilities: ['meta'],
      fields: { meta: { count: 3, active: true, nested: { a: 1 } } },
    }
    const metaDescriptors: CapabilityDescriptor[] = [
      {
        id: 'meta',
        label: 'Meta',
        fields: {
          count: { type: 'number' },
          active: { type: 'boolean' },
          nested: { type: 'object' },
        },
        version: 1,
      },
    ]
    const view = toTableViewModel([item], metaDescriptors)
    expect(view.rows[0]?.cells['meta.count']).toBe('3')
    expect(view.rows[0]?.cells['meta.active']).toBe('true')
    expect(view.rows[0]?.cells['meta.nested']).toBe('{"a":1}')
  })
})

describe('toBoardViewModel', () => {
  it('groups Items into four fixed status columns, keeping empty columns', () => {
    const columns = toBoardViewModel(items)
    expect(columns.map(column => column.status)).toEqual(['open', 'in_progress', 'done', 'canceled'])
    const byStatus = new Map(columns.map(column => [column.status, column.items.map(item => item.id)]))
    expect(byStatus.get('open')).toEqual(['ITM-3'])
    expect(byStatus.get('in_progress')).toEqual(['ITM-1'])
    expect(byStatus.get('done')).toEqual(['ITM-2'])
    expect(byStatus.get('canceled')).toEqual([])
  })
})
