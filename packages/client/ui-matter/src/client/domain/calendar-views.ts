/**
 * Pure calendar (month grid) projection. Resolves Item dates with the shared
 * fallback chain, maps dated ranges onto a fixed six-week Monday-first UTC
 * civil-day grid, caps entries per cell with an overflow count, and keeps
 * undated Items in a separate list. Zero React or DOM dependency.
 */
import type { Item, ItemStatus } from '../contract/index.ts'
import { readItemDates } from './item-dates.ts'
import { isoDay, todayCivilDay } from './timeline-model.ts'

const MS_PER_DAY = 86_400_000

/** Maximum entries rendered in one day cell by default. */
export const CALENDAR_MAX_ENTRIES_PER_DAY = 3

/** Number of weeks rendered in the month grid. */
export const CALENDAR_GRID_WEEKS = 6

/** One compact Item entry shown in a calendar cell or the undated list. */
export interface CalendarEntry {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** True when the Item has a milestone target date. */
  readonly milestone: boolean
}

/** One cell of the month grid. */
export interface CalendarCell {
  /** UTC civil day number of the cell. */
  readonly day: number
  /** Civil `YYYY-MM-DD` date of the cell. */
  readonly date: string
  /** True when the cell belongs to the displayed month. */
  readonly inMonth: boolean
  /** True when the cell matches the provided today day. */
  readonly isToday: boolean
  /** Entries shown in the cell, capped at the configured maximum. */
  readonly entries: readonly CalendarEntry[]
  /** Count of additional entries beyond the cap. */
  readonly overflow: number
}

/** Month boundary suggestion for query pushdown. */
export interface CalendarMonthRange {
  /** UTC day number of the first day of the month. */
  readonly startDay: number
  /** UTC day number of the last day of the month. */
  readonly endDay: number
  /** Civil first day of the month. */
  readonly start: string
  /** Civil last day of the month. */
  readonly end: string
}

/** Options for {@link toCalendarViewModel}. */
export interface CalendarViewModelOptions {
  /** Month to display in `YYYY-MM` form; invalid or omitted falls back to today's month. */
  readonly month?: string
  /** Weekday index of the first column using JS Sunday=0; defaults to 1 (Monday). */
  readonly weekStartsOn?: number
  /** UTC day number used for today highlighting; defaults to the local civil date. */
  readonly today?: number
  /** Maximum entries kept in one day cell; defaults to 3. */
  readonly maxEntriesPerDay?: number
}

/** Projected data for the calendar month view. */
export interface CalendarViewModel {
  /** Normalized `YYYY-MM` month being displayed. */
  readonly month: string
  /** Six weeks of seven cells each, starting on `weekStartsOn`. */
  readonly weeks: readonly (readonly CalendarCell[])[]
  /** Items without any usable date. */
  readonly undated: readonly CalendarEntry[]
  /** First and last day of the displayed month. */
  readonly range: CalendarMonthRange
  /** UTC day number of today. */
  readonly today: number
  /** Count of Items whose reversed range was normalized to a single day. */
  readonly invalidRangeCount: number
}

interface ParsedMonth {
  readonly year: number
  readonly monthNumber: number
}

function parseMonth(value: string | undefined): ParsedMonth | undefined {
  if (value === undefined) return undefined
  const match = /^(\d{4})-(\d{2})$/.exec(value)
  if (match === null) return undefined
  const year = Number(match[1])
  const monthNumber = Number(match[2])
  if (monthNumber < 1 || monthNumber > 12) return undefined
  return { year, monthNumber }
}

function monthOfDay(day: number): ParsedMonth {
  const date = new Date(day * MS_PER_DAY)
  return { year: date.getUTCFullYear(), monthNumber: date.getUTCMonth() + 1 }
}

function formatMonth(parsed: ParsedMonth): string {
  return `${String(parsed.year).padStart(4, '0')}-${String(parsed.monthNumber).padStart(2, '0')}`
}

/**
 * Project Items to the calendar month view model. Each dated Item appears in
 * every grid cell its inclusive range covers; each cell keeps up to the
 * configured entry cap and reports the rest as overflow.
 * @param items - Items in the current view.
 * @param options - Month, week start, today, and cell cap options.
 * @returns projected month grid, undated rows, and month range.
 */
export function toCalendarViewModel(
  items: readonly Item[],
  options: CalendarViewModelOptions = {},
): CalendarViewModel {
  const today = options.today ?? todayCivilDay()
  const parsed = parseMonth(options.month) ?? monthOfDay(today)
  const firstDay = Date.UTC(parsed.year, parsed.monthNumber - 1, 1) / MS_PER_DAY
  const lastDay = Date.UTC(parsed.year, parsed.monthNumber, 0) / MS_PER_DAY
  const weekStartsOn = options.weekStartsOn ?? 1
  const firstDow = new Date(firstDay * MS_PER_DAY).getUTCDay()
  const offset = ((firstDow - weekStartsOn) % 7 + 7) % 7
  const gridStart = firstDay - offset
  const gridEnd = gridStart + CALENDAR_GRID_WEEKS * 7 - 1
  const buckets = new Map<number, CalendarEntry[]>()
  const undated: CalendarEntry[] = []
  let invalidRangeCount = 0
  for (const item of items) {
    const dates = readItemDates(item)
    const entry: CalendarEntry = {
      id: item.id,
      title: item.title,
      status: item.status,
      milestone: dates.milestoneDay !== undefined,
    }
    if (dates.undated) {
      undated.push(entry)
      continue
    }
    if (dates.invalidRange) invalidRangeCount += 1
    const clipStart = Math.max(dates.startDay, gridStart)
    const clipEnd = Math.min(dates.endDay, gridEnd)
    if (clipStart > clipEnd) continue
    for (let day = clipStart; day <= clipEnd; day += 1) {
      const existing = buckets.get(day)
      if (existing === undefined) buckets.set(day, [entry])
      else existing.push(entry)
    }
  }
  const maxEntries = options.maxEntriesPerDay ?? CALENDAR_MAX_ENTRIES_PER_DAY
  const weeks: CalendarCell[][] = []
  for (let week = 0; week < CALENDAR_GRID_WEEKS; week += 1) {
    const days: CalendarCell[] = []
    for (let column = 0; column < 7; column += 1) {
      const day = gridStart + week * 7 + column
      const allEntries = buckets.get(day) ?? []
      days.push({
        day,
        date: isoDay(day),
        inMonth: day >= firstDay && day <= lastDay,
        isToday: day === today,
        entries: allEntries.slice(0, maxEntries),
        overflow: Math.max(0, allEntries.length - maxEntries),
      })
    }
    weeks.push(days)
  }
  return {
    month: formatMonth(parsed),
    weeks,
    undated,
    range: {
      startDay: firstDay,
      endDay: lastDay,
      start: isoDay(firstDay),
      end: isoDay(lastDay),
    },
    today,
    invalidRangeCount,
  }
}
