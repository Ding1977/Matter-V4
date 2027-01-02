import { describe, expect, it } from 'vitest'
import type { CapabilityDescriptor, Item, ItemStatus } from '../src/client/contract/index.ts'
import {
  DEFAULT_TIMELINE_ZOOM,
  PROGRESS_RANGE_BUFFER_DAYS,
  civilDay,
  readItemDates,
  timelineMarker,
  toProgressViewModel,
  todayCivilDay,
} from '../src/client/domain/index.ts'

function day(date: string): number {
  const value = civilDay(date)
  if (value === undefined) throw new Error(`bad date ${date}`)
  return value
}

function makeItem(
  id: string,
  options: {
    readonly parentId?: string | null
    readonly status?: ItemStatus
    readonly fields?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    readonly capabilities?: readonly string[]
  } = {},
): Item {
  return {
    id,
    title: `Item ${id}`,
    status: options.status ?? 'todo',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: options.parentId ?? null,
    capabilities: options.capabilities ?? Object.keys(options.fields ?? {}),
    fields: options.fields ?? {},
  }
}

describe('readItemDates', () => {
  it('prefers schedule, then cycle, then phase, with milestone extras', () => {
    const withSchedule = makeItem('S', {
      fields: {
        schedule: { start: '2027-01-05', end: '2027-01-10' },
        cycle: { start: '2027-02-01', end: '2027-02-10' },
        milestone: { title: 'M1', targetDate: '2027-01-08' },
      },
    })
    expect(readItemDates(withSchedule)).toEqual({
      startDay: day('2027-01-05'),
      endDay: day('2027-01-10'),
      source: 'schedule',
      milestoneDay: day('2027-01-08'),
      milestoneTitle: 'M1',
      invalidRange: false,
      undated: false,
    })

    const withCycle = makeItem('C', {
      fields: {
        schedule: { start: 'not-a-date' },
        cycle: { start: '2027-02-01', end: '2027-02-10' },
        phase: { start: '2027-03-01', end: '2027-03-10' },
      },
    })
    expect(readItemDates(withCycle)).toMatchObject({
      source: 'cycle',
      startDay: day('2027-02-01'),
      endDay: day('2027-02-10'),
      undated: false,
    })

    const withPhase = makeItem('P', {
      fields: {
        schedule: { start: 5 },
        phase: { start: '2027-03-01', end: '2027-03-10' },
      },
    })
    expect(readItemDates(withPhase)).toMatchObject({
      source: 'phase',
      startDay: day('2027-03-01'),
      endDay: day('2027-03-10'),
    })
  })

  it('handles single-ended ranges, reversed ranges, and milestone-only dates', () => {
    expect(readItemDates(makeItem('A', { fields: { schedule: { start: '2027-01-05' } } }))).toEqual({
      startDay: day('2027-01-05'),
      endDay: day('2027-01-05'),
      source: 'schedule',
      invalidRange: false,
      undated: false,
    })
    expect(readItemDates(makeItem('B', { fields: { schedule: { end: '2027-01-05' } } }))).toEqual({
      startDay: day('2027-01-05'),
      endDay: day('2027-01-05'),
      source: 'schedule',
      invalidRange: false,
      undated: false,
    })
    expect(readItemDates(makeItem('R', {
      fields: { schedule: { start: '2027-02-10', end: '2027-01-01' } },
    }))).toEqual({
      startDay: day('2027-02-10'),
      endDay: day('2027-02-10'),
      source: 'schedule',
      invalidRange: true,
      undated: false,
    })
    const milestoneOnly = makeItem('M', {
      fields: { milestone: { title: 'Launch', targetDate: '2027-01-15' } },
    })
    expect(readItemDates(milestoneOnly)).toEqual({
      startDay: day('2027-01-15'),
      endDay: day('2027-01-15'),
      source: 'milestone',
      milestoneDay: day('2027-01-15'),
      milestoneTitle: 'Launch',
      invalidRange: false,
      undated: false,
    })
    const milestoneNoTitle = makeItem('N', { fields: { milestone: { targetDate: '2027-01-15' } } })
    expect(readItemDates(milestoneNoTitle)).toEqual({
      startDay: day('2027-01-15'),
      endDay: day('2027-01-15'),
      source: 'milestone',
      milestoneDay: day('2027-01-15'),
      invalidRange: false,
      undated: false,
    })
    const nonStringMilestoneTitle = makeItem('T', {
      fields: { milestone: { title: 7, targetDate: '2027-01-15' } },
    })
    expect(readItemDates(nonStringMilestoneTitle)).toMatchObject({
      source: 'milestone',
      milestoneDay: day('2027-01-15'),
    })
    expect(readItemDates(nonStringMilestoneTitle).milestoneTitle).toBeUndefined()
  })

  it('returns undated for missing, invalid, or non-string dates', () => {
    expect(readItemDates(makeItem('U'))).toEqual({ invalidRange: false, undated: true })
    expect(readItemDates(makeItem('I', {
      fields: { milestone: { title: 'Broken', targetDate: '2027-02-30' } },
    }))).toEqual({ invalidRange: false, undated: true })
    expect(readItemDates(makeItem('X', { fields: { cycle: { start: 7, end: 8 } } }))).toEqual({
      invalidRange: false,
      undated: true,
    })
    expect(readItemDates(makeItem('Y', { fields: { cycle: { start: 7, end: '2027-01-03' } } }))).toEqual({
      startDay: day('2027-01-03'),
      endDay: day('2027-01-03'),
      source: 'cycle',
      invalidRange: false,
      undated: false,
    })
  })
})

