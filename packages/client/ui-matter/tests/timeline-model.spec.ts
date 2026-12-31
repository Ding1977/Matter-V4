import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TIMELINE_ZOOM,
  TIMELINE_BAR_MIN_WIDTH,
  TIMELINE_ZOOM_MAX,
  TIMELINE_ZOOM_MIN,
  buildTimelineTicks,
  civilDay,
  clampTimelineZoom,
  fitTimelineRange,
  isoDay,
  panTimeline,
  timelineBar,
  timelineMarker,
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
