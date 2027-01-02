/**
 * Pure UTC civil-day math and a continuously zoomable pixel canvas for the
 * progress view. Day numbers count UTC midnights so formatting never shifts
 * with the local timezone; bars, milestone markers, and tick bands are pure
 * functions of the canvas so they are unit-testable without React or the DOM.
 *
 * Ranges are inclusive civil-day pairs; the canvas has no fixed start or end
 * and ticks are generated only for the viewport plus a pixel buffer.
 */
const MS_PER_DAY = 86_400_000

/** Smallest allowed timeline zoom in pixels per civil day. */
export const TIMELINE_ZOOM_MIN = 0.1

/** Largest allowed timeline zoom in pixels per civil day. */
export const TIMELINE_ZOOM_MAX = 24

/** Default timeline zoom in pixels per civil day. */
export const DEFAULT_TIMELINE_ZOOM = 5

/** Multiplier applied by one zoom step. */
export const TIMELINE_ZOOM_STEP = 1.25

/** Horizontal buffer rendered around the viewport so panning stays seamless. */
export const TIMELINE_VIEW_BUFFER_PX = 160

/** Smallest readable bar width in pixels, also used for same-day pills. */
export const TIMELINE_BAR_MIN_WIDTH = 20

/** Inclusive civil-day range used by bars and markers. */
export interface TimelineRange {
  /** UTC day number of the first day. */
  readonly startDay: number
  /** UTC day number of the last day. */
  readonly endDay: number
}

/** Pixel canvas projection: left-edge day, pixels per day, and visible width. */
export interface TimelineCanvas {
  /** Continuous day at the left edge of the time pane. */
  readonly startDay: number
  /** Pixels per civil day. */
  readonly dayWidth: number
  /** Visible time-pane width in CSS pixels. */
  readonly width: number
}

/** Pixel rectangle of one bar relative to the canvas left edge. */
export interface TimelineBarGeometry {
  /** Left edge in pixels. */
  readonly left: number
  /** Width in pixels, at least the configured minimum. */
  readonly width: number
  /** True when start and end fall on the same civil day. */
  readonly sameDay: boolean
}

/** Pixel placement of one day-centered marker. */
export interface TimelineMarkerGeometry {
  /** Marker center in pixels relative to the canvas left edge. */
  readonly left: number
}

/** One labeled header segment with pixel placement relative to the canvas. */
export interface TimelineTick {
  /** Inclusive UTC day number where the tick starts. */
  readonly startDay: number
  /** Exclusive UTC day number where the tick ends. */
  readonly endDay: number
  /** Left edge in pixels relative to the canvas origin. */
  readonly left: number
  /** Width in pixels. */
  readonly width: number
  /** Display label generated from the tick start day. */
  readonly label: string
}

/** Calendar unit used by one tick band. */
export type TimelineTickUnit = 'day' | 'week' | 'month'

/** Contiguous day window covered by a tick scale. */
export interface TimelineWindow {
  /** Continuous start day of the rendered window. */
  readonly startDay: number
  /** Continuous end day of the rendered window. */
  readonly endDay: number
}

/** Header tick bands generated for one canvas window. */
export interface TimelineScale {
  /** Clamped pixels per civil day. */
  readonly dayWidth: number
  /** Visible width in CSS pixels. */
  readonly width: number
  /** Rendered window including the pixel buffer. */
  readonly window: TimelineWindow
  /** Coarser tick band unit. */
  readonly majorUnit: TimelineTickUnit
  /** Finer tick band unit. */
  readonly minorUnit: TimelineTickUnit
  /** Major ticks intersecting the window. */
  readonly major: readonly TimelineTick[]
  /** Minor ticks intersecting the window. */
  readonly minor: readonly TimelineTick[]
}

/** Fitted view range produced by {@link fitTimelineRange}. */
export interface TimelineFit {
  /** Clamped pixels per civil day. */
  readonly zoom: number
  /** Continuous day at the left edge of the fitted viewport. */
  readonly startDay: number
  /** Continuous day at the right edge of the fitted viewport. */
  readonly endDay: number
}

/**
 * Clamp a zoom value into the supported pixels-per-day range; non-finite
 * values fall back to the default zoom.
 * @param value - candidate pixels per civil day.
 * @returns finite zoom within bounds.
 */
export function clampTimelineZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TIMELINE_ZOOM
  return Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, value))
}

