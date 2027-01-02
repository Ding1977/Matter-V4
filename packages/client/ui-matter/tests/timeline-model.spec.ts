import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TIMELINE_ZOOM,
  TIMELINE_BAR_MIN_WIDTH,
  TIMELINE_ZOOM_LEVELS,
  TIMELINE_ZOOM_MAX,
  TIMELINE_ZOOM_MIN,
  TIMELINE_ZOOM_PRESETS,
  TIMELINE_TICK_LABEL_PADDING,
  anchorTimelineZoom,
  buildTimelineTicks,
  buildTimelineWindowScale,
  civilDay,
  clampTimelineZoom,
  estimateTimelineLabelWidth,
  fitTimelineRange,
  fitTimelineView,
  initialTimelineViewStart,
  isoDay,
  panTimeline,
  panTimelineViewStart,
  stepTimelineZoom,
  timelineBar,
  timelineDatedBounds,
  timelineMarker,
  timelineRangeLabel,
  timelineTickLabelFits,
  timelineTickUnits,
  timelineViewStartForDayCenter,
  timelineViewStartForRangeCenter,
  timelineWindowBounds,
  timelineZoomLevel,
  todayCivilDay,
  zoomTimeline,
} from '../src/client/domain/index.ts'

describe('UTC civil-day helpers', () => {
  it('parses valid civil dates and rejects malformed or impossible values', () => {
    expect(civilDay('1970-01-01')).toBe(0)
    expect(civilDay('2026-12-31')).toBe(isoDayToNumber('2026-12-31'))
    expect(civilDay(undefined)).toBeUndefined()
    expect(civilDay('2026/01/01')).toBeUndefined()
    expect(civilDay('2026-1-1')).toBeUndefined()
    expect(civilDay('2026-13-01')).toBeUndefined()
    expect(civilDay('2026-00-10')).toBeUndefined()
    expect(civilDay('2026-01-00')).toBeUndefined()
    expect(civilDay('2026-01-32')).toBeUndefined()
    expect(civilDay('2026-02-30')).toBeUndefined()
  })

  it('formats UTC day numbers without timezone drift', () => {
    expect(isoDay(0)).toBe('1970-01-01')
    expect(isoDay(civilDay('2027-01-01') as number)).toBe('2027-01-01')
    expect(isoDay(civilDay('2024-02-29') as number)).toBe('2024-02-29')
  })

  it('uses the local calendar date for todayCivilDay', () => {
    const now = new Date(2026, 11, 31, 23, 30)
    const expected = Date.UTC(2026, 11, 31) / 86_400_000
    expect(todayCivilDay(now)).toBe(expected)
    expect(Number.isInteger(todayCivilDay())).toBe(true)
  })
})

function isoDayToNumber(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) as RegExpExecArray
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000
}

