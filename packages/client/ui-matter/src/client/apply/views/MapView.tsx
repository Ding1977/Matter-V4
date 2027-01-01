/**
 * Map view: pure-SVG offline map with an equirectangular projection, bundled
 * world outlines, latitude/longitude grid, status-colored point buttons and
 * pixel clusters, zoom / pan / fit controls, an unlocated rail, and loading,
 * empty, and error states. No network tiles and no third-party map library.
 *
 * @module @matter/ui-matter/client/apply/views/MapView
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  IconWarningOutlineRegular,
  StateDot,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Maximize2, Minus, Plus } from 'lucide-react'
import type {
  CapabilityDescriptor,
  Item,
  MatterViewState,
} from '../../contract/index.ts'
import {
  clampGeoPoint,
  clampMapZoom,
  fitMapViewport,
  formatItemNumber,
  projectGeo,
  toMapViewModel,
  unprojectGeo,
  type GeoComponent,
  type GeoPoint,
  type MapCluster,
  type MapViewport,
} from '../../domain/index.ts'
import { worldOutlinePaths } from './map-world.ts'
import type { Translate } from '../locale.ts'
import { StateBox } from './StateBox.tsx'
import { statusDotState } from './view-helpers.tsx'
import { useElementSize } from './viewport-hooks.tsx'
import css from './map-view.module.css'

/** Fallback canvas width before layout measurement is available. */
const FALLBACK_WIDTH = 800

/** Fallback canvas height before layout measurement is available. */
const FALLBACK_HEIGHT = 480

/** Multiplier applied by one zoom button press or cluster jump. */
const ZOOM_STEP = 1.5

/** Persisted session map viewport override; omitted fits the point bounds. */
export interface MapViewportState {
  /** Geographic center of the viewport. */
  readonly center: GeoPoint
  /** Clamped zoom factor, 1 to 16. */
  readonly zoom: number
}

/** Props of the map view. */
export interface MapViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Optional descriptors carried for parity with other views. */
  readonly descriptors?: readonly CapabilityDescriptor[]
  /** Optional view state carried for parity with other views. */
  readonly viewState?: MatterViewState
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional controlled selected point id. */
  readonly selectedId?: string
  /** Called when a point is selected; omit to keep selection local. */
  readonly onSelect?: (id: string) => void
  /** Surface state; defaults to ready. */
  readonly status?: 'loading' | 'ready' | 'error'
  /** Retry callback for the error state. */
  readonly onRetry?: () => void
  /** Controlled viewport override; omitted fits the point bounds. */
  readonly viewport?: MapViewportState | undefined
  /** Called when pan, zoom, cluster jump, or fit changes the viewport. */
  readonly onViewportChange?: (viewport: MapViewportState | undefined) => void
  /** Outline paths override; omitted uses the bundled offline world contours. */
  readonly outlinePaths?: readonly string[]
  /** Matter translator. */
  readonly t: Translate
}

interface DragState {
  readonly startX: number
  readonly startY: number
  readonly viewport: MapViewport
}

function missingLabelOf(t: Translate, missing: readonly GeoComponent[]): string {
  if (missing.length >= 2) return t('map.missing.both')
  if (missing[0] === 'lat') return t('map.missing.lat')
  return t('map.missing.lng')
}

function lngGridLines(viewport: MapViewport): number[] {
  const lines: number[] = []
  for (let lng = -180; lng <= 180; lng += 30) {
    const point = projectGeo({ lat: 0, lng }, viewport)
    if (point.x >= 0 && point.x <= viewport.width) lines.push(point.x)
  }
  return lines
}

function latGridLines(viewport: MapViewport): number[] {
  const lines: number[] = []
  for (let lat = -90; lat <= 90; lat += 30) {
    const point = projectGeo({ lat, lng: 0 }, viewport)
    if (point.y >= 0 && point.y <= viewport.height) lines.push(point.y)
  }
  return lines
}

/**
 * Render the offline SVG map view for the current Items.
 * @param props - items, callbacks, viewport and outline overrides, and translator.
 * @returns the map view element.
 */
