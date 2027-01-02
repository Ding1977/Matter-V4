/**
 * Progress (Gantt) view aligned to v3 TimelineView: a fixed row-head column
 * beside an infinitely pannable, viewport-virtualized time canvas with a
 * collapsible unscheduled drawer, continuous zoom controls, child indentation
 * and collapse, milestone diamonds, group collapse, today pill/edge, and a
 * v4 dependency-edge overlay with cycle, dangling-reference, and reversed-date
 * warnings.
 *
 * @module @matter/ui-matter/client/apply/views/ProgressView
 */
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  IconChevronDownOutlineRegular,
  IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  ItemStatus,
  MatterViewState,
} from '../../contract/index.ts'
import {
  DEFAULT_TIMELINE_ZOOM,
  TIMELINE_BAR_MIN_WIDTH,
  TIMELINE_VIEW_BUFFER_PX,
  TIMELINE_ZOOM_LEVELS,
  TIMELINE_ZOOM_MAX,
  TIMELINE_ZOOM_MIN,
  TIMELINE_ZOOM_PRESETS,
  TIMELINE_ZOOM_STEP,
  anchorTimelineZoom,
  buildTimelineWindowScale,
  clampTimelineZoom,
  estimateTimelineLabelWidth,
  fitTimelineView,
  formatItemNumber,
  isoDay,
  panTimelineViewStart,
  stepTimelineZoom,
  timelineBar,
  timelineMarker,
  timelineRangeLabel,
  timelineTickLabelFits,
  timelineViewStartForDayCenter,
  timelineZoomLevel,
  todayCivilDay,
  toProgressViewModel,
  type DependencyEdge,
  type ProgressGroup,
  type ProgressRow,
  type TimelineBarGeometry,
  type TimelineCanvas,
  type TimelineLevel,
  type TimelineWindowTick,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { PriorityGlyph } from './PriorityGlyph.tsx'
import { SelectMenu } from './SelectMenu.tsx'
import { StateBox } from './StateBox.tsx'
import { StatusGlyph } from './StatusGlyph.tsx'
import { isItemStatus, priorityLabel, statusLabel } from './view-helpers.tsx'
import { useElementSize } from './viewport-hooks.tsx'
import css from './progress-view.module.css'

/** Row height in CSS pixels mirrored by the edge overlay geometry. */
const ROW_HEIGHT = 40

/** Group header height in CSS pixels mirrored by the edge overlay geometry. */
const GROUP_HEADER_HEIGHT = 30

/** Timeline scale header height in CSS pixels. */
const SCALE_HEIGHT = 44

/** Fallback scroll viewport width before layout measurement is available. */
const FALLBACK_WIDTH = 800

/** Fallback scroll viewport height before layout measurement is available. */
const FALLBACK_HEIGHT = 480

/** Minimum readable time pane width in CSS pixels. */
const MIN_CANVAS_WIDTH = 120

/** Pointer travel before a press becomes a pan. */
const PAN_THRESHOLD_PX = 3

/** Head title column minimum width. */
const TITLE_MIN_WIDTH = 180

/** Head horizontal padding budget. */
const HEAD_PADDING = 12

/** Gap between structured row-head columns. */
const COLUMN_GAP = 6

type ColumnKey = 'id' | 'priority' | 'status' | 'start' | 'due'

const COLUMN_WIDTHS: Readonly<Record<ColumnKey, number>> = {
  id: 62,
  priority: 46,
  status: 46,
  start: 68,
  due: 68,
}

/** Persisted session canvas override for the progress view; omitted means fit. */
export interface ProgressCanvasState {
  /** Continuous UTC day at the left edge of the time pane. */
  readonly startDay: number
  /** Pixels per civil day. */
  readonly dayWidth: number
}

/** Props of the progress view. */
export interface ProgressViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Capability descriptors for grouping labels. */
  readonly descriptors: readonly CapabilityDescriptor[]
  /** Active view state for grouping and density. */
  readonly viewState: MatterViewState
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected row id. */
  readonly selectedId?: string
  /** Surface state; defaults to ready. */
  readonly status?: 'loading' | 'ready' | 'error'
  /** Retry callback for the error state. */
  readonly onRetry?: () => void
  /** Controlled panned / zoomed canvas override; omitted means fit to range. */
  readonly canvas?: ProgressCanvasState | undefined
  /** Called when pan, zoom, fit, or today changes the canvas; omit for local state. */
  readonly onCanvasChange?: (canvas: ProgressCanvasState | undefined) => void
  /** UTC day number used for the today line; defaults to the local civil date. */
  readonly today?: number
  /** Matter translator. */
  readonly t: Translate
}

interface ProgressEntry {
  readonly row: ProgressRow
  readonly children: readonly ProgressEntry[]
}

interface ProgressEntryGroup {
  readonly group: ProgressGroup
  readonly title: string
  readonly count: number
  readonly entries: readonly ProgressEntry[]
}

interface ProgressLayout {
  readonly rowTops: ReadonlyMap<string, number>
  readonly totalHeight: number
}

interface RenderedEdge {
  readonly edge: DependencyEdge
  readonly path: string
  readonly arrow: string
}

function cx(...names: readonly (string | false | undefined)[]): string {
  return names.filter((name): name is string => typeof name === 'string' && name !== '').join(' ')
}

