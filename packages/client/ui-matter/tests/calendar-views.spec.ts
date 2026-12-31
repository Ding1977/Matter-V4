import { describe, expect, it } from 'vitest'
import type { Item, ItemStatus } from '../src/client/contract/index.ts'
import {
  CALENDAR_GRID_WEEKS,
  civilDay,
  toCalendarViewModel,
  todayCivilDay,
} from '../src/client/domain/index.ts'

function day(date: string): number {
  const value = civilDay(date)
  if (value === undefined) throw new Error(`bad date ${date}`)
  return value
}

function makeItem(
  id: string,
  fields: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
  status: ItemStatus = 'open',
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

const items: Item[] = [
  makeItem('S1', {
    schedule: { start: '2027-01-05', end: '2027-01-07' },
    milestone: { title: 'M', targetDate: '2027-01-06' },
  }, 'in_progress'),
  makeItem('M1', { milestone: { targetDate: '2027-01-20' } }, 'done'),
  makeItem('R1', { schedule: { start: '2027-01-10', end: '2027-01-05' } }),
  makeItem('O1', { cycle: { start: '2020-01-01', end: '2020-01-02' } }),
  makeItem('B1', { schedule: { start: '2026-12-30', end: '2027-01-02' } }),
  makeItem('U1'),
  makeItem('U2', { milestone: { title: 'No date' } }),
  makeItem('F1', { schedule: { start: '2027-01-15', end: '2027-01-15' } }),
  makeItem('F2', { schedule: { start: '2027-01-15', end: '2027-01-15' } }),
  makeItem('F3', { schedule: { start: '2027-01-15', end: '2027-01-15' } }),
  makeItem('F4', { schedule: { start: '2027-01-15', end: '2027-01-15' } }),
  makeItem('F5', { schedule: { start: '2027-01-15', end: '2027-01-15' } }),
]

describe('toCalendarViewModel month grid', () => {
  it('builds a six-week Monday-first grid with cross-month cells and today', () => {
    const view = toCalendarViewModel(items, { month: '2027-01', today: day('2027-01-01') })
    expect(view.month).toBe('2027-01')
    expect(view.today).toBe(day('2027-01-01'))
    expect(view.weeks).toHaveLength(CALENDAR_GRID_WEEKS)
    expect(view.weeks.every(week => week.length === 7)).toBe(true)

    const cells = view.weeks.flat()
    expect(cells).toHaveLength(42)
    expect(cells[0]).toMatchObject({
      day: day('2026-12-28'),
      date: '2026-12-28',
      inMonth: false,
      isToday: false,
    })
    const firstOfMonth = cells[4]
    expect(firstOfMonth).toMatchObject({
      day: day('2027-01-01'),
      date: '2027-01-01',
      inMonth: true,
      isToday: true,
    })
    expect(cells.filter(cell => cell.inMonth)).toHaveLength(31)
    expect(cells[34]?.date).toBe('2027-01-31')
    expect(cells[41]?.date).toBe('2027-02-07')
    expect(view.range).toEqual({
      startDay: day('2027-01-01'),
      endDay: day('2027-01-31'),
      start: '2027-01-01',
      end: '2027-01-31',
    })
    expect(view.invalidRangeCount).toBe(1)
  })

  it('places ranges in every covered cell, caps entries, and tracks overflow', () => {
    const view = toCalendarViewModel(items, { month: '2027-01', today: day('2027-01-01') })
    const cellOf = (date: string) => view.weeks.flat().find(cell => cell.date === date)
    expect(cellOf('2027-01-05')?.entries.map(entry => entry.id)).toEqual(['S1'])
    expect(cellOf('2027-01-05')?.entries[0]?.milestone).toBe(true)
    expect(cellOf('2027-01-06')?.entries.map(entry => entry.id)).toEqual(['S1'])
    expect(cellOf('2027-01-07')?.entries.map(entry => entry.id)).toEqual(['S1'])
    expect(cellOf('2027-01-08')?.entries).toEqual([])
    expect(cellOf('2027-01-20')?.entries.map(entry => entry.id)).toEqual(['M1'])
    expect(cellOf('2027-01-20')?.entries[0]?.milestone).toBe(true)
    expect(cellOf('2027-01-09')?.entries).toEqual([])
    expect(cellOf('2027-01-10')?.entries.map(entry => entry.id)).toEqual(['R1'])
    expect(cellOf('2027-01-06')?.overflow).toBe(0)
    expect(cellOf('2026-12-30')?.entries.map(entry => entry.id)).toEqual(['B1'])
    expect(cellOf('2027-01-02')?.entries.map(entry => entry.id)).toEqual(['B1'])

    const overflowCell = cellOf('2027-01-15')
    expect(overflowCell?.entries.map(entry => entry.id)).toEqual(['F1', 'F2', 'F3'])
    expect(overflowCell?.overflow).toBe(2)

    expect(view.undated).toEqual([
      { id: 'U1', title: 'Item U1', status: 'open', milestone: false },
      { id: 'U2', title: 'Item U2', status: 'open', milestone: false },
    ])
  })

  it('honors a custom per-cell cap and week start', () => {
    const capped = toCalendarViewModel(items.slice(7), {
      month: '2027-01',
      today: day('2027-01-01'),
      maxEntriesPerDay: 2,
    })
    const overflowCell = capped.weeks.flat().find(cell => cell.date === '2027-01-15')
    expect(overflowCell?.entries.map(entry => entry.id)).toEqual(['F1', 'F2'])
    expect(overflowCell?.overflow).toBe(3)

    const sundayFirst = toCalendarViewModel([], {
      month: '2027-01',
      today: day('2027-01-01'),
      weekStartsOn: 0,
    })
    expect(sundayFirst.weeks[0][0]?.date).toBe('2026-12-27')
  })
})

describe('toCalendarViewModel month boundaries and fallbacks', () => {
  it('handles leap years and non-leap February', () => {
    const leap = toCalendarViewModel([], { month: '2028-02', today: day('2028-02-15') })
    expect(leap.range).toEqual({
      startDay: day('2028-02-01'),
      endDay: day('2028-02-29'),
      start: '2028-02-01',
      end: '2028-02-29',
    })
    expect(leap.weeks.flat().filter(cell => cell.inMonth)).toHaveLength(29)
    const shortest = toCalendarViewModel([], { month: '2027-02' , today: day('2027-02-15') })
    expect(shortest.range.end).toBe('2027-02-28')
  })

  it('falls back to today month for omitted or invalid month input', () => {
    const fallbackToday = day('2027-03-15')
    const omitted = toCalendarViewModel([], { today: fallbackToday })
    expect(omitted.month).toBe('2027-03')
    expect(omitted.range.start).toBe('2027-03-01')
    expect(toCalendarViewModel([], { month: '2027-3', today: fallbackToday }).month).toBe('2027-03')
    expect(toCalendarViewModel([], { month: '2027-13', today: fallbackToday }).month).toBe('2027-03')
  })

  it('uses the local civil date when today is omitted', () => {
    const view = toCalendarViewModel([], { month: '2027-01' })
    expect(view.today).toBe(todayCivilDay())
    expect(view.weeks.flat().some(cell => cell.isToday)).toBe(
      isoMonthOf(todayCivilDay()) === '2027-01',
    )
  })
})

function isoMonthOf(dayNumber: number): string {
  const date = new Date(dayNumber * 86_400_000)
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}
