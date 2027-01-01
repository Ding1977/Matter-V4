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
    status: 'todo',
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
        { id: 'ITM-3', title: 'Open child', status: 'todo' },
      ],
    })
  })

  it('includes updatedAt metadata and groups rows by status or capability field', () => {
    expect(toListViewModel(items, { includeUpdatedAt: true }).rows[0]).toEqual({
      id: 'ITM-1',
      title: 'Parent',
      status: 'in_progress',
      updatedAt: 1,
    })
    expect(toListViewModel(items, { groupBy: 'none' }).groups).toBeUndefined()

    const grouped = toListViewModel(items, { groupBy: 'status', includeUpdatedAt: true })
    expect(grouped.groups?.map(group => [group.key, group.rows.map(row => row.id)])).toEqual([
      ['todo', ['ITM-3']],
      ['in_progress', ['ITM-1']],
      ['done', ['ITM-2']],
    ])
    expect(grouped.groups?.[0]?.rows[0]).toEqual({
      id: 'ITM-3',
      title: 'Open child',
      status: 'todo',
      updatedAt: 3,
    })

    const withEmpty = toListViewModel(items, { groupBy: 'status', includeEmptyGroups: true })
    expect(withEmpty.groups?.map(group => group.key)).toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])

    const byField = toListViewModel(items, { groupBy: 'acceptance.criteria', descriptors })
    expect(byField.groups?.map(group => [group.key, group.rows.map(row => row.id)])).toEqual([
      ['first, second', ['ITM-1']],
      ['', ['ITM-2', 'ITM-3']],
    ])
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

  it('projects selected properties, built-in metadata columns, and sort indicators', () => {
    const view = toTableViewModel(items, descriptors, {
      properties: ['id', 'title', 'status', 'updatedAt', 'acceptance.criteria', 'unknown.path'],
      sort: { path: 'acceptance.criteria', dir: 'desc' },
    })
    expect(view.columns).toEqual([
      { path: 'id', label: 'id' },
      { path: 'title', label: 'title' },
      { path: 'status', label: 'status' },
      { path: 'updatedAt', label: 'updatedAt' },
      { path: 'acceptance.criteria', label: 'Acceptance · criteria', sortDir: 'desc' },
      { path: 'unknown.path', label: 'unknown.path' },
    ])
    expect(view.rows[0]).toEqual({
      id: 'ITM-1',
      cells: {
        title: 'Parent',
        status: 'in_progress',
        id: 'ITM-1',
        updatedAt: '1',
        'acceptance.criteria': 'first, second',
        'unknown.path': '',
      },
    })

    const sortedTitle = toTableViewModel(items, descriptors, { sort: { path: 'title', dir: 'asc' } })
    expect(sortedTitle.columns.find(column => column.path === 'title')?.sortDir).toBe('asc')
    expect(sortedTitle.columns.find(column => column.path === 'status')?.sortDir).toBeUndefined()
  })
})

describe('toBoardViewModel', () => {
  it('groups Items into seven fixed status columns, keeping empty columns', () => {
    const columns = toBoardViewModel(items)
    expect(columns.map(column => column.status)).toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    const byStatus = new Map(columns.map(column => [column.status, column.items.map(item => item.id)]))
    expect(byStatus.get('todo')).toEqual(['ITM-3'])
    expect(byStatus.get('in_progress')).toEqual(['ITM-1'])
    expect(byStatus.get('done')).toEqual(['ITM-2'])
    expect(byStatus.get('canceled')).toEqual([])
  })
})
