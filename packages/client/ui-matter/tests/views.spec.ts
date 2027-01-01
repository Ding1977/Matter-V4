import { describe, expect, it } from 'vitest'
import type { CapabilityDescriptor, Item } from '../src/client/contract/index.ts'
import {
  PRIORITY_GLYPH_COLOR,
  STATUS_GLYPH_COLOR,
  readListProperty,
  readPriority,
  toBoardViewModel,
  toListViewModel,
  toTableViewModel,
} from '../src/client/domain/index.ts'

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
  it('maps Items to list rows with default trailing metadata', () => {
    const rows = toListViewModel(items).rows
    expect(rows).toEqual([
      { id: 'ITM-1', title: 'Parent', status: 'in_progress', priority: 'none', updatedAt: 1 },
      { id: 'ITM-2', title: 'Done child', status: 'done', priority: 'none', updatedAt: 2 },
      { id: 'ITM-3', title: 'Open child', status: 'todo', priority: 'none', updatedAt: 3 },
    ])
    expect(rows[0]?.assignee).toBeUndefined()
    expect(rows[0]?.schedule).toBeUndefined()
    expect(rows[0]?.progress).toBeUndefined()
    expect(rows[0]?.createdAt).toBeUndefined()
  })

  it('formats assignee, schedule, progress, updatedAt, and createdAt by fixed order', () => {
    const rich: Item = {
      ...items[0],
      title: 'Rich',
      updatedAt: Date.UTC(2026, 11, 31, 23, 30),
      createdAt: Date.UTC(2026, 0, 2, 0, 30),
      capabilities: ['assignment', 'schedule', 'children', 'progress'],
      fields: {
        assignment: { assignee: 'BOT-7' },
        schedule: { start: '2027-01-02', end: '2027-01-08' },
      },
      derived: { progress: { done: 2, total: 5, ratio: 0.4 } },
    } as Item & { derived: unknown }
    expect(toListViewModel([rich], {
      listProperties: ['createdAt', 'progress', 'schedule', 'assignee', 'updatedAt'],
    }).rows[0]).toEqual({
      id: 'ITM-1',
      title: 'Rich',
      status: 'in_progress',
      priority: 'none',
      assignee: 'BOT-7',
      schedule: '01-02 – 01-08',
      progress: '2/5',
      updatedAt: Date.UTC(2026, 11, 31, 23, 30),
      createdAt: Date.UTC(2026, 0, 2, 0, 30),
    })
    const custom = toListViewModel([rich], { listProperties: ['createdAt'] }).rows[0]
    expect(custom).toEqual({
      id: 'ITM-1',
      title: 'Rich',
      status: 'in_progress',
      priority: 'none',
      createdAt: Date.UTC(2026, 0, 2, 0, 30),
    })
    expect(toListViewModel([rich], { listProperties: [] }).rows[0]).toEqual({
      id: 'ITM-1',
      title: 'Rich',
      status: 'in_progress',
      priority: 'none',
    })
  })

  it('reads every list property defensively', () => {
    const rich = {
      ...items[0],
      updatedAt: Number.NaN,
      createdAt: Number.NaN,
      capabilities: ['assignment', 'schedule'],
      fields: {
        assignment: { assignee: '' },
        schedule: { start: 'not-a-date', end: '2027-02-03' },
      },
    } as Item
    expect(readListProperty(rich, 'assignee')).toBeUndefined()
    expect(readListProperty(rich, 'schedule')).toBe('02-03')
    expect(readListProperty(rich, 'updatedAt')).toBe('')
    expect(readListProperty(rich, 'createdAt')).toBe('')
    expect(readListProperty(rich, 'progress')).toBeUndefined()

    const startOnly: Item = { ...items[0], fields: { schedule: { start: '2027-03-04' } } }
    expect(readListProperty(startOnly, 'schedule')).toBe('03-04')
    const endOnly: Item = { ...items[0], fields: { schedule: { end: '2027-04-05' } } }
    expect(readListProperty(endOnly, 'schedule')).toBe('04-05')
    const noSchedule: Item = { ...items[0], fields: { schedule: { start: '', end: 42 } } }
    expect(readListProperty(noSchedule, 'schedule')).toBeUndefined()
    const nonStringAssignee: Item = { ...items[0], fields: { assignment: { assignee: 5 } } }
    expect(readListProperty(nonStringAssignee, 'assignee')).toBeUndefined()

    const progressCases: readonly unknown[] = [
      undefined,
      null,
      'bad',
      { done: 1 },
      { done: '1', total: 2 },
      { done: 0, total: 0 },
    ]
    for (const progress of progressCases) {
      const candidate = { ...items[0], derived: { progress } } as Item
      expect(readListProperty(candidate, 'progress')).toBeUndefined()
    }
    const withProgress = { ...items[0], derived: { progress: { done: 1, total: 3, ratio: 1 / 3 } } } as Item
    expect(readListProperty(withProgress, 'progress')).toBe('1/3')
  })

  it('exposes the seven status glyph colors and five priority glyph colors', () => {
    expect(STATUS_GLYPH_COLOR).toEqual({
      backlog: 'var(--dsw-alias-label-secondary)',
      todo: 'var(--dsw-alias-state-done-primary)',
      in_progress: 'var(--dsw-alias-state-business-primary)',
      in_review: 'var(--dsw-alias-state-warn-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
      canceled: 'var(--dsw-alias-state-error-primary)',
      duplicate: 'var(--dsw-alias-label-tertiary)',
    })
    expect(PRIORITY_GLYPH_COLOR).toEqual({
      none: 'var(--dsw-alias-label-tertiary)',
      low: 'var(--dsw-alias-label-secondary)',
      medium: 'var(--dsw-alias-state-business-primary)',
      high: 'var(--dsw-alias-state-warn-primary)',
      urgent: 'var(--dsw-alias-state-error-primary)',
    })
  })

  it('reads priority levels with a none fallback and includes them in list rows', () => {
    expect(readPriority(items[0] as Item)).toBe('none')
    for (const level of ['none', 'low', 'medium', 'high', 'urgent']) {
      expect(readPriority({ ...(items[0] as Item), fields: { priority: { level } } })).toBe(level)
    }
    expect(readPriority({ ...(items[0] as Item), fields: { priority: { level: 'critical' } } })).toBe('none')
    const urgent: Item = { ...(items[0] as Item), fields: { priority: { level: 'urgent' } } }
    expect(toListViewModel([urgent]).rows[0]?.priority).toBe('urgent')
    expect(readListProperty(urgent, 'assignee')).toBeUndefined()
  })

  it('groups rows by status or capability field and can include empty groups', () => {
    expect(toListViewModel(items, { groupBy: 'none' }).groups).toBeUndefined()
    const grouped = toListViewModel(items, { groupBy: 'status' })
    expect(grouped.groups?.map(group => [group.key, group.rows.map(row => row.id)])).toEqual([
      ['todo', ['ITM-3']],
      ['in_progress', ['ITM-1']],
      ['done', ['ITM-2']],
    ])
    expect(grouped.groups?.[0]?.rows[0]).toEqual({
      id: 'ITM-3',
      title: 'Open child',
      status: 'todo',
      priority: 'none',
      updatedAt: 3,
    })

    const withEmpty = toListViewModel(items, { groupBy: 'status', includeEmptyGroups: true })
    expect(withEmpty.groups?.map(group => group.key))
      .toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])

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