function buildEntries(rows: readonly ProgressRow[]): readonly ProgressEntry[] {
  const ids = new Set(rows.map(row => row.id))
  const childrenByParent = new Map<string, ProgressRow[]>()
  const roots: ProgressRow[] = []
  for (const row of rows) {
    if (row.parentId !== null && row.parentId !== row.id && ids.has(row.parentId)) {
      const siblings = childrenByParent.get(row.parentId)
      if (siblings === undefined) childrenByParent.set(row.parentId, [row])
      else siblings.push(row)
    } else {
      roots.push(row)
    }
  }
  const visited = new Set<string>()
  const build = (row: ProgressRow): ProgressEntry => {
    visited.add(row.id)
    const childRows = (childrenByParent.get(row.id) ?? []).filter(child => !visited.has(child.id))
    return { row, children: childRows.map(child => build(child)) }
  }
  const entries: ProgressEntry[] = []
  for (const root of roots) {
    if (!visited.has(root.id)) entries.push(build(root))
  }
  for (const row of rows) {
    if (!visited.has(row.id)) entries.push(build(row))
  }
  return entries
}

function groupTitleOf(t: Translate, group: ProgressGroup): string {
  if (isItemStatus(group.key)) return statusLabel(t, group.key)
  if (group.label === '') return ''
  return group.label
}

function toneOf(status: ItemStatus): string {
  if (status === 'in_progress' || status === 'in_review') return 'active'
  if (status === 'done') return 'completed'
  if (status === 'canceled' || status === 'duplicate') return 'canceled'
  return 'planned'
}

function milestoneStateOf(status: ItemStatus, day: number, today: number): 'done' | 'overdue' | 'open' {
  if (status === 'done') return 'done'
  if (day < today) return 'overdue'
  return 'open'
}

function columnsFor(viewportWidth: number): readonly ColumnKey[] {
  if (viewportWidth <= 480) return ['id']
  if (viewportWidth <= 640) return ['id', 'priority']
  return ['id', 'priority', 'start', 'due']
}

function zoomLevelLabel(t: Translate, level: TimelineLevel): string {
  if (level === 'day') return t('progress.zoom_day')
  if (level === 'week') return t('progress.zoom_week')
  if (level === 'month') return t('progress.zoom_month')
  if (level === 'quarter') return t('progress.zoom_quarter')
  if (level === 'half_year') return t('progress.zoom_half_year')
  return t('progress.zoom_year')
}

function isTimelineLevel(value: string): value is TimelineLevel {
  return (TIMELINE_ZOOM_LEVELS as readonly string[]).includes(value)
}

function entryTooltip(row: ProgressRow, t: Translate): string {
  const lines = [row.title]
  lines.push(`${t('field.status')}: ${statusLabel(t, row.status)}`)
  lines.push(`${t('field.priority')}: ${priorityLabel(t, row.priority)}`)
  if (row.startDay !== undefined && row.endDay !== undefined) {
    lines.push(`${t('progress.col_start')}: ${isoDay(row.startDay)}`)
    lines.push(`${t('progress.col_due')}: ${isoDay(row.endDay)}`)
  }
  return lines.join('\n')
}

/**
 * Render the progress view for the current Items.
 * @param props - items, descriptors, view state, callbacks, and translator.
 * @returns the progress view element.
 */