describe('timeline zoom and canvas geometry', () => {
  it('clamps zoom values and falls back on non-finite input', () => {
    expect(clampTimelineZoom(Number.NaN)).toBe(DEFAULT_TIMELINE_ZOOM)
    expect(clampTimelineZoom(Number.POSITIVE_INFINITY)).toBe(DEFAULT_TIMELINE_ZOOM)
    expect(clampTimelineZoom(0.01)).toBe(TIMELINE_ZOOM_MIN)
    expect(clampTimelineZoom(100)).toBe(TIMELINE_ZOOM_MAX)
    expect(clampTimelineZoom(8)).toBe(8)
  })

  it('positions bars with minimum width and same-day pills', () => {
    const canvas = { startDay: 10, dayWidth: 10, width: 400 }
    expect(timelineBar({ startDay: 10, endDay: 12 }, canvas)).toEqual({
      left: 0,
      width: 30,
      sameDay: false,
    })
    expect(timelineBar({ startDay: 11, endDay: 11 }, canvas)).toEqual({
      left: 5,
      width: 20,
      sameDay: true,
    })
    const narrowCanvas = { startDay: 10, dayWidth: 1, width: 100 }
    expect(timelineBar({ startDay: 10, endDay: 10 }, narrowCanvas)).toEqual({
      left: 0.5 - TIMELINE_BAR_MIN_WIDTH / 2,
      width: TIMELINE_BAR_MIN_WIDTH,
      sameDay: true,
    })
    expect(timelineBar({ startDay: 0, endDay: 0 }, { startDay: 0, dayWidth: 1, width: 100 }, 4)).toEqual({
      left: -1.5,
      width: 4,
      sameDay: true,
    })
    expect(timelineBar({ startDay: 0, endDay: 0 }, { startDay: 0, dayWidth: 1, width: 100 }, 0)).toEqual({
      left: 0,
      width: 1,
      sameDay: true,
    })
  })

  it('centers markers in their civil day cell', () => {
    expect(timelineMarker(10, { startDay: 9, dayWidth: 5, width: 100 })).toEqual({ left: 7.5 })
    expect(timelineMarker(0, { startDay: 0, dayWidth: 0, width: 100 })).toEqual({
      left: 0.5 * TIMELINE_ZOOM_MIN,
    })
  })

  it('generates day, week, and month tick bands for the visible window', () => {
    const dayScale = buildTimelineTicks({ startDay: 0, dayWidth: 20, width: 100 }, 0)
    expect(dayScale.minorUnit).toBe('day')
    expect(dayScale.majorUnit).toBe('month')
    expect(dayScale.window).toEqual({ startDay: 0, endDay: 5 })
    expect(dayScale.minor).toHaveLength(5)
    expect(dayScale.minor[0]).toEqual({
      startDay: 0,
      endDay: 1,
      left: 0,
      width: 20,
      label: '1',
    })
    expect(dayScale.major[0]?.label).toBe('1970-01')

    const weekScale = buildTimelineTicks({ startDay: 0, dayWidth: 8, width: 56 }, 0)
    expect(weekScale.minorUnit).toBe('week')
    expect(weekScale.minor.map(tick => tick.label)).toEqual(['12/29', '1/5'])
    expect(weekScale.minor[0]).toMatchObject({ startDay: -3, endDay: 4, left: -24, width: 56 })
    expect(weekScale.major[0]?.label).toBe('1970-01')

    const monthScale = buildTimelineTicks({ startDay: 0, dayWidth: 2, width: 40 }, 0)
    expect(monthScale.minorUnit).toBe('month')
    expect(monthScale.minor).toHaveLength(1)
    expect(monthScale.minor[0]).toEqual({
      startDay: 0,
      endDay: 31,
      left: 0,
      width: 62,
      label: '1970-01',
    })
    expect(monthScale.major).toEqual(monthScale.minor)

    const defaultBuffer = buildTimelineTicks({ startDay: 0, dayWidth: 20, width: 0 })
    expect(defaultBuffer.window.endDay).toBeGreaterThan(0)
  })

  it('fits dated ranges into the canvas with clamping and margins', () => {
    expect(fitTimelineRange([], 400)).toBeUndefined()
    expect(fitTimelineRange([undefined], 400)).toBeUndefined()
    const fit = fitTimelineRange([undefined, { startDay: 5, endDay: 12 }, { startDay: 8, endDay: 10 }], 20)
    expect(fit).toEqual({ zoom: 5, startDay: 1, endDay: 17 })
    const wide = fitTimelineRange([{ startDay: 0, endDay: 99999 }], 800)
    expect(wide?.zoom).toBe(TIMELINE_ZOOM_MIN)
    const capped = fitTimelineRange([{ startDay: 0, endDay: 0 }], 800)
    expect(capped?.zoom).toBe(TIMELINE_ZOOM_MAX)
  })

  it('pans and zooms with clamped day width and optional anchor', () => {
    expect(panTimeline(10, 50, 5)).toBe(20)
    expect(panTimeline(10, 50, Number.NaN)).toBe(20)

    expect(zoomTimeline({ startDay: 0, dayWidth: 5, width: 200 }, 1.25)).toEqual({
      startDay: 4,
      dayWidth: 6.25,
      width: 200,
    })
    expect(zoomTimeline({ startDay: 0, dayWidth: 5, width: 200 }, 2, 50)).toEqual({
      startDay: 5,
      dayWidth: 10,
      width: 200,
    })
    expect(zoomTimeline({ startDay: 0, dayWidth: 5, width: 0 }, 100)).toEqual({
      startDay: 0,
      dayWidth: TIMELINE_ZOOM_MAX,
      width: 0,
    })
    expect(zoomTimeline({ startDay: 0, dayWidth: 5, width: 100 }, 0)).toEqual({
      startDay: -490,
      dayWidth: TIMELINE_ZOOM_MIN,
      width: 100,
    })
  })
})