/**
 * Parse a civil `YYYY-MM-DD` date as a UTC day number; malformed or
 * impossible dates return undefined.
 * @param date - civil date string.
 * @returns UTC day number since 1970-01-01, or undefined.
 */
export function civilDay(date: string | undefined): number | undefined {
  if (date === undefined) return undefined
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (match === null) return undefined
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  const ms = Date.UTC(year, month - 1, day)
  const parsed = new Date(ms)
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return undefined
  }
  return ms / MS_PER_DAY
}

/**
 * Format a UTC day number as civil `YYYY-MM-DD`.
 * @param day - UTC day number.
 * @returns civil date string.
 */
export function isoDay(day: number): string {
  const date = new Date(day * MS_PER_DAY)
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const dayOfMonth = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${dayOfMonth}`
}

/**
 * Today's local calendar date as a UTC day number.
 * @param now - clock instant; defaults to the current time.
 * @returns UTC day number of the local calendar date.
 */
export function todayCivilDay(now: Date = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / MS_PER_DAY
}

/**
 * Position an inclusive range as a pixel bar relative to the canvas start.
 * Narrow bars widen to `minWidth` around their center so same-day entries
 * read as a pill instead of a sliver.
 * @param range - inclusive day range.
 * @param canvas - active canvas projection.
 * @param minWidth - smallest readable bar width in pixels.
 * @returns bar geometry relative to the canvas left edge.
 */
export function timelineBar(
  range: TimelineRange,
  canvas: TimelineCanvas,
  minWidth: number = TIMELINE_BAR_MIN_WIDTH,
): TimelineBarGeometry {
  const dayWidth = clampTimelineZoom(canvas.dayWidth)
  const rawLeft = (range.startDay - canvas.startDay) * dayWidth
  const rawWidth = (range.endDay - range.startDay + 1) * dayWidth
  const sameDay = range.startDay === range.endDay
  const floor = Math.max(1, minWidth)
  if (rawWidth >= floor) return { left: rawLeft, width: rawWidth, sameDay }
  const center = rawLeft + rawWidth / 2
  return { left: center - floor / 2, width: floor, sameDay }
}

/**
 * Center a milestone or today marker in its civil day cell.
 * @param day - UTC day number.
 * @param canvas - active canvas projection.
 * @returns marker geometry relative to the canvas left edge.
 */
export function timelineMarker(day: number, canvas: TimelineCanvas): TimelineMarkerGeometry {
  const dayWidth = clampTimelineZoom(canvas.dayWidth)
  return { left: (day - canvas.startDay + 0.5) * dayWidth }
}

function partsOf(day: number): { readonly year: number; readonly monthIndex: number; readonly dayOfMonth: number } {
  const date = new Date(day * MS_PER_DAY)
  return {
    year: date.getUTCFullYear(),
    monthIndex: date.getUTCMonth(),
    dayOfMonth: date.getUTCDate(),
  }
}

function dayFromParts(year: number, monthIndex: number, dayOfMonth: number): number {
  return Date.UTC(year, monthIndex, dayOfMonth) / MS_PER_DAY
}

function unitStart(day: number, unit: TimelineTickUnit): number {
  if (unit === 'day') return day
  if (unit === 'week') {
    const offset = ((day + 3) % 7 + 7) % 7
    return day - offset
  }
  const parts = partsOf(day)
  return dayFromParts(parts.year, parts.monthIndex, 1)
}

function nextUnitStart(start: number, unit: TimelineTickUnit): number {
  if (unit === 'day') return start + 1
  if (unit === 'week') return start + 7
  const parts = partsOf(start)
  return dayFromParts(parts.year, parts.monthIndex + 1, 1)
}

function tickLabel(unit: TimelineTickUnit, anchorDay: number): string {
  const parts = partsOf(anchorDay)
  if (unit === 'day') return String(parts.dayOfMonth)
  if (unit === 'week') return `${String(parts.monthIndex + 1)}/${String(parts.dayOfMonth)}`
  return `${String(parts.year).padStart(4, '0')}-${String(parts.monthIndex + 1).padStart(2, '0')}`
}

function minorUnitFor(dayWidth: number): TimelineTickUnit {
  if (dayWidth >= 16) return 'day'
  if (dayWidth >= 5) return 'week'
  return 'month'
}

function ticksBetween(
  window: TimelineWindow,
  unit: TimelineTickUnit,
  originDay: number,
  dayWidth: number,
): TimelineTick[] {
  const ticks: TimelineTick[] = []
  let anchor = unitStart(Math.floor(window.startDay), unit)
  while (anchor < window.endDay) {
    const next = nextUnitStart(anchor, unit)
    ticks.push({
      startDay: anchor,
      endDay: next,
      left: (anchor - originDay) * dayWidth,
      width: (next - anchor) * dayWidth,
      label: tickLabel(unit, anchor),
    })
    anchor = next
  }
  return ticks
}

/**
 * Build only the tick bands intersecting the visible viewport plus buffer.
 * @param canvas - active canvas projection.
 * @param bufferPx - pixels rendered beyond each viewport edge.
 * @returns density-selected major/minor ticks relative to the canvas origin.
 */
export function buildTimelineTicks(
  canvas: TimelineCanvas,
  bufferPx: number = TIMELINE_VIEW_BUFFER_PX,
): TimelineScale {
  const dayWidth = clampTimelineZoom(canvas.dayWidth)
  const width = Math.max(0, canvas.width)
  const window: TimelineWindow = {
    startDay: canvas.startDay - bufferPx / dayWidth,
    endDay: canvas.startDay + (width + bufferPx) / dayWidth,
  }
  const minorUnit = minorUnitFor(dayWidth)
  const majorUnit: TimelineTickUnit = 'month'
  return {
    dayWidth,
    width,
    window,
    majorUnit,
    minorUnit,
    major: ticksBetween(window, majorUnit, canvas.startDay, dayWidth),
    minor: ticksBetween(window, minorUnit, canvas.startDay, dayWidth),
  }
}

/**
 * Fit and center dated ranges inside an available canvas width. Undated
 * entries are ignored; zero dated ranges return undefined.
 * @param ranges - inclusive day ranges.
 * @param availableWidth - visible canvas width in pixels.
 * @returns fitted zoom and visible day window, or undefined.
 */
export function fitTimelineRange(
  ranges: readonly (TimelineRange | undefined)[],
  availableWidth: number,
): TimelineFit | undefined {
  const dated = ranges.filter((range): range is TimelineRange => range !== undefined)
  if (dated.length === 0) return undefined
  let first = dated[0].startDay
  let last = dated[0].endDay
  for (const range of dated.slice(1)) {
    first = Math.min(first, range.startDay)
    last = Math.max(last, range.endDay)
  }
  const width = Math.max(80, availableWidth)
  const usable = Math.max(40, width - 40)
  const spanDays = Math.max(1, last - first + 1)
  const zoom = clampTimelineZoom(usable / spanDays)
  const visibleDays = width / zoom
  const startDay = first - (visibleDays - spanDays) / 2
  return { zoom, startDay, endDay: startDay + visibleDays }
}

/**
 * Pan the continuous view start by a pixel delta.
 * @param startDay - current left-edge day.
 * @param deltaPx - horizontal content delta in pixels.
 * @param dayWidth - pixels per civil day.
 * @returns next left-edge day.
 */
export function panTimeline(startDay: number, deltaPx: number, dayWidth: number): number {
  return startDay + deltaPx / clampTimelineZoom(dayWidth)
}

/**
 * Scale the canvas around an anchor pixel while keeping the anchored day under
 * the same pixel. Omitting `anchorX` anchors the viewport center.
 * @param canvas - current canvas projection.
 * @param factor - zoom multiplier applied to the current day width.
 * @param anchorX - optional anchor pixel from the pane's left edge.
 * @returns next canvas with clamped day width and anchored start day.
 */
export function zoomTimeline(canvas: TimelineCanvas, factor: number, anchorX?: number): TimelineCanvas {
  const currentDayWidth = clampTimelineZoom(canvas.dayWidth)
  const nextDayWidth = clampTimelineZoom(currentDayWidth * factor)
  const width = Math.max(0, canvas.width)
  const anchor = anchorX ?? width / 2
  const anchorDay = canvas.startDay + anchor / currentDayWidth
  return {
    startDay: anchorDay - anchor / nextDayWidth,
    dayWidth: nextDayWidth,
    width: canvas.width,
  }
}

/** Named density levels shown in the timeline zoom control. */
export type TimelineLevel = 'day' | 'week' | 'month' | 'quarter' | 'half_year' | 'year'

/** Named density levels in fine-to-coarse display order. */
export const TIMELINE_ZOOM_LEVELS: readonly TimelineLevel[] = [
  'day', 'week', 'month', 'quarter', 'half_year', 'year',
]

/** Pixels-per-day value selected by each density level preset. */
export const TIMELINE_ZOOM_PRESETS: Readonly<Record<TimelineLevel, number>> = {
  day: 22,
  week: 8,
  month: 2.5,
  quarter: 0.9,
  half_year: 0.25,
  year: 0.12,
}

/** Half-open day interval (start inclusive, end exclusive). */
export interface TimelineBounds {
  /** Inclusive UTC start day. */
  readonly startDay: number
  /** Exclusive UTC end day. */
  readonly endDay: number
}

/**
 * Step a zoom value by one in/out multiplier, clamped.
 * @param zoom - current zoom.
 * @param direction - +1 to zoom in, -1 to zoom out.
 * @returns the next clamped zoom.
 */
export function stepTimelineZoom(zoom: number, direction: 1 | -1): number {
  return clampTimelineZoom(clampTimelineZoom(zoom) * (direction > 0 ? TIMELINE_ZOOM_STEP : 1 / TIMELINE_ZOOM_STEP))
}

/**
 * Build the half-open day interval covering the viewport plus a pixel buffer.
 * @param canvas - active canvas projection.
 * @param bufferPx - pixels rendered beyond each viewport edge.
 * @returns window bounds in continuous day numbers.
 */
export function timelineWindowBounds(canvas: TimelineCanvas, bufferPx: number = TIMELINE_VIEW_BUFFER_PX): TimelineBounds {
  const dayWidth = clampTimelineZoom(canvas.dayWidth)
  const width = Math.max(0, canvas.width)
  return {
    startDay: canvas.startDay - bufferPx / dayWidth,
    endDay: canvas.startDay + (width + bufferPx) / dayWidth,
  }
}

/**
 * Compute the enclosing half-open bounds of dated ranges.
 * @param ranges - dated ranges; undated entries are ignored.
 * @returns bounds, or undefined when no range is dated.
 */
export function timelineDatedBounds(ranges: readonly (TimelineRange | undefined)[]): TimelineBounds | undefined {
  let first: number | undefined
  let last: number | undefined
  for (const range of ranges) {
    if (range === undefined) continue
    first = first === undefined ? range.startDay : Math.min(first, range.startDay)
    last = last === undefined ? range.endDay : Math.max(last, range.endDay)
  }
  if (first === undefined || last === undefined) return undefined
  return { startDay: first, endDay: last + 1 }
}

/**
 * Compute a view start that puts one civil day's cell center at the viewport
 * center.
 * @param day - UTC day number whose cell should appear centered.
 * @param canvasWidth - visible time-pane width in pixels.
 * @param dayWidth - pixels per civil day.
 * @returns continuous day at the left edge.
 */
export function timelineViewStartForDayCenter(day: number, canvasWidth: number, dayWidth: number): number {
  return day + 0.5 - Math.max(0, canvasWidth) / (2 * clampTimelineZoom(dayWidth))
}

/**
 * Center a dated range inside the viewport at the current zoom.
 * @param ranges - dated ranges; undated entries are ignored.
 * @param canvasWidth - visible time-pane width in pixels.
 * @param dayWidth - pixels per civil day.
 * @returns continuous day at the left edge, or undefined without dated ranges.
 */
export function timelineViewStartForRangeCenter(
  ranges: readonly (TimelineRange | undefined)[],
  canvasWidth: number,
  dayWidth: number,
): number | undefined {
  const bounds = timelineDatedBounds(ranges)
  if (bounds === undefined) return undefined
  const center = (bounds.startDay + bounds.endDay) / 2
  return center - Math.max(0, canvasWidth) / (2 * clampTimelineZoom(dayWidth))
}

/**
 * Compute a view start for first paint: center data when present, otherwise
 * center today so the initial screen never opens on an arbitrary blank block.
 * @param ranges - dated ranges; undated entries are ignored.
 * @param today - today's UTC day number.
 * @param canvasWidth - visible time-pane width in pixels.
 * @param dayWidth - pixels per civil day.
 * @returns continuous day at the left edge.
 */
export function initialTimelineViewStart(
  ranges: readonly (TimelineRange | undefined)[],
  today: number,
  canvasWidth: number,
  dayWidth: number,
): number {
  return timelineViewStartForRangeCenter(ranges, canvasWidth, dayWidth)
    ?? timelineViewStartForDayCenter(today, canvasWidth, dayWidth)
}

/** Fitted zoom plus view start that centers the dated range with margins. */
export interface TimelineFitView {
  /** Clamped fitted zoom in pixels per civil day. */
  readonly zoom: number
  /** Continuous day at the left edge of the fitted viewport. */
  readonly startDay: number
}

/**
 * Fit and center the dated range inside the available time-pane width.
 * @param ranges - dated ranges; undated entries are ignored.
 * @param availableWidth - visible canvas width in pixels.
 * @returns fitted zoom and view start, or undefined when no range is dated.
 */
export function fitTimelineView(
  ranges: readonly (TimelineRange | undefined)[],
  availableWidth: number,
): TimelineFitView | undefined {
  const bounds = timelineDatedBounds(ranges)
  if (bounds === undefined) return undefined
  const spanDays = Math.max(1, bounds.endDay - bounds.startDay)
  const width = Math.max(80, availableWidth)
  const usable = Math.max(80, width - 40)
  const zoom = clampTimelineZoom(usable / spanDays)
  return {
    zoom,
    startDay: bounds.startDay - (width / zoom - spanDays) / 2,
  }
}

/**
 * Pan the view start by a pixel delta; positive deltas reveal later dates.
 * @param startDay - current continuous left-edge day.
 * @param deltaPx - horizontal content delta in pixels.
 * @param dayWidth - pixels per civil day.
 * @returns next continuous left-edge day.
 */
export function panTimelineViewStart(startDay: number, deltaPx: number, dayWidth: number): number {
  return startDay + deltaPx / clampTimelineZoom(dayWidth)
}

/**
 * Compute the next view start that keeps the anchor day under the same pixel
 * while zoom changes. Omitting `anchorX` anchors the viewport center.
 * @param startDay - current continuous left-edge day.
 * @param currentDayWidth - current pixels per civil day.
 * @param nextDayWidth - target pixels per civil day.
 * @param canvasWidth - visible time-pane width in pixels.
 * @param anchorX - optional anchor pixel measured from the pane's left edge.
 * @returns next continuous left-edge day.
 */
export function anchorTimelineZoom(
  startDay: number,
  currentDayWidth: number,
  nextDayWidth: number,
  canvasWidth: number,
  anchorX?: number,
): number {
  const current = clampTimelineZoom(currentDayWidth)
  const next = clampTimelineZoom(nextDayWidth)
  const x = anchorX ?? Math.max(0, canvasWidth) / 2
  const anchorDay = startDay + x / current
  return anchorDay - x / next
}

/**
 * Format the visible civil-day span as an ISO range label.
 * @param startDay - continuous left-edge day.
 * @param canvasWidth - visible time-pane width in pixels.
 * @param dayWidth - pixels per civil day.
 * @returns `YYYY-MM-DD – YYYY-MM-DD` spanning the visible days.
 */
export function timelineRangeLabel(startDay: number, canvasWidth: number, dayWidth: number): string {
  const visibleDays = Math.max(1, canvasWidth) / clampTimelineZoom(dayWidth)
  const first = Math.floor(startDay)
  const last = Math.max(first, Math.ceil(startDay + visibleDays - 1e-9) - 1)
  return `${isoDay(first)} – ${isoDay(last)}`
}

/** Pixel geometry of one rendered tick segment in the window scale. */
export interface TimelineWindowTick {
  /** Inclusive UTC day number where the tick starts. */
  readonly startDay: number
  /** Exclusive UTC day number where the tick ends. */
  readonly endDay: number
  /** Left edge in pixels relative to the canvas origin. */
  readonly left: number
  /** Width in pixels. */
  readonly width: number
  /** Localized tick label. */
  readonly label: string
}

/** Pixel geometry of the timeline header ticks for one canvas window. */
export interface TimelineWindowScale {
  /** Clamped pixels per civil day. */
  readonly dayWidth: number
  /** Visible time-pane width in pixels. */
  readonly width: number
  /** Rendered window bounds including the pixel buffer. */
  readonly window: TimelineBounds
  /** Coarser (major) tick band unit. */
  readonly majorUnit: TimelineLevel
  /** Finer (minor) tick band unit. */
  readonly minorUnit: TimelineLevel
  /** Major ticks intersecting the window. */
  readonly major: readonly TimelineWindowTick[]
  /** Minor ticks intersecting the window. */
  readonly minor: readonly TimelineWindowTick[]
}

const UNIT_ORDER: readonly TimelineLevel[] = ['day', 'week', 'month', 'quarter', 'half_year', 'year']

const UNIT_APPROX_DAYS: Readonly<Record<TimelineLevel, number>> = {
  day: 1,
  week: 7,
  month: 30.4375,
  quarter: 91.3125,
  half_year: 182.625,
  year: 365.25,
}

/** Smallest tick-cell width that keeps a full label readable without overlap. */
const UNIT_MIN_LABEL_PX: Readonly<Record<TimelineLevel, number>> = {
  day: 18,
  week: 32,
  month: 36,
  quarter: 28,
  half_year: 42,
  year: 36,
}

/** Smallest comfortable width for the coarser (major) tick band. */
const MIN_MAJOR_PX = 90

/** Horizontal padding inside a tick cell before its label text. */
export const TIMELINE_TICK_LABEL_PADDING = 4

/**
 * Estimate the rendered width of a tick label conservatively (CJK glyphs are
 * wider than digits, slash and spaces).
 * @param label - tick label text.
 * @returns estimated width in CSS pixels at the 10.5px header font.
 */
export function estimateTimelineLabelWidth(label: string): number {
  let width = 0
  for (let index = 0; index < label.length; index += 1) {
    width += label.charCodeAt(index) > 127 ? 10 : 6
  }
  return width
}

/**
 * Choose major/minor tick units for a rendered day width; denser zooms pick
 * finer units automatically.
 * @param dayWidth - pixels per civil day.
 * @returns unit pair for the two header bands.
 */
export function timelineTickUnits(dayWidth: number): { readonly minor: TimelineLevel; readonly major: TimelineLevel } {
  const width = clampTimelineZoom(dayWidth)
  let minor: TimelineLevel = 'year'
  let minorIndex = UNIT_ORDER.length - 1
  for (const [index, unit] of UNIT_ORDER.entries()) {
    if (UNIT_APPROX_DAYS[unit] * width >= UNIT_MIN_LABEL_PX[unit]) {
      minor = unit
      minorIndex = index
      break
    }
  }
  let major: TimelineLevel = minor
  for (const unit of UNIT_ORDER.slice(minorIndex + 1)) {
    if (UNIT_APPROX_DAYS[unit] * width >= MIN_MAJOR_PX) {
      major = unit
      break
    }
  }
  return { minor, major }
}

/**
 * Resolve the density level label for a continuous zoom.
 * @param zoom - pixels per civil day.
 * @returns level matching the minor tick unit.
 */
export function timelineZoomLevel(zoom: number): TimelineLevel {
  return timelineTickUnits(zoom).minor
}

const EN_MONTHS: readonly string[] = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

function windowPartsOf(day: number): { readonly year: number; readonly month: number; readonly dayOfMonth: number } {
  const date = new Date(day * MS_PER_DAY)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, dayOfMonth: date.getUTCDate() }
}

function windowDayFromParts(year: number, month: number, dayOfMonth: number): number {
  return Date.UTC(year, month - 1, dayOfMonth) / MS_PER_DAY
}

function windowUnitStart(day: number, unit: TimelineLevel): number {
  const parts = windowPartsOf(day)
  if (unit === 'day') return day
  if (unit === 'week') {
    const offset = ((day + 3) % 7 + 7) % 7
    return day - offset
  }
  if (unit === 'month') return windowDayFromParts(parts.year, parts.month, 1)
  if (unit === 'quarter') return windowDayFromParts(parts.year, Math.floor((parts.month - 1) / 3) * 3 + 1, 1)
  if (unit === 'half_year') return windowDayFromParts(parts.year, parts.month <= 6 ? 1 : 7, 1)
  return windowDayFromParts(parts.year, 1, 1)
}

function nextWindowUnitStart(start: number, unit: TimelineLevel): number {
  const parts = windowPartsOf(start)
  if (unit === 'day') return start + 1
  if (unit === 'week') return start + 7
  if (unit === 'month') return Date.UTC(parts.year, parts.month, 1) / MS_PER_DAY
  if (unit === 'quarter') return Date.UTC(parts.year, Math.floor((parts.month - 1) / 3) * 3 + 3, 1) / MS_PER_DAY
  if (unit === 'half_year') {
    return parts.month <= 6
      ? Date.UTC(parts.year, 6, 1) / MS_PER_DAY
      : Date.UTC(parts.year + 1, 0, 1) / MS_PER_DAY
  }
  return Date.UTC(parts.year + 1, 0, 1) / MS_PER_DAY
}

function windowTickLabel(unit: TimelineLevel, anchorDay: number, locale: 'zh' | 'en', withYear: boolean): string {
  const parts = windowPartsOf(anchorDay)
  if (unit === 'day') return String(parts.dayOfMonth)
  if (unit === 'week') return `${String(parts.month)}/${String(parts.dayOfMonth)}`
  if (unit === 'month') {
    if (locale === 'zh') return withYear ? `${String(parts.year)}年${String(parts.month)}月` : `${String(parts.month)}月`
    const monthName = EN_MONTHS[parts.month - 1] as string
    return withYear ? `${monthName} ${String(parts.year)}` : monthName
  }
  if (unit === 'quarter') {
    const quarter = Math.floor((parts.month - 1) / 3) + 1
    if (!withYear) return `Q${String(quarter)}`
    return locale === 'zh' ? `${String(parts.year)}年Q${String(quarter)}` : `Q${String(quarter)} ${String(parts.year)}`
  }
  if (unit === 'half_year') {
    const half = parts.month <= 6 ? 1 : 2
    if (locale === 'zh') {
      if (withYear) return `${String(parts.year)}年${half === 1 ? '上半年' : '下半年'}`
      return half === 1 ? '上半年' : '下半年'
    }
    return withYear ? `H${String(half)} ${String(parts.year)}` : `H${String(half)}`
  }
  return locale === 'zh' ? `${String(parts.year)}年` : String(parts.year)
}

function windowTicksBetween(
  window: TimelineBounds,
  unit: TimelineLevel,
  originDay: number,
  dayWidth: number,
  locale: 'zh' | 'en',
  withYear: boolean,
): TimelineWindowTick[] {
  const ticks: TimelineWindowTick[] = []
  let anchor = windowUnitStart(Math.floor(window.startDay), unit)
  while (anchor < window.endDay) {
    const next = nextWindowUnitStart(anchor, unit)
    if (next > window.startDay) {
      ticks.push({
        startDay: anchor,
        endDay: next,
        left: (anchor - originDay) * dayWidth,
        width: (next - anchor) * dayWidth,
        label: windowTickLabel(unit, anchor, locale, withYear),
      })
    }
    anchor = next
    if (ticks.length > 2000) break
  }
  return ticks
}

/**
 * Whether a tick label fits fully inside the visible canvas without clipping
 * or overlapping the next tick cell.
 * @param tick - tick placement.
 * @param unit - tick band unit.
 * @param withYear - whether the tick includes a year prefix.
 * @param locale - label language.
 * @param canvasWidth - visible time-pane width in pixels.
 * @returns true when the renderer should show the label.
 */
export function timelineTickLabelFits(
  tick: TimelineWindowTick,
  unit: TimelineLevel,
  withYear: boolean,
  locale: 'zh' | 'en',
  canvasWidth: number,
): boolean {
  const width = estimateTimelineLabelWidth(windowTickLabel(unit, tick.startDay, locale, withYear)) + TIMELINE_TICK_LABEL_PADDING
  if (width > tick.width + 0.5) return false
  if (tick.left < 0) return false
  return tick.left + width <= canvasWidth + 0.5
}

/**
 * Build only the tick bands intersecting the visible viewport plus buffer; no
 * ticks are generated for dates outside the window.
 * @param canvas - active canvas projection.
 * @param locale - label language, `'zh'` or `'en'`.
 * @param bufferPx - pixels rendered beyond each viewport edge.
 * @returns density-selected major/minor ticks relative to the canvas origin.
 */
export function buildTimelineWindowScale(
  canvas: TimelineCanvas,
  locale: 'zh' | 'en' = 'zh',
  bufferPx: number = TIMELINE_VIEW_BUFFER_PX,
): TimelineWindowScale {
  const dayWidth = clampTimelineZoom(canvas.dayWidth)
  const width = Math.max(0, canvas.width)
  const bounded = timelineWindowBounds({ ...canvas, dayWidth, width }, bufferPx)
  const units = timelineTickUnits(dayWidth)
  return {
    dayWidth,
    width,
    window: bounded,
    majorUnit: units.major,
    minorUnit: units.minor,
    major: windowTicksBetween(bounded, units.major, canvas.startDay, dayWidth, locale, true),
    minor: windowTicksBetween(bounded, units.minor, canvas.startDay, dayWidth, locale, false),
  }
}
