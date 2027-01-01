/**
 * Progress (Gantt) view: a fixed row-head column beside a pannable, zoomable
 * UTC civil-day canvas with status-colored bars, child indentation, milestone
 * diamonds, dependency arrows with cycle styling, a today line, warnings for
 * cycles / dangling references / reversed ranges, unscheduled rows, and
 * view-specific loading, empty, and error states.
 *
 * @module @matter/ui-matter/client/apply/views/ProgressView
 */
import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  IconWarningOutlineRegular,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Crosshair, Maximize2, Minus, Plus } from 'lucide-react'
import type {
  CapabilityDescriptor,
  Item,
  ItemStatus,
  MatterViewState,
} from '../../contract/index.ts'
import {
  TIMELINE_ZOOM_STEP,
  buildTimelineTicks,
  clampTimelineZoom,
  isoDay,
  panTimeline,
  timelineBar,
  timelineMarker,
  toProgressViewModel,
  zoomTimeline,
  type DependencyEdge,
  type ProgressGroup,
  type ProgressRow,
  type TimelineBarGeometry,
  type TimelineCanvas,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { StateBox } from './StateBox.tsx'
import { isItemStatus, statusDotState, statusLabel } from './view-helpers.tsx'
import { useElementSize } from './viewport-hooks.tsx'
import css from './progress-view.module.css'

/** Row height in CSS pixels mirrored by the edge overlay geometry. */
const ROW_HEIGHT = 40

/** Group header height in CSS pixels mirrored by the edge overlay geometry. */
const GROUP_HEADER_HEIGHT = 30

/** Fallback frame width before layout measurement is available. */
const FALLBACK_WIDTH = 800

/** Fallback frame height before layout measurement is available. */
const FALLBACK_HEIGHT = 480

/** Keyboard pan step in pixels per arrow key press. */
const KEY_PAN_PX = 48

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

interface ProgressLayoutGroup {
  readonly group: ProgressGroup
  readonly showHeader: boolean
  readonly rows: readonly { readonly row: ProgressRow; readonly top: number }[]
}

interface ProgressLayout {
  readonly groups: readonly ProgressLayoutGroup[]
  readonly rowTops: ReadonlyMap<string, number>
  readonly totalHeight: number
}

interface RenderedEdge {
  readonly edge: DependencyEdge
  readonly path: string
  readonly arrow: string
}

function headWidthFor(frameWidth: number): number {
  if (frameWidth <= 480) return 120
  if (frameWidth <= 720) return 140
  return 190
}

function groupLabelOf(t: Translate, group: ProgressGroup): string {
  if (isItemStatus(group.key)) return statusLabel(t, group.key)
  if (group.label === '') return t('field.empty')
  return group.label
}

function milestoneStateOf(status: ItemStatus, day: number, today: number): 'done' | 'overdue' | 'open' {
  if (status === 'done') return 'done'
  if (day < today) return 'overdue'
  return 'open'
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
  const frameRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ lastX: number } | null>(null)
  const frameSize = useElementSize(frameRef, FALLBACK_WIDTH, FALLBACK_HEIGHT)
  const headWidth = headWidthFor(frameSize.width)
  const paneWidth = Math.max(200, frameSize.width - headWidth)
  const canvasState = onCanvasChange === undefined ? localCanvas : canvas
  const model = useMemo(
    () => toProgressViewModel(items, descriptors, {
      groupBy: viewState.groupBy,
      compact: viewState.compact,
      width: paneWidth,
      ...(today === undefined ? {} : { today }),
    }),
    [items, descriptors, viewState.groupBy, viewState.compact, paneWidth, today],
  )
  const activeCanvas: TimelineCanvas = canvasState === undefined
    ? model.canvas
    : {
      startDay: canvasState.startDay,
      dayWidth: clampTimelineZoom(canvasState.dayWidth),
      width: paneWidth,
    }
  const ticks = useMemo(
    () => buildTimelineTicks(activeCanvas),
    [activeCanvas.startDay, activeCanvas.dayWidth, activeCanvas.width],
  )
  const bars = useMemo(() => {
    const map = new Map<string, TimelineBarGeometry>()
    for (const row of model.rows) {
      if (row.startDay === undefined || row.endDay === undefined) continue
      map.set(row.id, timelineBar({ startDay: row.startDay, endDay: row.endDay }, activeCanvas))
    }
    return map
  }, [model.rows, activeCanvas.startDay, activeCanvas.dayWidth, activeCanvas.width])
  const layout = useMemo<ProgressLayout>(() => {
    const rowTops = new Map<string, number>()
    let y = 0
    const groups = model.groups.map(group => {
      const showHeader = viewState.groupBy !== 'none'
      if (showHeader) y += GROUP_HEADER_HEIGHT
      const datedRows = group.rows.filter(row => row.startDay !== undefined && row.endDay !== undefined)
      const rows = datedRows.map(row => {
        const top = y
        rowTops.set(row.id, top)
        y += ROW_HEIGHT
        return { row, top }
      })
      return { group, showHeader, rows }
    })
    return { groups, rowTops, totalHeight: y }
  }, [model.groups, viewState.groupBy])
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
  const todayX = timelineMarker(model.today, activeCanvas).left
  const rangeStart = Math.floor(activeCanvas.startDay)
  const rangeEnd = Math.floor(activeCanvas.startDay + activeCanvas.width / activeCanvas.dayWidth)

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

  const commitCanvas = (next: TimelineCanvas): void => {
    const value: ProgressCanvasState = { startDay: next.startDay, dayWidth: next.dayWidth }
    if (onCanvasChange !== undefined) onCanvasChange(value)
    else setLocalCanvas(value)
  }
  const handleFit = (): void => {
    if (onCanvasChange !== undefined) onCanvasChange(undefined)
    else setLocalCanvas(undefined)
  }
  const handleToday = (): void => {
    const startDay = model.today + 0.5 - (activeCanvas.width / 2) / activeCanvas.dayWidth
    commitCanvas({ ...activeCanvas, startDay })
  }
  const handleZoom = (factor: number): void => {
    commitCanvas(zoomTimeline(activeCanvas, factor))
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      commitCanvas({ ...activeCanvas, startDay: panTimeline(activeCanvas.startDay, -KEY_PAN_PX, activeCanvas.dayWidth) })
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      commitCanvas({ ...activeCanvas, startDay: panTimeline(activeCanvas.startDay, KEY_PAN_PX, activeCanvas.dayWidth) })
      return
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      commitCanvas(zoomTimeline(activeCanvas, TIMELINE_ZOOM_STEP))
      return
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      commitCanvas(zoomTimeline(activeCanvas, 1 / TIMELINE_ZOOM_STEP))
      return
    }
    if (event.key === 't' || event.key === 'T') {
      event.preventDefault()
      handleToday()
    }
  }
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = event.target
    if (target instanceof Element && target.closest('button') !== null) return
    dragRef.current = { lastX: event.clientX }
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch (_error) {
        // Pointer capture is optional in environments without active pointers.
      }
    }
  }
  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (drag === null) return
    const delta = event.clientX - drag.lastX
    if (delta === 0) return
    drag.lastX = event.clientX
    commitCanvas({
      ...activeCanvas,
      startDay: panTimeline(activeCanvas.startDay, -delta, activeCanvas.dayWidth),
    })
  }
  const handlePointerUp = (): void => {
    dragRef.current = null
  }

  const unscheduledRail = model.unscheduled.length === 0
    ? null
    : (
      <div className={css.unscheduled} data-progress-unscheduled-rail="">
        <div className={css.unscheduledTitle}>
          {t('progress.unscheduled_title', { count: model.unscheduled.length })}
        </div>
        <div className={css.unscheduledList}>
          {model.unscheduled.map(row => (
            <button
              key={row.id}
              type="button"
              className={css.unscheduledRow}
              data-progress-unscheduled={row.id}
              onClick={() => { onOpenItem(row.id) }}
            >
              <StateDot state={statusDotState(row.status)} size={8} />
              <span className={css.rowId}>{row.id}</span>
              <span className={css.unscheduledRowTitle}>{row.title}</span>
            </button>
          ))}
        </div>
      </div>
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
        {unscheduledRail}
      </div>
    )
  }

  return (
    <div
      className={css.root}
      data-matter-view="progress"
      data-density={viewState.compact ? 'compact' : 'normal'}
    >
      <div className={css.toolbar} data-progress-toolbar="">
        <span className={css.range}>
          {t('progress.range', { start: isoDay(rangeStart), end: isoDay(rangeEnd) })}
        </span>
        <div className={css.controls}>
          <button
            type="button"
            className={css.controlBtn}
            data-progress-control="zoom-out"
            aria-label={t('progress.zoom_out')}
            onClick={() => { handleZoom(1 / TIMELINE_ZOOM_STEP) }}
          >
            <Minus size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={css.controlBtn}
            data-progress-control="zoom-in"
            aria-label={t('progress.zoom_in')}
            onClick={() => { handleZoom(TIMELINE_ZOOM_STEP) }}
          >
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={css.controlBtn}
            data-progress-control="fit"
            aria-label={t('progress.fit')}
            onClick={handleFit}
          >
            <Maximize2 size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={css.todayBtn}
            data-progress-control="today"
            onClick={handleToday}
          >
            <Crosshair size={14} strokeWidth={1.5} aria-hidden="true" />
            <span>{t('progress.today')}</span>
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
        ref={frameRef}
        className={css.frame}
        tabIndex={0}
        role="region"
        aria-label={t('progress.canvas_label')}
        data-progress-canvas=""
        data-day-width={activeCanvas.dayWidth.toFixed(3)}
        data-start-day={activeCanvas.startDay.toFixed(2)}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className={css.scaleRow}>
          <div className={css.scaleHead}>{t('progress.task_column')}</div>
          <div className={css.scale}>
            <div className={css.scaleBand} data-band="major">
              {ticks.major.map(tick => (
                <span
                  key={`major-${String(tick.startDay)}`}
                  className={css.majorTick}
                  style={{ left: tick.left, width: tick.width }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
            <div className={css.scaleBand} data-band="minor">
              {ticks.minor.map(tick => (
                <span
                  key={`minor-${String(tick.startDay)}`}
                  className={css.minorTick}
                  style={{ left: tick.left, width: tick.width }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
            {todayX >= 0 && todayX <= activeCanvas.width
              ? <span className={css.todayPill} style={{ left: todayX }}>{t('progress.today')}</span>
              : null}
          </div>
        </div>
        <div className={css.body}>
          <div className={css.datedSection}>
            {layout.groups.map(groupLayout => (
              <div key={groupLayout.group.key} className={css.group} data-progress-group={groupLayout.group.key}>
                {groupLayout.showHeader
                  ? (
                    <div className={css.groupHead}>
                      <span className={css.groupLabel}>{groupLabelOf(t, groupLayout.group)}</span>
                      <span className={css.groupCount}>{'(' + String(groupLayout.rows.length) + ')'}</span>
                    </div>
                  )
                  : null}
                {groupLayout.rows.map(({ row }) => {
                  const bar = bars.get(row.id)
                  const rowHeadStyle: CSSProperties = { paddingLeft: 10 + row.depth * 12 }
                  const rowSelected = selectedId === row.id
                  return (
                    <div
                      key={row.id}
                      className={css.row}
                      data-progress-row={row.id}
                      data-depth={row.depth}
                      data-selected={rowSelected ? 'true' : 'false'}
                      data-cycle={row.cycle ? 'true' : 'false'}
                    >
                      <button
                        type="button"
                        className={css.rowHead}
                        style={rowHeadStyle}
                        onClick={() => { onOpenItem(row.id) }}
                      >
                        <span className={css.rowDot}><StateDot state={statusDotState(row.status)} size={8} /></span>
                        <span className={css.rowId}>{row.id}</span>
                        <span className={css.rowTitle}>{row.title}</span>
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
                      </button>
                      <div className={css.track}>
                        {bar === undefined || row.startDay === undefined || row.endDay === undefined
                          ? null
                          : (
                            <button
                              type="button"
                              className={css.bar}
                              data-progress-bar={row.id}
                              data-status={row.status}
                              data-same-day={bar.sameDay ? 'true' : 'false'}
                              style={{ left: bar.left, width: bar.width }}
                              aria-label={t('progress.bar_label', {
                                title: row.title,
                                start: isoDay(row.startDay),
                                end: isoDay(row.endDay),
                              })}
                              onClick={() => { onOpenItem(row.id) }}
                            >
                              <span className={css.barLabel}>{row.title}</span>
                            </button>
                          )}
                        {row.milestones.map(milestone => {
                          const marker = timelineMarker(milestone.day, activeCanvas)
                          const state = milestoneStateOf(row.status, milestone.day, model.today)
                          const milestoneTitle = milestone.title ?? row.title
                          return (
                            <button
                              key={`${row.id}-${String(milestone.day)}`}
                              type="button"
                              className={css.milestone}
                              data-milestone={row.id}
                              data-milestone-state={state}
                              style={{ left: marker.left }}
                              aria-label={t('progress.milestone_label', { title: milestoneTitle })}
                              title={milestoneTitle}
                              onClick={() => { onOpenItem(row.id) }}
                            />
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
          <div className={css.overlay} aria-hidden="true">
            <svg
              className={css.edges}
              width={activeCanvas.width}
              height={Math.max(1, layout.totalHeight)}
              viewBox={`0 0 ${String(activeCanvas.width)} ${String(Math.max(1, layout.totalHeight))}`}
            >
              {ticks.minor.map(tick => (
                <line
                  key={`grid-${String(tick.startDay)}`}
                  className={css.gridLine}
                  x1={tick.left}
                  x2={tick.left}
                  y1={0}
                  y2={layout.totalHeight}
                />
              ))}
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
            <div className={css.todayLine} data-progress-today="" style={{ left: todayX }} />
          </div>
        </div>
      </div>
      {unscheduledRail}
    </div>
  )
}
