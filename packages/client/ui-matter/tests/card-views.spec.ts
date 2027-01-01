import { describe, expect, it } from 'vitest'
import type { CapabilityDescriptor, Item, ItemStatus } from '../src/client/contract/index.ts'
import { MAX_CARD_FIELDS, toCardViewModel } from '../src/client/domain/index.ts'

function makeItem(
  id: string,
  status: ItemStatus,
  fields: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
): Item {
  return {
    id,
    title: `Item ${id}`,
    status,
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: Object.keys(fields),
    fields,
  }
}

const descriptors: CapabilityDescriptor[] = [
  {
    id: 'schedule',
    label: 'Schedule',
    fields: { start: { type: 'date' }, end: { type: 'date' } },
    version: 1,
  },
  {
    id: 'milestone',
    label: 'Milestone',
    fields: { title: { type: 'string' }, targetDate: { type: 'date' } },
    version: 1,
  },
  {
    id: 'dependency',
    label: 'Dependency',
    fields: { blockedBy: { type: 'string[]' } },
    version: 1,
  },
  {
    id: 'acceptance',
    label: 'Acceptance',
    fields: { criteria: { type: 'string[]' } },
    version: 1,
  },
  {
    id: 'tag',
    label: 'Tag',
    fields: { kind: { type: 'enum', enum: ['alpha', 'beta'] } },
    version: 1,
  },
]

const items: Item[] = [
  makeItem('ITM-1', 'in_progress', {
    schedule: { start: '2027-01-05', end: '2027-01-20' },
    milestone: { title: 'M1', targetDate: '2027-01-15' },
    dependency: { blockedBy: ['ITM-2'] },
    acceptance: { criteria: ['a', 'b'] },
    tag: { kind: 'alpha' },
  }),
  makeItem('ITM-2', 'todo', {
    schedule: { start: '2027-01-08' },
    milestone: { title: 'Only title' },
    dependency: { blockedBy: [] },
    acceptance: { criteria: [] },
    tag: { kind: 'alpha' },
  }),
  makeItem('ITM-3', 'done', {
    schedule: { end: '2027-01-09' },
    milestone: { targetDate: '2027-01-10' },
    dependency: { blockedBy: ['missing'] },
    acceptance: { criteria: ['c'] },
    tag: { kind: 'alpha' },
  }),
  makeItem('ITM-4', 'canceled'),
]