describe('toProgressViewModel rows, bars, and dependencies', () => {
  const items: Item[] = [
    makeItem('ITM-1', {
      status: 'in_progress',
      fields: {
        schedule: { start: '2027-01-10', end: '2027-01-20' },
        milestone: { title: 'M1', targetDate: '2027-01-15' },
        dependency: { blockedBy: ['ITM-2'] },
      },
    }),
    makeItem('ITM-2', {
      parentId: 'ITM-1',
      status: 'done',
      fields: { dependency: { blockedBy: ['ITM-1'] } },
    }),
    makeItem('ITM-3', {
      parentId: 'ITM-2',
      status: 'todo',
      fields: { schedule: { start: '2027-01-05' } },
    }),
    makeItem('ITM-4', {
      parentId: 'missing-parent',
      status: 'todo',
      fields: { cycle: { start: '2027-01-25', end: '2027-01-01' } },
    }),
    makeItem('ITM-5', {
      status: 'canceled',
      fields: { dependency: { blockedBy: ['ghost'] } },
    }),
    makeItem('ITM-6', {
      parentId: 'ITM-1',
      fields: { milestone: { targetDate: '2027-01-18' } },
    }),
  ]

  it('projects rows, bars, range, today line, and cycle warnings', () => {
    const view = toProgressViewModel(items, [], {
      today: day('2027-01-12'),
      groupBy: 'status',
      compact: true,
      width: 400,
      dayWidth: 5,
    })
    expect(view.rows.map(row => row.id)).toEqual(['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4', 'ITM-5', 'ITM-6'])
    expect(view.rows.map(row => row.depth)).toEqual([0, 1, 2, 0, 0, 1])

    const first = view.rows[0]
    expect(first).toMatchObject({
      id: 'ITM-1',
      title: 'Item ITM-1',
      status: 'in_progress',
      parentId: null,
      depth: 0,
      startDay: day('2027-01-10'),
      endDay: day('2027-01-20'),
      undated: false,
      invalidRange: false,
      deps: ['ITM-2'],
      cycle: true,
      milestones: [{ day: day('2027-01-15'), title: 'M1' }],
    })
    expect(first?.bar).toEqual({
      left: (day('2027-01-10') - day('2027-01-03')) * 5,
      width: 11 * 5,
      sameDay: false,
    })

    const third = view.rows[2]
    expect(third?.bar?.sameDay).toBe(true)
    expect(view.rows[3]).toMatchObject({
      id: 'ITM-4',
      depth: 0,
      startDay: day('2027-01-25'),
      endDay: day('2027-01-25'),
      invalidRange: true,
    })
    expect(view.rows[3]?.bar?.sameDay).toBe(true)
    expect(view.rows[4]).toMatchObject({
      id: 'ITM-5',
      undated: true,
      deps: [],
      invalidRange: false,
    })
    expect(view.rows[4]?.startDay).toBeUndefined()
    expect(view.rows[4]?.bar).toBeUndefined()
    expect(view.rows[5]?.milestones).toEqual([{ day: day('2027-01-18') }])
    expect(view.rows[2]?.cycle).toBe(false)

    expect(view.range).toEqual({
      startDay: day('2027-01-05'),
      endDay: day('2027-01-25'),
      viewStartDay: day('2027-01-05') - PROGRESS_RANGE_BUFFER_DAYS,
      viewEndDay: day('2027-01-25') + PROGRESS_RANGE_BUFFER_DAYS,
    })
    expect(view.canvas).toEqual({
      startDay: day('2027-01-05') - PROGRESS_RANGE_BUFFER_DAYS,
      dayWidth: 5,
      width: 400,
    })
    expect(view.today).toBe(day('2027-01-12'))
    expect(view.todayX).toBe(timelineMarker(day('2027-01-12'), view.canvas).left)
    expect(view.compact).toBe(true)

    expect(view.edges.map(edge => [edge.from, edge.to, edge.cycle])).toEqual([
      ['ITM-2', 'ITM-1', true],
      ['ITM-1', 'ITM-2', true],
    ])
    expect(view.cycles.map(cycle => cycle.nodes)).toEqual([['ITM-1', 'ITM-2']])
    expect(view.cycleNodes).toEqual(['ITM-1', 'ITM-2'])
    expect(view.cycleEdges).toHaveLength(2)
    expect(view.missingRefs).toBe(1)
    expect(view.missingRefDetails).toEqual([{ itemId: 'ITM-5', blockedBy: 'ghost' }])
    expect(view.invalidRangeCount).toBe(1)
    expect(view.unscheduled.map(row => row.id)).toEqual(['ITM-2', 'ITM-5'])

    expect(view.groups.map(group => group.key)).toEqual(['todo', 'in_progress', 'done', 'canceled'])
    expect(view.groups.map(group => group.rows.map(row => row.id))).toEqual([
      ['ITM-3', 'ITM-4', 'ITM-6'],
      ['ITM-1'],
      ['ITM-2'],
      ['ITM-5'],
    ])
  })

  it('fits dated ranges by default and groups into an ungrouped bucket', () => {
    const view = toProgressViewModel(items.slice(0, 4), [])
    expect(view.groups).toHaveLength(1)
    expect(view.groups[0]).toMatchObject({ key: 'all', label: '' })
    expect(view.groups[0]?.rows.map(row => row.id)).toEqual(['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4'])
    expect(view.range).toBeDefined()
    expect(view.canvas.width).toBe(800)
    expect(view.canvas.dayWidth).toBeGreaterThan(0)
    expect(view.ticks.window.startDay).toBeLessThan(view.canvas.startDay)
    expect(view.compact).toBe(false)
    expect(view.today).toBe(todayCivilDay())
    expect(toProgressViewModel(items, [], { groupBy: 'none' }).groups[0]?.key).toBe('all')
  })

  it('handles fully undated batches and explicit day width', () => {
    const undated = [
      makeItem('U1', { fields: { cycle: { start: 'not-a-date' } } }),
      makeItem('U2'),
    ]
    const defaultView = toProgressViewModel(undated, [], { today: day('2027-01-12') })
    expect(defaultView.range).toBeUndefined()
    expect('range' in defaultView).toBe(false)
    expect(defaultView.unscheduled.map(row => row.id)).toEqual(['U1', 'U2'])
    expect(defaultView.canvas).toEqual({
      startDay: day('2027-01-12') - 15,
      dayWidth: DEFAULT_TIMELINE_ZOOM,
      width: 800,
    })
    expect(defaultView.todayX).toBe(timelineMarker(day('2027-01-12'), defaultView.canvas).left)

    const explicit = toProgressViewModel(undated, [], {
      today: day('2027-01-12'),
      width: 300,
      dayWidth: 7,
    })
    expect(explicit.canvas).toEqual({
      startDay: day('2027-01-12') - 15,
      dayWidth: 7,
      width: 300,
    })
    expect(explicit.rows.every(row => row.undated)).toBe(true)
  })

  it('projects valid and missing priority levels onto progress rows', () => {
    const priorityItems = [
      makeItem('P1', {
        fields: { priority: { level: 'high' }, schedule: { start: '2027-01-05', end: '2027-01-06' } },
      }),
      makeItem('P2', { fields: { priority: { level: 'bogus' } } }),
      makeItem('P3'),
    ]
    const view = toProgressViewModel(priorityItems, [], { today: day('2027-01-12') })
    expect(view.rows.map(row => row.priority)).toEqual(['high', 'none', 'none'])
  })

  it('stops parent indentation walks on cycles and seeds empty groups', () => {
    const cyclicParents: Item[] = [
      makeItem('X', { parentId: 'Y' }),
      makeItem('Y', { parentId: 'X' }),
      makeItem('Z', { parentId: 'missing' }),
    ]
    const view = toProgressViewModel(cyclicParents, [], {
      today: day('2027-01-12'),
      groupBy: 'status',
      includeEmptyGroups: true,
    })
    expect(view.rows.map(row => row.depth)).toEqual([1, 1, 0])
    expect(view.groups.map(group => group.key)).toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    expect(view.groups[0]?.rows).toEqual([])

    const descriptors: CapabilityDescriptor[] = [{
      id: 'tag',
      label: 'Tag',
      fields: { kind: { type: 'enum', enum: ['a', 'b'] } },
      version: 1,
    }]
    const tagged = [
      makeItem('T1', { fields: { tag: { kind: 'a' } }, capabilities: ['tag'] }),
    ]
    const grouped = toProgressViewModel(tagged, descriptors, {
      today: day('2027-01-12'),
      groupBy: 'tag.kind',
      includeEmptyGroups: true,
    })
    expect(grouped.groups.map(group => [group.key, group.rows.map(row => row.id)])).toEqual([
      ['a', ['T1']],
      ['b', []],
    ])
  })
})