export function MapView({
  items,
  onOpenItem,
  selectedId,
  onSelect,
  status = 'ready',
  onRetry,
  viewport: viewportProp,
  onViewportChange,
  outlinePaths,
  t,
}: MapViewProps): ReactNode {
  const [localViewport, setLocalViewport] = useState<MapViewportState | undefined>(undefined)
  const [localSelectedId, setLocalSelectedId] = useState<string | undefined>(undefined)
  const wrapRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const wheelStateRef = useRef<{ readonly viewport: MapViewport; readonly baseScale: number } | null>(null)
  const size = useElementSize(wrapRef, FALLBACK_WIDTH, FALLBACK_HEIGHT)
  const width = Math.max(160, size.width)
  const height = Math.max(160, size.height)
  const controlled = onViewportChange !== undefined
  const viewportState = controlled ? viewportProp : localViewport
  const effectiveSelectedId = selectedId ?? localSelectedId
  const model = useMemo(
    () => toMapViewModel(items, {
      width,
      height,
      ...(viewportState === undefined ? {} : { center: viewportState.center, zoom: viewportState.zoom }),
      ...(effectiveSelectedId === undefined ? {} : { selectedId: effectiveSelectedId }),
    }),
    [items, width, height, viewportState, effectiveSelectedId],
  )
  const clusteredIds = useMemo(() => {
    const ids = new Set<string>()
    for (const cluster of model.clusters) {
      for (const memberId of cluster.memberIds) ids.add(memberId)
    }
    return ids
  }, [model.clusters])
  const resolvedOutline = useMemo(
    () => outlinePaths ?? worldOutlinePaths(),
    [outlinePaths],
  )
  const hasCanvas = status === 'ready' && items.length > 0 && model.points.length > 0
  wheelStateRef.current = hasCanvas
    ? { viewport: model.viewport, baseScale: Math.min(model.viewport.width / 360, model.viewport.height / 180) }
    : null
  useEffect(() => {
    if (!hasCanvas) return
    const wrap = wrapRef.current
    if (wrap === null) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const state = wheelStateRef.current
      if (state === null) return
      const rect = wrap.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      const factor = event.deltaY < 0 ? 1.25 : 0.8
      const anchor = unprojectGeo({ x: px, y: py }, state.viewport)
      const nextZoom = clampMapZoom(state.viewport.zoom * factor)
      const scale = state.baseScale * nextZoom
      if (scale === 0) return
      const center = clampGeoPoint({
        lat: anchor.lat + (py - state.viewport.height / 2) / scale,
        lng: anchor.lng - (px - state.viewport.width / 2) / scale,
      })
      const next: MapViewportState = { center, zoom: nextZoom }
      if (onViewportChange !== undefined) onViewportChange(next)
      else setLocalViewport(next)
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => { wrap.removeEventListener('wheel', onWheel) }
  }, [hasCanvas, onViewportChange])

  if (status === 'loading') {
    return (
      <div
        className={css.root}
        data-matter-view="map"
        data-matter-state="loading"
        role="status"
        aria-live="polite"
      >
        <span className={css.srOnly}>{t('map.loading')}</span>
        <div className={css.skeletonCanvas} aria-hidden="true" />
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className={css.root} data-matter-view="map">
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
      <div className={css.root} data-matter-view="map">
        <StateBox kind="empty" page t={t} />
      </div>
    )
  }

  const setViewport = (next: MapViewportState | undefined): void => {
    if (onViewportChange !== undefined) onViewportChange(next)
    else setLocalViewport(next)
  }

  const unlocatedList = model.unlocated.length === 0
    ? null
    : (
      <div className={css.unlocated} data-map-unlocated-list="">
        <div className={css.unlocatedTitle}>
          {t('map.unlocated_title', { count: model.unlocated.length })}
        </div>
        <div className={css.unlocatedList}>
          {model.unlocated.map(entry => (
            <button
              key={entry.id}
              type="button"
              className={css.unlocatedRow}
              data-map-unlocated={entry.id}
              onClick={() => { onOpenItem(entry.id) }}
            >
              <StateDot state={statusDotState(entry.status)} size={8} />
              <span className={css.unlocatedId}>{formatItemNumber(entry.id)}</span>
              <span className={css.unlocatedTitleText}>{entry.title}</span>
              <span className={css.missingTag}>{missingLabelOf(t, entry.missing)}</span>
            </button>
          ))}
        </div>
      </div>
    )

  if (model.points.length === 0) {
    return (
      <div className={css.root} data-matter-view="map">
        <StateBox
          kind="empty"
          page
          t={t}
          title={t('map.empty_title')}
          description={t('map.empty_description')}
        />
        {unlocatedList}
      </div>
    )
  }

  const viewport = model.viewport
  const baseScale = Math.min(viewport.width / 360, viewport.height / 180)
  const mapScale = baseScale * viewport.zoom
  const translateX = viewport.width / 2 - (180 + viewport.center.lng) * mapScale
  const translateY = viewport.height / 2 - (90 - viewport.center.lat) * mapScale
  const lngLines = lngGridLines(viewport)
  const latLines = latGridLines(viewport)

  const handleSelect = (id: string): void => {
    setLocalSelectedId(id)
    onSelect?.(id)
    onOpenItem(id)
  }
  const zoomBy = (factor: number): void => {
    setViewport({ center: viewport.center, zoom: clampMapZoom(viewport.zoom * factor) })
  }
  const handleFit = (): void => {
    const fit = fitMapViewport(model.bounds, width, height)
    setViewport({ center: fit.center, zoom: fit.zoom })
  }
  const handleCluster = (cluster: MapCluster): void => {
    const center = unprojectGeo({ x: cluster.x, y: cluster.y }, viewport)
    setViewport({ center, zoom: clampMapZoom(viewport.zoom * ZOOM_STEP) })
  }
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = event.target
    if (target instanceof Element && target.closest('button') !== null) return
    dragRef.current = { startX: event.clientX, startY: event.clientY, viewport }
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
    const deltaX = event.clientX - drag.startX
    const deltaY = event.clientY - drag.startY
    if (deltaX === 0 && deltaY === 0) return
    const center = unprojectGeo({
      x: drag.viewport.width / 2 - deltaX,
      y: drag.viewport.height / 2 - deltaY,
    }, drag.viewport)
    setViewport({ center, zoom: drag.viewport.zoom })
  }
  const handlePointerUp = (): void => {
    dragRef.current = null
  }

  return (
    <div className={css.root} data-matter-view="map">
      {model.missingGeoFields === 0
        ? null
        : (
          <div className={css.warnings}>
            <span className={css.warning} data-map-warning="missing-fields">
              <IconWarningOutlineRegular size={12} aria-hidden="true" />
              {t('map.missing_fields_warning', { count: model.missingGeoFields })}
            </span>
          </div>
        )}
      <div
        ref={wrapRef}
        className={css.canvasWrap}
        data-map-canvas=""
        data-map-zoom={viewport.zoom.toFixed(2)}
        data-map-center={`${viewport.center.lat.toFixed(2)},${viewport.center.lng.toFixed(2)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <svg
          className={css.svg}
          width={viewport.width}
          height={viewport.height}
          viewBox={`0 0 ${String(viewport.width)} ${String(viewport.height)}`}
          aria-hidden="true"
          focusable="false"
          data-map-svg=""
        >
          {resolvedOutline.length === 0
            ? null
            : (
              <g transform={`translate(${translateX.toFixed(2)} ${translateY.toFixed(2)}) scale(${mapScale.toFixed(4)})`}>
                {resolvedOutline.map((path, index) => (
                  <path
                    key={`outline-${String(index)}`}
                    className={css.land}
                    d={path}
                    data-map-outline=""
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>
            )}
          {lngLines.map(x => (
            <line
              key={`lng-${x.toFixed(1)}`}
              className={css.gridLine}
              x1={x}
              x2={x}
              y1={0}
              y2={viewport.height}
            />
          ))}
          {latLines.map(y => (
            <line
              key={`lat-${y.toFixed(1)}`}
              className={css.gridLine}
              x1={0}
              x2={viewport.width}
              y1={y}
              y2={y}
            />
          ))}
        </svg>
        <div className={css.pointLayer}>
          {model.clusters.map(cluster => (
            <button
              key={cluster.id}
              type="button"
              className={css.cluster}
              data-map-cluster={cluster.id}
              data-cluster-count={cluster.count}
              style={{ left: cluster.x, top: cluster.y }}
              aria-label={t('map.cluster_label', { count: cluster.count })}
              title={t('map.cluster_label', { count: cluster.count })}
              onClick={() => { handleCluster(cluster) }}
            >
              <span aria-hidden="true">{cluster.count}</span>
            </button>
          ))}
          {model.points
            .filter(point => point.selected || !clusteredIds.has(point.id))
            .map(point => (
              <button
                key={point.id}
                type="button"
                className={css.point}
                data-map-point={point.id}
                data-status={point.status}
                data-selected={point.selected ? 'true' : 'false'}
                aria-pressed={point.selected}
                style={{ left: point.x, top: point.y }}
                aria-label={t('map.point_label', {
                  title: point.title,
                  lat: point.lat.toFixed(2),
                  lng: point.lng.toFixed(2),
                })}
                title={point.label === '' ? point.title : `${point.title} · ${point.label}`}
                onClick={() => { handleSelect(point.id) }}
              >
                <span className={css.pointLabel} aria-hidden="true">
                  {point.label === '' ? point.title : point.label}
                </span>
              </button>
            ))}
        </div>
        <div className={css.controls}>
          <Tooltip side="bottom" portal label={t('map.zoom_in')}>
            <button
              type="button"
              className={css.controlBtn}
              data-map-control="zoom-in"
              aria-label={t('map.zoom_in')}
              onClick={() => { zoomBy(ZOOM_STEP) }}
            >
              <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip side="bottom" portal label={t('map.zoom_out')}>
            <button
              type="button"
              className={css.controlBtn}
              data-map-control="zoom-out"
              aria-label={t('map.zoom_out')}
              onClick={() => { zoomBy(1 / ZOOM_STEP) }}
            >
              <Minus size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip side="bottom" portal label={t('map.fit')}>
            <button
              type="button"
              className={css.controlBtn}
              data-map-control="fit"
              aria-label={t('map.fit')}
              onClick={handleFit}
            >
              <Maximize2 size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>
      {unlocatedList}
    </div>
  )
}