describe('toCardViewModel fields', () => {
  it('caps non-title/status fields at six and preserves order and labels', () => {
    const properties = [
      'title',
      'status',
      'milestone.targetDate',
      'schedule.start',
      'schedule.end',
      'dependency.blockedBy',
      'acceptance.criteria',
      'id',
      'updatedAt',
      'tag.kind',
    ]
    const view = toCardViewModel(items, descriptors, { properties })
    expect(view.cards).toHaveLength(4)
    expect(view.cards[0]?.fields).toHaveLength(MAX_CARD_FIELDS)
    expect(view.cards[0]?.fields.map(field => field.path)).toEqual([
      'milestone.targetDate',
      'schedule.start',
      'schedule.end',
      'dependency.blockedBy',
      'acceptance.criteria',
      'id',
    ])
    expect(view.cards[0]?.fields.map(field => field.label)).toEqual([
      'Milestone · targetDate',
      'Schedule · start',
      'Schedule · end',
      'Dependency · blockedBy',
      'Acceptance · criteria',
      'id',
    ])
    expect(view.cards[0]?.fields.map(field => field.value)).toEqual([
      'M1 · 2027-01-15',
      '2027-01-05 → 2027-01-20',
      '2027-01-20',
      'blocked by 1 · blocks 0',
      'a, b',
      'ITM-1',
    ])
  })

  it('formats partial schedule, milestone, and dependency summaries', () => {
    const properties = [
      'milestone.targetDate',
      'schedule.start',
      'schedule.end',
      'dependency.blockedBy',
      'acceptance.criteria',
    ]
    const view = toCardViewModel(items, descriptors, { properties })
    expect(view.cards[1]?.fields.map(field => field.value)).toEqual([
      'Only title',
      '2027-01-08',
      '',
      'blocked by 0 · blocks 1',
      '',
    ])
    expect(view.cards[2]?.fields.map(field => field.value)).toEqual([
      '2027-01-10',
      '2027-01-09',
      '2027-01-09',
      'blocked by 0 · blocks 0',
      'c',
    ])
    expect(view.cards[3]?.fields.map(field => field.value)).toEqual(['', '', '', 'blocked by 0 · blocks 0', ''])
  })

  it('formats updatedAt and createdAt timestamps as UTC short dates', () => {
    const view = toCardViewModel(items.slice(0, 1), descriptors, {
      properties: ['title', 'status', 'updatedAt', 'createdAt'],
    })
    expect(view.cards[0]?.fields).toEqual([
      { path: 'updatedAt', label: 'updatedAt', value: '01-01' },
      { path: 'createdAt', label: 'createdAt', value: '01-01' },
    ])
    const malformed = [
      { ...items[0], updatedAt: 'bad' } as unknown as Item,
      { ...items[0], updatedAt: Number.POSITIVE_INFINITY } as Item,
      { ...items[0], updatedAt: 1e20 } as Item,
    ]
    for (const item of malformed) {
      const projected = toCardViewModel([item], descriptors, {
        properties: ['title', 'status', 'updatedAt'],
      })
      expect(projected.cards[0]?.fields).toEqual([{ path: 'updatedAt', label: 'updatedAt', value: '' }])
    }
  })

  it('uses available columns when properties are omitted and labels unknown paths raw', () => {
    const view = toCardViewModel(items, descriptors)
    expect(view.cards[0]?.fields.map(field => field.path)).toEqual([
      'id',
      'updatedAt',
      'schedule.start',
      'schedule.end',
      'milestone.title',
      'milestone.targetDate',
    ])
    expect(view.cards[0]?.fields[0]?.label).toBe('id')
    expect(view.cards[0]?.fields[2]?.label).toBe('Schedule · start')

    const unknown = toCardViewModel(items.slice(0, 1), descriptors, {
      properties: ['title', 'status', 'unknown.path'],
    })
    expect(unknown.cards[0]?.fields).toEqual([{ path: 'unknown.path', label: 'unknown.path', value: '' }])
  })
})

describe('toCardViewModel grouping', () => {
  it('omits groups for ungrouped and none groupBy', () => {
    expect(toCardViewModel(items, descriptors).groups).toBeUndefined()
    const none = toCardViewModel(items, descriptors, { properties: ['title', 'status', 'id'], groupBy: 'none' })
    expect(none.groups).toBeUndefined()
    expect(none.cards[0]?.fields.map(field => field.path)).toEqual(['id'])
  })

  it('groups by status with and without empty groups', () => {
    const subset = items.slice(0, 2)
    const grouped = toCardViewModel(subset, descriptors, {
      properties: ['id'],
      groupBy: 'status',
    })
    expect(grouped.groups?.map(group => [group.key, group.cards.map(card => card.id)])).toEqual([
      ['todo', ['ITM-2']],
      ['in_progress', ['ITM-1']],
    ])

    const withEmpty = toCardViewModel(subset, descriptors, {
      properties: ['id'],
      groupBy: 'status',
      includeEmptyGroups: true,
    })
    expect(withEmpty.groups?.map(group => [group.key, group.cards.map(card => card.id)])).toEqual([
      ['backlog', []],
      ['todo', ['ITM-2']],
      ['in_progress', ['ITM-1']],
      ['in_review', []],
      ['done', []],
      ['canceled', []],
      ['duplicate', []],
    ])
  })

  it('groups by a capability enum field and seeds empty values', () => {
    const grouped = toCardViewModel(items.slice(0, 3), descriptors, {
      properties: ['id'],
      groupBy: 'tag.kind',
      includeEmptyGroups: true,
    })
    expect(grouped.groups?.map(group => [group.key, group.label, group.cards.map(card => card.id)])).toEqual([
      ['alpha', 'alpha', ['ITM-1', 'ITM-2', 'ITM-3']],
      ['beta', 'beta', []],
    ])
  })
})