describe('v3 timeline window scale, fit, and zoom helpers', () => {
  it('steps zoom, bounds windows, and formats range labels', () => {
    expect(stepTimelineZoom(5, 1)).toBeCloseTo(6.25, 5)
    expect(stepTimelineZoom(5, -1)).toBeCloseTo(4, 5)
    expect(stepTimelineZoom(TIMELINE_ZOOM_MAX, 1)).toBe(TIMELINE_ZOOM_MAX)
    expect(stepTimelineZoom(TIMELINE_ZOOM_MIN, -1)).toBe(TIMELINE_ZOOM_MIN)
    expect(timelineWindowBounds({ startDay: 10, dayWidth: 5, width: 100 }, 20)).toEqual({
      startDay: 6,
      endDay: 34,
    })
    expect(timelineWindowBounds({ startDay: 0, dayWidth: 0, width: -5 }, 0)).toEqual({
      startDay: 0,
      endDay: 0,
    })
    expect(timelineDatedBounds([undefined, { startDay: 5, endDay: 9 }, { startDay: 2, endDay: 12 }])).toEqual({
      startDay: 2,
      endDay: 13,
    })
    expect(timelineDatedBounds([undefined])).toBeUndefined()
    expect(timelineRangeLabel(10, 51, 5)).toBe('1970-01-11 – 1970-01-21')
    expect(timelineRangeLabel(10, 0, Number.NaN)).toContain('1970-01-11')
  })

  it('computes view starts, fit views, pan, and anchored zoom', () => {
    expect(timelineViewStartForDayCenter(10, 100, 5)).toBe(0.5)
    expect(timelineViewStartForDayCenter(10, -10, 5)).toBe(10.5)
    expect(timelineViewStartForRangeCenter([{ startDay: 10, endDay: 20 }], 100, 5)).toBe(5.5)
    expect(timelineViewStartForRangeCenter([], 100, 5)).toBeUndefined()
    expect(initialTimelineViewStart([{ startDay: 10, endDay: 20 }], 50, 100, 5)).toBe(5.5)
    expect(initialTimelineViewStart([], 50, 100, 5)).toBe(40.5)
    expect(fitTimelineView([], 400)).toBeUndefined()
    const fit = fitTimelineView([{ startDay: 0, endDay: 9 }], 400)
    expect(fit?.zoom).toBe(TIMELINE_ZOOM_MAX)
    expect(fit?.startDay).toBeCloseTo(-3.3333, 3)
    const tiny = fitTimelineView([{ startDay: 0, endDay: 99999 }], 20)
    expect(tiny?.zoom).toBe(TIMELINE_ZOOM_MIN)
    expect(panTimelineViewStart(10, 50, 5)).toBe(20)
    expect(anchorTimelineZoom(0, 5, 10, 200)).toBe(10)
    expect(anchorTimelineZoom(0, 5, 10, 200, 50)).toBe(5)
    expect(anchorTimelineZoom(0, 5, 10, -50, 50)).toBe(5)
  })

  it('estimates labels and picks density tick units', () => {
    expect(estimateTimelineLabelWidth('Jan 2027')).toBe('Jan 2027'.length * 6)
    expect(estimateTimelineLabelWidth('1月')).toBe(6 + 10)
    expect(TIMELINE_ZOOM_LEVELS).toEqual(['day', 'week', 'month', 'quarter', 'half_year', 'year'])
    expect(TIMELINE_ZOOM_PRESETS.day).toBe(22)
    expect(timelineTickUnits(22)).toEqual({ minor: 'day', major: 'week' })
    expect(timelineTickUnits(8)).toEqual({ minor: 'week', major: 'month' })
    expect(timelineTickUnits(2.5)).toEqual({ minor: 'month', major: 'quarter' })
    expect(timelineTickUnits(0.9)).toEqual({ minor: 'quarter', major: 'half_year' })
    expect(timelineTickUnits(0.25)).toEqual({ minor: 'half_year', major: 'year' })
    expect(timelineTickUnits(0.1)).toEqual({ minor: 'year', major: 'year' })
    expect(timelineTickUnits(24)).toEqual({ minor: 'day', major: 'week' })
    expect(timelineZoomLevel(8)).toBe('week')
    expect(timelineZoomLevel(Number.NaN)).toBe('week')
  })

  it('builds localized window scales across every unit and checks tick fit', () => {
    const start = civilDay('2027-01-01') ?? 0
    const widths = [22, 8, 2.5, 0.9, 0.25, 0.1]
    for (const dayWidth of widths) {
      for (const locale of ['zh', 'en'] as const) {
        const scale = buildTimelineWindowScale({ startDay: start, dayWidth, width: 600 }, locale, 0)
        expect(scale.major.length).toBeGreaterThan(0)
        expect(scale.minor.length).toBeGreaterThan(0)
        expect(scale.majorUnit).toBe(timelineTickUnits(dayWidth).major)
        expect(scale.minorUnit).toBe(timelineTickUnits(dayWidth).minor)
      }
    }
    const zhYear = buildTimelineWindowScale({ startDay: start, dayWidth: 0.1, width: 600 }, 'zh', 0)
    expect(zhYear.minor.some(tick => tick.label.endsWith('年'))).toBe(true)
    const enYear = buildTimelineWindowScale({ startDay: start, dayWidth: 0.1, width: 600 }, 'en', 0)
    expect(enYear.minor.some(tick => tick.label === '2027')).toBe(true)
    const zhHalf = buildTimelineWindowScale({ startDay: start, dayWidth: 0.9, width: 900 }, 'zh', 0)
    expect(zhHalf.major.some(tick => tick.label.includes('上半年') || tick.label.includes('下半年'))).toBe(true)
    const enHalf = buildTimelineWindowScale({ startDay: start, dayWidth: 0.9, width: 900 }, 'en', 0)
    expect(enHalf.major.some(tick => tick.label.startsWith('H'))).toBe(true)
    const zhQuarter = buildTimelineWindowScale({ startDay: start, dayWidth: 2.5, width: 900 }, 'zh', 0)
    expect(zhQuarter.major.some(tick => tick.label.includes('年Q'))).toBe(true)
    const enQuarter = buildTimelineWindowScale({ startDay: start, dayWidth: 2.5, width: 900 }, 'en', 0)
    expect(enQuarter.major.some(tick => tick.label.startsWith('Q'))).toBe(true)
    const zhMonth = buildTimelineWindowScale({ startDay: start, dayWidth: 2.5, width: 300 }, 'zh', 0)
    expect(zhMonth.minor.some(tick => tick.label.includes('月'))).toBe(true)
    const enMonth = buildTimelineWindowScale({ startDay: start, dayWidth: 2.5, width: 300 }, 'en', 0)
    expect(enMonth.minor.some(tick => tick.label.length > 0)).toBe(true)
    const minorDay = buildTimelineWindowScale({ startDay: start, dayWidth: 22, width: 100 }, 'en', 0)
    expect(minorDay.minor[0]?.label).toBe('1')
    expect(minorDay.major[0]?.label).toContain('/')
    const minorWeek = buildTimelineWindowScale({ startDay: start, dayWidth: 8, width: 100 }, 'en', 0)
    expect(minorWeek.minor[0]?.label).toContain('/')

    const tick = { startDay: start, endDay: start + 1, left: 10, width: 100, label: '1' }
    expect(timelineTickLabelFits(tick, 'day', false, 'en', 300)).toBe(true)
    expect(timelineTickLabelFits({ ...tick, left: -1 }, 'day', false, 'en', 300)).toBe(false)
    expect(timelineTickLabelFits({ ...tick, width: 4 }, 'day', false, 'en', 300)).toBe(false)
    expect(timelineTickLabelFits({ ...tick, left: 291 }, 'day', false, 'en', 300)).toBe(false)
    expect(TIMELINE_TICK_LABEL_PADDING).toBe(4)
    const huge = buildTimelineWindowScale({ startDay: 0, dayWidth: 0.1, width: 1_000_000 }, 'en', 0)
    expect(huge.minor.length).toBeLessThanOrEqual(2001)
    const july = civilDay('2027-07-01') ?? 0
    const halfFromJuly = buildTimelineWindowScale({ startDay: july, dayWidth: 0.25, width: 800 }, 'zh', 0)
    expect(halfFromJuly.minor.some(tick => tick.label.includes('下半年'))).toBe(true)
  })
})