export function ProgressView({
  items,
  descriptors,
  viewState,
  onOpenItem,
  selectedId,
  status = 'ready',
  onRetry,
  canvas,
  onCanvasChange,
  today,
  t,
}: ProgressViewProps): ReactNode {
  const [localCanvas, setLocalCanvas] = useState<ProgressCanvasState | undefined>(undefined)
  const [panning, setPanning] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [collapsedEntries, setCollapsedEntries] = useState<ReadonlySet<string>>(() => new Set())
  const [unscheduledOpen, setUnscheduledOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const frameSize = useElementSize(scrollRef, FALLBACK_WIDTH, FALLBACK_HEIGHT)
  const viewportWidth = frameSize.width
  const enabledColumns = columnsFor(viewportWidth)
  const columnsWidth = enabledColumns.reduce((sum, key) => sum + COLUMN_WIDTHS[key], 0)
  const columnGaps = enabledColumns.length * COLUMN_GAP
  const computedHeadWidth = HEAD_PADDING + TITLE_MIN_WIDTH + columnsWidth + columnGaps
  const headWidth = Math.min(computedHeadWidth, Math.round(viewportWidth * 0.62))
  const paneWidth = Math.max(MIN_CANVAS_WIDTH, viewportWidth - headWidth)
  const gridTemplateColumns = enabledColumns.length === 0
    ? 'minmax(0, 1fr)'
    : `minmax(56px, 1fr) ${enabledColumns.map(key => `${String(COLUMN_WIDTHS[key])}px`).join(' ')}`

  const model = useMemo(
    () => toProgressViewModel(items, descriptors, {
      groupBy: viewState.groupBy,
      compact: viewState.compact,
      width: paneWidth,
      today: today ?? todayCivilDay(),
    }),
    [items, descriptors, viewState.groupBy, viewState.compact, paneWidth, today],
  )
  const effectiveToday = model.today
  const tickLocale = t('progress.locale_code') === 'zh' ? 'zh' : 'en'
  const canvasState = onCanvasChange === undefined ? localCanvas : canvas
  const fitted = useMemo(() => {
    const ranges = model.rows.flatMap(row => (
      row.startDay === undefined || row.endDay === undefined
        ? []
        : [{ startDay: row.startDay, endDay: row.endDay }]
    ))
    const fit = fitTimelineView(ranges, paneWidth)
    if (fit !== undefined) return fit
    return {
      zoom: DEFAULT_TIMELINE_ZOOM,
      startDay: timelineViewStartForDayCenter(effectiveToday, paneWidth, DEFAULT_TIMELINE_ZOOM),
    }
  }, [model.rows, paneWidth, effectiveToday])
  const activeCanvas: TimelineCanvas = canvasState === undefined
    ? { startDay: fitted.startDay, dayWidth: clampedOrDefault(fitted.zoom), width: paneWidth }
    : {
      startDay: canvasState.startDay,
      dayWidth: clampedOrDefault(canvasState.dayWidth),
      width: paneWidth,
    }
  const zoomValue = activeCanvas.dayWidth
  const windowScale = useMemo(
    () => buildTimelineWindowScale(activeCanvas, tickLocale, TIMELINE_VIEW_BUFFER_PX),
    [activeCanvas.startDay, activeCanvas.dayWidth, activeCanvas.width, tickLocale],
  )
  const visibleMajorTicks = windowScale.major.filter(tick => tick.left > 0.5 && tick.left < activeCanvas.width - 0.5)
  const todayLeft = timelineMarker(effectiveToday, activeCanvas).left
  const todayVisible = todayLeft >= -0.5 && todayLeft <= activeCanvas.width + 0.5
  const todayOffLeft = todayLeft < -0.5
  const todayOffRight = todayLeft > activeCanvas.width + 0.5
  const todayPillLeft = Math.max(
    Math.min(38, activeCanvas.width / 2),
    Math.min(activeCanvas.width - Math.min(38, activeCanvas.width / 2), todayLeft),
  )

  const bars = useMemo(() => {
    const map = new Map<string, TimelineBarGeometry>()
    for (const row of model.rows) {
      if (row.startDay === undefined || row.endDay === undefined) continue
      map.set(row.id, timelineBar({ startDay: row.startDay, endDay: row.endDay }, activeCanvas, TIMELINE_BAR_MIN_WIDTH))
    }
    return map
  }, [model.rows, activeCanvas.startDay, activeCanvas.dayWidth, activeCanvas.width])

  const entryGroups = useMemo<readonly ProgressEntryGroup[]>(() => model.groups.map(group => {
    const datedRows = group.rows.filter(row => !row.undated)
    return {
      group,
      title: groupTitleOf(t, group),
      count: datedRows.length,
      entries: buildEntries(datedRows),
    }
  }), [model.groups, t])
  const rowById = useMemo(() => {
    const map = new Map<string, ProgressRow>()
    for (const row of model.rows) map.set(row.id, row)
    return map
  }, [model.rows])

  const layout = useMemo<ProgressLayout>(() => {
    const rowTops = new Map<string, number>()
    let y = 0
    const visit = (entry: ProgressEntry): void => {
      rowTops.set(entry.row.id, y)
      y += ROW_HEIGHT
      if (!collapsedEntries.has(entry.row.id)) {
        for (const child of entry.children) visit(child)
      }
    }
    for (const entryGroup of entryGroups) {
      if (entryGroup.title !== '') y += GROUP_HEADER_HEIGHT
      if (collapsedGroups.has(entryGroup.group.key)) continue
      for (const entry of entryGroup.entries) visit(entry)
    }
    return { rowTops, totalHeight: y }
  }, [entryGroups, collapsedEntries, collapsedGroups])

  const edges = useMemo<RenderedEdge[]>(() => {
    const list: RenderedEdge[] = []
    for (const edge of model.edges) {
      const fromTop = layout.rowTops.get(edge.from)
      const toTop = layout.rowTops.get(edge.to)
      const fromBar = bars.get(edge.from)
      const toBar = bars.get(edge.to)
      if (fromTop === undefined || toTop === undefined || fromBar === undefined || toBar === undefined) continue
      const startX = fromBar.left + fromBar.width
      const startY = fromTop + ROW_HEIGHT / 2
      const endX = toBar.left
      const endY = toTop + ROW_HEIGHT / 2
      const midX = startX + 12
      const path = `M ${startX.toFixed(1)} ${startY.toFixed(1)} H ${midX.toFixed(1)} V ${endY.toFixed(1)} H ${endX.toFixed(1)}`
      const direction = endX >= midX ? 1 : -1
      const arrow = `${endX.toFixed(1)},${endY.toFixed(1)} ${(endX - direction * 6).toFixed(1)},${(endY - 3.5).toFixed(1)} ${(endX - direction * 6).toFixed(1)},${(endY + 3.5).toFixed(1)}`
      list.push({ edge, path, arrow })
    }
    return list
  }, [model.edges, layout.rowTops, bars])

  const handlerRef = useRef({
    canvas: activeCanvas,
    commit: (_next: TimelineCanvas): void => undefined,
  })
  const commitCanvas = (next: TimelineCanvas): void => {
    const value: ProgressCanvasState = { startDay: next.startDay, dayWidth: next.dayWidth }
    if (onCanvasChange !== undefined) onCanvasChange(value)
    else setLocalCanvas(value)
  }
  handlerRef.current = { canvas: activeCanvas, commit: commitCanvas }

  const handleFit = (): void => {
    if (onCanvasChange !== undefined) onCanvasChange(undefined)
    else setLocalCanvas(undefined)
  }
  const handleToday = (): void => {
    const current = handlerRef.current.canvas
    const startDay = timelineViewStartForDayCenter(effectiveToday, current.width, current.dayWidth)
    handlerRef.current.commit({ ...current, startDay })
  }
  const handleZoom = (factor: number): void => {
    const current = handlerRef.current.canvas
    const nextDayWidth = clampTimelineZoom(current.dayWidth * factor)
    const startDay = anchorTimelineZoom(current.startDay, current.dayWidth, nextDayWidth, current.width)
    handlerRef.current.commit({ ...current, startDay, dayWidth: nextDayWidth })
  }
  const handleZoomPreset = (level: TimelineLevel): void => {
    const current = handlerRef.current.canvas
    const nextDayWidth = clampTimelineZoom(TIMELINE_ZOOM_PRESETS[level])
    const startDay = anchorTimelineZoom(current.startDay, current.dayWidth, nextDayWidth, current.width)
    handlerRef.current.commit({ ...current, startDay, dayWidth: nextDayWidth })
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const target = event.target as HTMLElement | null
      if (target?.closest('button, input, select, textarea') !== null) return
      const current = handlerRef.current.canvas
      const stepPx = Math.max(24, current.width / (event.shiftKey ? 2 : 8))
      const delta = event.key === 'ArrowRight' ? stepPx : -stepPx
      event.preventDefault()
      handlerRef.current.commit({
        ...current,
        startDay: panTimelineViewStart(current.startDay, delta, current.dayWidth),
      })
      return
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      handleZoom(TIMELINE_ZOOM_STEP)
      return
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      handleZoom(1 / TIMELINE_ZOOM_STEP)
      return
    }
    if (event.key === 't' || event.key === 'T') {
      event.preventDefault()
      handleToday()
    }
  }

  useEffect(() => {
    const element = scrollRef.current
    if (element === null) return
    const handleWheel = (event: WheelEvent): void => {
      const current = handlerRef.current.canvas
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const rect = element.getBoundingClientRect()
        const rawX = event.clientX - rect.left - headWidth
        const x = Math.max(0, Math.min(current.width, rawX))
        const pointerDay = current.startDay + x / current.dayWidth
        const nextDayWidth = clampTimelineZoom(current.dayWidth * Math.exp(-event.deltaY * 0.0025))
        if (Math.abs(nextDayWidth - current.dayWidth) < 1e-9) return
        const nextStart = pointerDay - x / nextDayWidth
        handlerRef.current.commit({ ...current, startDay: nextStart, dayWidth: nextDayWidth })
        return
      }
      if (!event.shiftKey && Math.abs(event.deltaX) < Math.abs(event.deltaY)) return
      const rawDelta = event.shiftKey
        ? (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY)
        : event.deltaX
      if (Math.abs(rawDelta) < 0.01) return
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? current.width : 1
      handlerRef.current.commit({
        ...current,
        startDay: panTimelineViewStart(current.startDay, rawDelta * unit, current.dayWidth),
      })
    }
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => { element.removeEventListener('wheel', handleWheel) }
  }, [headWidth])

  const beginPan = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const target = event.target as Element | null
    if (target?.closest('button, a, input, select, textarea, [data-progress-bar], [data-milestone]') !== null) return
    event.preventDefault()
    const startX = event.clientX
    const startCanvas = handlerRef.current.canvas
    const pointerId = event.pointerId
    scrollRef.current?.focus({ preventScroll: true })
    setPanning(true)
    let moved = false
    const onMove = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return
      const dx = moveEvent.clientX - startX
      if (!moved) {
        if (Math.abs(dx) < PAN_THRESHOLD_PX) return
        moved = true
      }
      handlerRef.current.commit({
        ...startCanvas,
        startDay: panTimelineViewStart(startCanvas.startDay, -dx, startCanvas.dayWidth),
      })
    }
    const cleanup = (): void => {
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      setPanning(false)
    }
    const onUp = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId !== pointerId) return
      cleanup()
    }
    const onCancel = (cancelEvent: PointerEvent): void => {
      if (cancelEvent.pointerId !== pointerId) return
      cleanup()
    }
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
  }

  const toggleGroup = (id: string): void => {
    setCollapsedGroups(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleEntry = (id: string): void => {
    setCollapsedEntries(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const titledGroups = entryGroups.filter(entryGroup => entryGroup.title !== '')
  const anyCollapsedGroup = titledGroups.some(entryGroup => collapsedGroups.has(entryGroup.group.key))
  const toggleAllGroups = (): void => {
    setCollapsedGroups(anyCollapsedGroup ? new Set() : new Set(titledGroups.map(entryGroup => entryGroup.group.key)))
  }
  const centerRange = (row: ProgressRow): void => {
    if (row.startDay === undefined || row.endDay === undefined) return
    const current = handlerRef.current.canvas
    const center = (row.startDay + row.endDay + 1) / 2
    handlerRef.current.commit({
      ...current,
      startDay: center - current.width / (2 * current.dayWidth),
    })
  }

  if (status === 'loading') {
    return (
      <div
        className={css.root}
        data-matter-view="progress"
        data-matter-state="loading"
        role="status"
        aria-live="polite"
      >
        <span className={css.srOnly}>{t('progress.loading')}</span>
        <div className={css.skeleton} aria-hidden="true">
          <div className={css.skeletonScale} />
          {['a', 'b', 'c'].map(key => (
            <div key={key} className={css.skeletonRow}>
              <span className={css.skeletonHead} />
              <span className={css.skeletonTrack} />
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className={css.root} data-matter-view="progress">
        <StateBox
          kind="error"
          page
          t={t}
          actionLabel={t('state.retry')}
          {...(onRetry === undefined ? {} : { onAction: onRetry })}
        />
      </div>
    )
  }
  if (items.length === 0) {
    return (
      <div className={css.root} data-matter-view="progress">
        <StateBox kind="empty" page t={t} />
      </div>
    )
  }

  const renderUnscheduledRow = (row: ProgressRow, attrs: Readonly<Record<string, string>> = {}): ReactNode => (
    <button
      key={row.id}
      type="button"
      className={css.unscheduledItem}
      data-progress-unscheduled={row.id}
      data-timeline-unscheduled={row.id}
      {...attrs}
      title={row.title}
      onClick={() => { onOpenItem(row.id) }}
    >
      <span className={css.unscheduledIcon}><PriorityGlyph priority={row.priority} /></span>
      <span className={css.unscheduledName}>{row.title}</span>
      <span className={css.unscheduledKey}>{formatItemNumber(row.id)}</span>
    </button>
  )

  if (model.range === undefined) {
    return (
      <div className={css.root} data-matter-view="progress">
        <StateBox
          kind="empty"
          page
          t={t}
          title={t('progress.empty_title')}
          description={t('progress.empty_description')}
        />
        {model.unscheduled.length === 0
          ? null
          : (
            <div className={css.unscheduled} data-progress-unscheduled-rail="">
              <div className={css.unscheduledTitle}>
                {t('progress.unscheduled_title', { count: model.unscheduled.length })}
              </div>
              <div className={css.unscheduledList}>
                {model.unscheduled.map(row => renderUnscheduledRow(row))}
              </div>
            </div>
          )}
      </div>
    )
  }

  const renderTickBand = (ticks: readonly TimelineWindowTick[], band: 'major' | 'minor'): ReactNode => (
    ticks.map(tick => {
      if (tick.left > activeCanvas.width + TIMELINE_VIEW_BUFFER_PX
        || tick.left + tick.width < -TIMELINE_VIEW_BUFFER_PX) return null
      const withYear = band === 'major'
      const showLabel = timelineTickLabelFits(
        tick,
        withYear ? windowScale.majorUnit : windowScale.minorUnit,
        withYear,
        tickLocale,
        activeCanvas.width,
      )
      return (
        <span
          key={`${band}-${String(tick.startDay)}`}
          className={band === 'major' ? css.majorTick : css.minorTick}
          style={{ left: tick.left, width: Math.max(0, tick.width) }}
          data-timeline-tick={band}
          aria-hidden="true"
          title={tick.label}
        >
          {showLabel ? tick.label : null}
        </span>
      )
    })
  )

  const renderColumnCell = (row: ProgressRow, key: ColumnKey): ReactNode => {
    if (key === 'id') {
      const code = formatItemNumber(row.id)
      return <span key={key} className={cx(css.colCell, css.colId)} title={code} data-progress-code={row.id}>{code}</span>
    }
    if (key === 'priority') {
      return (
        <span key={key} className={cx(css.colCell, css.colPriority)} data-priority={row.priority} title={priorityLabel(t, row.priority)}>
          <PriorityGlyph priority={row.priority} />
        </span>
      )
    }
    if (key === 'status') {
      return (
        <span key={key} className={cx(css.colCell, css.colStatus)} data-status={row.status} title={statusLabel(t, row.status)}>
          <StatusGlyph status={row.status} />
          <span className={css.colText}>{statusLabel(t, row.status)}</span>
        </span>
      )
    }
    if (key === 'start') {
      const label = row.startDay === undefined ? '' : isoDay(row.startDay)
      return <span key={key} className={cx(css.colCell, css.colDate)} title={`${t('progress.col_start')}: ${label}`}>{label}</span>
    }
    const due = row.endDay === undefined ? '' : isoDay(row.endDay)
    return <span key={key} className={cx(css.colCell, css.colDate)} title={`${t('progress.col_due')}: ${due}`}>{due}</span>
  }

  const renderEntry = (entry: ProgressEntry, depth: number): ReactNode => {
    const row = entry.row
    const children = entry.children
    const rowCollapsed = collapsedEntries.has(row.id)
    const bar = bars.get(row.id)
    const barInView = bar !== undefined && bar.left <= activeCanvas.width && bar.left + bar.width >= 0
    const showOffscreenLeft = bar !== undefined && !barInView && bar.left + bar.width < 0
    const showOffscreenRight = bar !== undefined && !barInView && bar.left > activeCanvas.width
    const rowSelected = selectedId === row.id
    const tooltip = entryTooltip(row, t)
    const indentStyle: CSSProperties | undefined = depth > 0 ? { paddingLeft: `${String(6 + depth * 14)}px` } : undefined
    const showBarLabel = bar !== undefined && bar.width >= estimateTimelineLabelWidth(row.title) + 14
    const titleInner = (
      <>
        <span className={css.entryIcon} data-status={row.status} title={statusLabel(t, row.status)}>
          <StatusGlyph status={row.status} />
        </span>
        <span className={css.entryTitle} title={row.title}>{row.title}</span>
        {row.cycle
          ? (
            <span
              className={css.badge}
              data-progress-cycle-badge={row.id}
              title={t('dependency.cycle_badge')}
              aria-label={t('dependency.cycle_badge')}
            >
              <IconWarningOutlineRegular size={12} aria-hidden="true" />
            </span>
          )
          : null}
        {row.invalidRange
          ? (
            <span
              className={css.badge}
              data-progress-invalid-badge={row.id}
              title={t('progress.invalid_range_badge')}
              aria-label={t('progress.invalid_range_badge')}
            >
              <IconWarningOutlineRegular size={12} aria-hidden="true" />
            </span>
          )
          : null}
      </>
    )
    const headButton = children.length > 0
      ? (
        <div className={cx(css.headCell, css.sticky, css.rowHead, css.rowHeadGroup)}>
          <div className={css.headGrid} style={{ gridTemplateColumns }}>
            <div className={cx(css.titleCell, css.titleCellGroup)} style={indentStyle}>
              <button
                type="button"
                className={css.disclosure}
                data-timeline-entry-toggle={row.id}
                aria-expanded={!rowCollapsed}
                aria-label={row.title}
                onClick={() => { toggleEntry(row.id) }}
              >
                <span aria-hidden="true">{rowCollapsed ? '▸' : '▾'}</span>
              </button>
              <button
                type="button"
                className={cx(css.entryOpen, css.entryOpenStructured)}
                data-progress-head=""
                data-timeline-head=""
                onClick={() => { onOpenItem(row.id) }}
                title={tooltip}
              >
                {titleInner}
              </button>
            </div>
            {enabledColumns.map(key => <Fragment key={key}>{renderColumnCell(row, key)}</Fragment>)}
          </div>
        </div>
      )
      : (
        <button
          type="button"
          className={cx(css.headCell, css.sticky, css.rowHead, css.rowHeadButton)}
          data-progress-head=""
          data-timeline-head=""
          onClick={() => { onOpenItem(row.id) }}
          title={tooltip}
        >
          <span className={css.headGrid} style={{ gridTemplateColumns }}>
            <span className={cx(css.titleCell, css.titleCellButton)} style={indentStyle}>
              {titleInner}
            </span>
            {enabledColumns.map(key => <Fragment key={key}>{renderColumnCell(row, key)}</Fragment>)}
          </span>
        </button>
      )
    return (
      <Fragment key={row.id}>
        <div
          className={css.row}
          data-timeline-row={row.id}
          data-progress-row={row.id}
          data-depth={depth}
          data-selected={rowSelected ? 'true' : 'false'}
          data-cycle={row.cycle ? 'true' : 'false'}
        >
          {headButton}
          <div className={css.track} data-timeline-track={row.id} data-progress-track={row.id}>
            {visibleMajorTicks.map(tick => (
              <span key={`g-${String(tick.startDay)}`} className={css.gridLine} data-timeline-grid="" style={{ left: tick.left }} aria-hidden="true" />
            ))}
            {barInView && bar !== undefined
              ? (
                <button
                  type="button"
                  className={css.bar}
                  data-progress-bar={row.id}
                  data-timeline-bar={row.id}
                  data-status={row.status}
                  data-tone={toneOf(row.status)}
                  data-same-day={bar.sameDay ? 'true' : 'false'}
                  style={{ left: bar.left, width: bar.width }}
                  aria-label={t('progress.bar_label', {
                    title: row.title,
                    start: row.startDay === undefined ? '' : isoDay(row.startDay),
                    end: row.endDay === undefined ? '' : isoDay(row.endDay),
                  })}
                  title={tooltip}
                  onClick={() => { onOpenItem(row.id) }}
                >
                  {showBarLabel ? <span className={css.barLabel}>{row.title}</span> : null}
                </button>
              )
              : null}
            {showOffscreenLeft || showOffscreenRight
              ? (
                <button
                  type="button"
                  className={css.offscreenArrow}
                  data-timeline-offscreen={showOffscreenLeft ? 'left' : 'right'}
                  aria-label={`${row.title} · ${showOffscreenLeft ? '←' : '→'}`}
                  title={row.title}
                  onClick={() => { centerRange(row) }}
                >
                  {showOffscreenLeft ? '‹' : '›'}
                </button>
              )
              : null}
            {row.milestones.map(milestone => {
              const marker = timelineMarker(milestone.day, activeCanvas)
              if (marker.left < -TIMELINE_VIEW_BUFFER_PX || marker.left > activeCanvas.width + TIMELINE_VIEW_BUFFER_PX) return null
              const state = milestoneStateOf(row.status, milestone.day, effectiveToday)
              const milestoneTitle = milestone.title ?? row.title
              return (
                <button
                  key={`${row.id}-${String(milestone.day)}`}
                  type="button"
                  className={css.milestoneDiamond}
                  data-milestone={row.id}
                  data-timeline-milestone={row.id}
                  data-milestone-state={state}
                  style={{ left: marker.left }}
                  aria-label={t('progress.milestone_label', { title: milestoneTitle })}
                  title={`${milestoneTitle} · ${isoDay(milestone.day)}`}
                  onClick={() => { onOpenItem(row.id) }}
                />
              )
            })}
          </div>
        </div>
        {children.length > 0 && !rowCollapsed ? children.map(child => renderEntry(child, depth + 1)) : null}
      </Fragment>
    )
  }

  const todayIso = isoDay(effectiveToday)
  const todayParts = todayIso.split('-')
  const todayPillLabel = t('progress.today_pill', {
    month: String(Number(todayParts[1] ?? '1')),
    day: String(Number(todayParts[2] ?? '1')),
  })
  const columnStyle = {
    '--timeline-cols-width': `${String(columnsWidth)}px`,
    '--timeline-col-gaps': `${String(columnGaps)}px`,
  } as CSSProperties
  const currentZoom = zoomValue
  const zoomLevel = timelineZoomLevel(currentZoom)

  return (
    <div
      className={css.root}
      style={columnStyle}
      data-matter-view="progress"
      data-timeline-view=""
      data-column-layout="true"
      data-density={viewState.compact ? 'compact' : 'normal'}
      data-panning={panning ? 'true' : undefined}
    >
      <div className={css.workspace}>
        <div className={css.main}>
          <div className={css.toolbar} data-progress-toolbar="">
            <div className={css.toolbarLeft}>
              <span className={css.range} data-timeline-range="">
                {timelineRangeLabel(activeCanvas.startDay, activeCanvas.width, activeCanvas.dayWidth)}
              </span>
              {titledGroups.length === 0
                ? null
                : (
                  <button
                    type="button"
                    className={cx(css.controlBtn, css.toolbarLinkBtn)}
                    data-timeline-toggle-all-groups=""
                    onClick={toggleAllGroups}
                  >
                    {t(anyCollapsedGroup ? 'progress.expand_all' : 'progress.collapse_all')}
                  </button>
                )}
            </div>
            <div className={css.controls}>
              {model.unscheduled.length === 0
                ? null
                : (
                  <button
                    type="button"
                    className={cx(css.controlBtn, css.unscheduledTrigger)}
                    data-timeline-toggle-unscheduled=""
                    data-progress-unscheduled-toggle=""
                    aria-expanded={unscheduledOpen}
                    aria-label={`${t('progress.unscheduled_title', { count: model.unscheduled.length })}`}
                    onClick={() => { setUnscheduledOpen(value => !value) }}
                  >
                    <span>{t('progress.unscheduled')}</span>
                    <span className={css.unscheduledBadge} data-timeline-unscheduled-count="">{model.unscheduled.length}</span>
                  </button>
                )}
              <div className={css.zoomControl} role="group" aria-label={t('progress.zoom_control')}>
                <button
                  type="button"
                  className={css.zoomStep}
                  data-progress-control="zoom-out"
                  data-timeline-zoom-out=""
                  aria-label={t('progress.zoom_out')}
                  disabled={currentZoom <= TIMELINE_ZOOM_MIN + 1e-9}
                  onClick={() => { handleZoom(1 / TIMELINE_ZOOM_STEP) }}
                >
                  −
                </button>
                <SelectMenu
                  className={css.zoomLevelAnchor}
                  label={t('progress.zoom_control')}
                  value={zoomLevel}
                  options={TIMELINE_ZOOM_LEVELS.map(entry => ({ value: entry, label: zoomLevelLabel(t, entry) }))}
                  onChange={(value) => {
                    if (isTimelineLevel(value)) handleZoomPreset(value)
                  }}
                  triggerClassName={css.zoomLevelTrigger}
                  trigger={(
                    <span className={css.zoomLevelContent}>
                      <span data-timeline-zoom-level="" data-timeline-zoom-value={String(currentZoom)}>
                        {zoomLevelLabel(t, zoomLevel)}
                      </span>
                      <IconChevronDownOutlineRegular size={12} />
                    </span>
                  )}
                  listClassName={css.zoomLevelList}
                />
                <button
                  type="button"
                  className={css.zoomStep}
                  data-progress-control="zoom-in"
                  data-timeline-zoom-in=""
                  aria-label={t('progress.zoom_in')}
                  disabled={currentZoom >= TIMELINE_ZOOM_MAX - 1e-9}
                  onClick={() => { handleZoom(TIMELINE_ZOOM_STEP) }}
                >
                  +
                </button>
              </div>
              <button
                type="button"
                className={css.controlBtn}
                data-progress-control="fit"
                data-timeline-fit-width=""
                onClick={handleFit}
              >
                {t('progress.fit')}
              </button>
              <button
                type="button"
                className={css.controlBtn}
                data-progress-control="today"
                data-timeline-today=""
                onClick={handleToday}
              >
                {t('progress.today')}
              </button>
            </div>
          </div>
          {model.cycles.length === 0 && model.missingRefs === 0 && model.invalidRangeCount === 0
            ? null
            : (
              <div className={css.warnings}>
                {model.cycles.length === 0
                  ? null
                  : (
                    <span className={css.warning} data-progress-warning="cycle">
                      <IconWarningOutlineRegular size={12} aria-hidden="true" />
                      {t('dependency.cycle_warning', { count: model.cycles.length })}
                    </span>
                  )}
                {model.missingRefs === 0
                  ? null
                  : (
                    <span className={css.warning} data-progress-warning="missing">
                      <IconWarningOutlineRegular size={12} aria-hidden="true" />
                      {t('dependency.missing_warning', { count: model.missingRefs })}
                    </span>
                  )}
                {model.invalidRangeCount === 0
                  ? null
                  : (
                    <span className={css.warning} data-progress-warning="invalid-range">
                      <IconWarningOutlineRegular size={12} aria-hidden="true" />
                      {t('progress.invalid_range_warning', { count: model.invalidRangeCount })}
                    </span>
                  )}
              </div>
            )}
          <div
            ref={scrollRef}
            className={css.scroll}
            data-progress-canvas=""
            data-timeline-scroll=""
            data-day-width={activeCanvas.dayWidth.toFixed(3)}
            data-start-day={activeCanvas.startDay.toFixed(2)}
            data-timeline-day-width={String(activeCanvas.dayWidth)}
            data-timeline-view-start={String(activeCanvas.startDay)}
            data-timeline-canvas-width={String(activeCanvas.width)}
            tabIndex={0}
            role="region"
            aria-label={t('progress.canvas_label')}
            onKeyDown={handleKeyDown}
            onPointerDown={beginPan}
          >
            <div className={css.inner}>
              <div className={css.scaleRow} data-timeline-scale-row="">
                <div className={cx(css.headCell, css.sticky, css.scaleHead)} data-timeline-head="">
                  <span className={css.headColumns} style={{ gridTemplateColumns }}>
                    <span className={cx(css.headCol, css.headColTitle)}>{t('progress.col_title')}</span>
                    {enabledColumns.map(key => (
                      <span key={key} className={css.headCol} title={columnLabel(t, key)}>
                        {columnLabel(t, key)}
                      </span>
                    ))}
                  </span>
                </div>
                <div className={css.scale} data-timeline-scale="">
                  <div className={css.scaleBand} data-band="major">
                    {renderTickBand(windowScale.major, 'major')}
                  </div>
                  <div className={css.scaleBand} data-band="minor">
                    {renderTickBand(windowScale.minor, 'minor')}
                  </div>
                  {todayVisible
                    ? (
                      <span
                        className={css.todayPill}
                        data-timeline-today-pill=""
                        style={{ left: todayPillLeft }}
                        title={`${t('progress.today')} · ${todayIso}`}
                      >
                        {todayPillLabel}
                      </span>
                    )
                    : null}
                  {todayOffLeft || todayOffRight
                    ? (
                      <button
                        type="button"
                        className={css.todayEdge}
                        data-timeline-today-edge={todayOffLeft ? 'left' : 'right'}
                        aria-label={t('progress.today')}
                        title={`${t('progress.today')} · ${todayIso}`}
                        onClick={handleToday}
                      >
                        {todayOffLeft ? '‹' : null}
                        <span>{t('progress.today')}</span>
                        {todayOffRight ? '›' : null}
                      </button>
                    )
                    : null}
                </div>
              </div>
              <div data-timeline-body="">
                {entryGroups.map(entryGroup => {
                  const groupKey = entryGroup.group.key
                  const open = !collapsedGroups.has(groupKey)
                  const titled = entryGroup.title !== ''
                  return (
                    <div key={groupKey} data-timeline-group={groupKey} data-progress-group={groupKey}>
                      {titled
                        ? (
                          <div className={css.groupRow}>
                            <button
                              type="button"
                              className={cx(css.headCell, css.sticky, css.groupHead)}
                              aria-expanded={open}
                              data-timeline-head=""
                              data-timeline-group-toggle={groupKey}
                              onClick={() => { toggleGroup(groupKey) }}
                            >
                              <span className={css.groupCaret} data-expanded={open ? 'true' : 'false'} aria-hidden="true">{open ? '▾' : '▸'}</span>
                              <span className={css.groupTitle}>{entryGroup.title}</span>
                              <span className={css.groupCount}>{entryGroup.count}</span>
                            </button>
                            <div className={css.groupTrack} />
                          </div>
                        )
                        : null}
                      {open
                        ? entryGroup.entries.map(entry => renderEntry(entry, 0))
                        : null}
                    </div>
                  )
                })}
              </div>
              <div
                className={css.edgeOverlay}
                data-progress-overlay=""
                aria-hidden="true"
                style={{ top: SCALE_HEIGHT, width: activeCanvas.width, height: Math.max(1, layout.totalHeight) }}
              >
                <svg
                  className={css.edges}
                  width={activeCanvas.width}
                  height={Math.max(1, layout.totalHeight)}
                  viewBox={`0 0 ${String(activeCanvas.width)} ${String(Math.max(1, layout.totalHeight))}`}
                >
                  {edges.map(item => (
                    <g key={`${item.edge.from}->${item.edge.to}`}>
                      <path
                        className={css.edge}
                        d={item.path}
                        data-dependency-edge={`${item.edge.from}->${item.edge.to}`}
                        data-cycle={item.edge.cycle ? 'true' : 'false'}
                      />
                      <polygon
                        className={css.edgeArrow}
                        points={item.arrow}
                        data-dependency-arrow={`${item.edge.from}->${item.edge.to}`}
                        data-cycle={item.edge.cycle ? 'true' : 'false'}
                      />
                    </g>
                  ))}
                </svg>
                <div className={css.todayLine} data-progress-today="" style={{ left: todayLeft }} />
              </div>
            </div>
          </div>
          {model.unscheduled.length > 0 && unscheduledOpen
            ? (
              <aside
                className={css.unscheduledDrawer}
                data-timeline-unscheduled-section=""
                data-progress-unscheduled-drawer=""
                aria-label={t('progress.unscheduled_title', { count: model.unscheduled.length })}
              >
                <div className={css.unscheduledHeader}>
                  <h3 className={css.unscheduledTitle}>
                    {t('progress.unscheduled_title', { count: model.unscheduled.length })}
                  </h3>
                  <button
                    type="button"
                    className={css.unscheduledToggle}
                    aria-expanded="true"
                    aria-label={t('progress.close_drawer')}
                    data-timeline-unscheduled-close=""
                    onClick={() => { setUnscheduledOpen(false) }}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>
                <div className={css.unscheduledList}>
                  {model.unscheduled.map(row => renderUnscheduledRow(row))}
                </div>
              </aside>
            )
            : null}
        </div>
      </div>
    </div>
  )
}

function clampedOrDefault(value: number): number {
  return clampTimelineZoom(value)
}

function columnLabel(t: Translate, key: ColumnKey): string {
  if (key === 'id') return t('progress.col_id')
  if (key === 'priority') return t('progress.col_priority')
  if (key === 'status') return t('progress.col_status')
  if (key === 'start') return t('progress.col_start')
  return t('progress.col_due')
}
