/**
 * Pure map projection and clustering helpers. Equirectangular projection maps
 * longitude linearly to x and latitude linearly to y (north at the top) around
 * a center and zoom; `unprojectGeo` is the inverse. Coordinates are clamped to
 * the legal latitude/longitude range, Items missing either component stay in
 * the unlocated list, points within a pixel threshold merge into clusters, and
 * omitted viewports fit the point bounding box with padding inside the world
 * view. Zero React or DOM dependency.
 */
import type { Item, ItemStatus } from '../contract/index.ts'

/** Smallest allowed map zoom (world view). */
export const MAP_ZOOM_MIN = 1

/** Largest allowed map zoom. */
export const MAP_ZOOM_MAX = 16

/** Default pixel distance below which projected points cluster together. */
export const MAP_CLUSTER_THRESHOLD_PX = 16

/** Fraction of each bounding-box span added as padding when fitting a view. */
export const MAP_FIT_PADDING = 0.15

/** Geographic coordinate pair. */
export interface GeoPoint {
  /** Latitude in degrees, -90 to 90. */
  readonly lat: number
  /** Longitude in degrees, -180 to 180. */
  readonly lng: number
}

/** One component of a geographic coordinate. */
export type GeoComponent = 'lat' | 'lng'

/** Projected pixel coordinate. */
export interface ProjectedPoint {
  /** X pixel relative to the viewport left edge. */
  readonly x: number
  /** Y pixel relative to the viewport top edge. */
  readonly y: number
}

/** Map viewport: pixel size, geographic center, and zoom factor. */
export interface MapViewport {
  /** Viewport width in CSS pixels. */
  readonly width: number
  /** Viewport height in CSS pixels. */
  readonly height: number
  /** Geographic center of the viewport. */
  readonly center: GeoPoint
  /** Clamped zoom factor, 1 to 16. */
  readonly zoom: number
}

/** Geographic bounding box of located points. */
export interface MapBounds {
  /** Minimum latitude. */
  readonly minLat: number
  /** Maximum latitude. */
  readonly maxLat: number
  /** Minimum longitude. */
  readonly minLng: number
  /** Maximum longitude. */
  readonly maxLng: number
}

/** One located Item projected to viewport pixels. */
export interface MapPointViewModel {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Clamped latitude. */
  readonly lat: number
  /** Clamped longitude. */
  readonly lng: number
  /** Optional display label from `geo.label`, otherwise empty. */
  readonly label: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** Projected x pixel. */
  readonly x: number
  /** Projected y pixel. */
  readonly y: number
  /** True when this point matches the selected id. */
  readonly selected: boolean
}

/** Pixel bounds of one cluster. */
export interface MapClusterBounds {
  /** Minimum x pixel. */
  readonly minX: number
  /** Minimum y pixel. */
  readonly minY: number
  /** Maximum x pixel. */
  readonly maxX: number
  /** Maximum y pixel. */
  readonly maxY: number
}

/** A merged group of at least two points within the pixel threshold. */
export interface MapCluster {
  /** Stable cluster id in discovery order. */
  readonly id: string
  /** Number of merged points. */
  readonly count: number
  /** Average x pixel of members. */
  readonly x: number
  /** Average y pixel of members. */
  readonly y: number
  /** Pixel bounds enclosing all members. */
  readonly bounds: MapClusterBounds
  /** Member Item ids in input order. */
  readonly memberIds: readonly string[]
}

/** One Item without a complete coordinate pair. */
export interface MapUnlocatedViewModel {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** Missing or invalid coordinate components. */
  readonly missing: readonly GeoComponent[]
}

/** Point input accepted by {@link clusterPoints}. */
export interface ClusterablePoint {
  /** Stable identifier carried into member ids. */
  readonly id: string
  /** X pixel. */
  readonly x: number
  /** Y pixel. */
  readonly y: number
}

/** Options for {@link toMapViewModel}. */
export interface MapViewModelOptions {
  /** Viewport width in pixels; defaults to 800. */
  readonly width?: number
  /** Viewport height in pixels; defaults to 400. */
  readonly height?: number
  /** Explicit viewport center; omitted fits the point bounds. */
  readonly center?: GeoPoint
  /** Explicit zoom factor; omitted fits the point bounds. */
  readonly zoom?: number
  /** Selected Item id marked on its projected point. */
  readonly selectedId?: string
  /** Pixel clustering threshold; defaults to 16. */
  readonly clusterThresholdPx?: number
}

/** Projected map view data. */
export interface MapViewModel {
  /** All located Items projected to viewport pixels. */
  readonly points: readonly MapPointViewModel[]
  /** Merged clusters of two or more close points. */
  readonly clusters: readonly MapCluster[]
  /** Items without a complete coordinate pair. */
  readonly unlocated: readonly MapUnlocatedViewModel[]
  /** Count of unlocated Items missing exactly one coordinate component. */
  readonly missingGeoFields: number
  /** Bounding box of located Items, present when at least one point exists. */
  readonly bounds?: MapBounds
  /** Effective viewport used for projection. */
  readonly viewport: MapViewport
}

/**
 * Clamp a zoom value into the supported 1 to 16 range; non-finite values fall
 * back to the minimum zoom.
 * @param value - candidate zoom factor.
 * @returns finite zoom within bounds.
 */
export function clampMapZoom(value: number): number {
  if (!Number.isFinite(value)) return MAP_ZOOM_MIN
  return Math.min(MAP_ZOOM_MAX, Math.max(MAP_ZOOM_MIN, value))
}

/**
 * Clamp a geographic point into the legal latitude and longitude ranges.
 * @param point - candidate coordinate.
 * @returns coordinate clamped to latitude -90..90 and longitude -180..180.
 */
export function clampGeoPoint(point: GeoPoint): GeoPoint {
  return {
    lat: Math.min(90, Math.max(-90, point.lat)),
    lng: Math.min(180, Math.max(-180, point.lng)),
  }
}

function baseScaleOf(viewport: MapViewport): number {
  const width = Math.max(0, viewport.width)
  const height = Math.max(0, viewport.height)
  return Math.min(width / 360, height / 180)
}

/**
 * Project a geographic coordinate into viewport pixels using equirectangular
 * projection around the viewport center and zoom. Input coordinates clamp to
 * the legal world range.
 * @param point - geographic coordinate.
 * @param viewport - viewport size, center, and zoom.
 * @returns projected pixel coordinate.
 */
export function projectGeo(point: GeoPoint, viewport: MapViewport): ProjectedPoint {
  const geo = clampGeoPoint(point)
  const center = clampGeoPoint(viewport.center)
  const zoom = clampMapZoom(viewport.zoom)
  const scale = baseScaleOf(viewport) * zoom
  const width = Math.max(0, viewport.width)
  const height = Math.max(0, viewport.height)
  return {
    x: width / 2 + (geo.lng - center.lng) * scale,
    y: height / 2 - (geo.lat - center.lat) * scale,
  }
}

/**
 * Invert {@link projectGeo}, returning the geographic coordinate under a
 * viewport pixel. The result clamps to the legal world range; a zero-sized
 * viewport returns the viewport center.
 * @param point - projected pixel coordinate.
 * @param viewport - viewport size, center, and zoom.
 * @returns geographic coordinate under the pixel.
 */
export function unprojectGeo(point: ProjectedPoint, viewport: MapViewport): GeoPoint {
  const center = clampGeoPoint(viewport.center)
  const zoom = clampMapZoom(viewport.zoom)
  const scale = baseScaleOf(viewport) * zoom
  if (scale === 0) return center
  const width = Math.max(0, viewport.width)
  const height = Math.max(0, viewport.height)
  return clampGeoPoint({
    lat: center.lat - (point.y - height / 2) / scale,
    lng: center.lng + (point.x - width / 2) / scale,
  })
}

/**
 * Fit a viewport to a geographic bounding box with 15 percent padding per side,
 * clamped to the world view. Missing bounds return the world view.
 * @param bounds - bounding box of located points.
 * @param width - viewport width in pixels.
 * @param height - viewport height in pixels.
 * @returns viewport centered on the bounds.
 */
export function fitMapViewport(bounds: MapBounds | undefined, width: number, height: number): MapViewport {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  if (bounds === undefined) {
    return { width: w, height: h, center: { lat: 0, lng: 0 }, zoom: MAP_ZOOM_MIN }
  }
  const center = clampGeoPoint({
    lat: (bounds.minLat + bounds.maxLat) / 2,
    lng: (bounds.minLng + bounds.maxLng) / 2,
  })
  const baseScale = Math.min(w / 360, h / 180)
  if (baseScale === 0) return { width: w, height: h, center, zoom: MAP_ZOOM_MIN }
  const latSpan = bounds.maxLat - bounds.minLat
  const lngSpan = bounds.maxLng - bounds.minLng
  const paddedLat = Math.max(latSpan * (1 + 2 * MAP_FIT_PADDING), 1)
  const paddedLng = Math.max(lngSpan * (1 + 2 * MAP_FIT_PADDING), 1)
  const fitScale = Math.min(w / paddedLng, h / paddedLat)
  return { width: w, height: h, center, zoom: clampMapZoom(fitScale / baseScale) }
}

/**
 * Merge points within the pixel distance threshold into clusters using
 * connected components; single-point groups are omitted so callers render
 * them individually. Clusters and member ids keep input order.
 * @param points - projected points with ids.
 * @param thresholdPx - maximum distance in pixels between linked points.
 * @returns clusters containing at least two points.
 */
export function clusterPoints(
  points: readonly ClusterablePoint[],
  thresholdPx: number = MAP_CLUSTER_THRESHOLD_PX,
): MapCluster[] {
  const visited = new Array<boolean>(points.length).fill(false)
  const clusters: MapCluster[] = []
  for (let index = 0; index < points.length; index += 1) {
    if (visited[index]) continue
    const queue: number[] = [index]
    visited[index] = true
    const memberIndices: number[] = []
    while (queue.length > 0) {
      const current = queue.pop() as number
      memberIndices.push(current)
      const point = points[current]
      for (let otherIndex = 0; otherIndex < points.length; otherIndex += 1) {
        if (visited[otherIndex]) continue
        const other = points[otherIndex]
        if (Math.hypot(point.x - other.x, point.y - other.y) <= thresholdPx) {
          visited[otherIndex] = true
          queue.push(otherIndex)
        }
      }
    }
    if (memberIndices.length < 2) continue
    memberIndices.sort((left, right) => left - right)
    const members = memberIndices.map(memberIndex => points[memberIndex])
    let minX = members[0].x
    let minY = members[0].y
    let maxX = members[0].x
    let maxY = members[0].y
    let sumX = 0
    let sumY = 0
    for (const member of members) {
      minX = Math.min(minX, member.x)
      minY = Math.min(minY, member.y)
      maxX = Math.max(maxX, member.x)
      maxY = Math.max(maxY, member.y)
      sumX += member.x
      sumY += member.y
    }
    clusters.push({
      id: `cluster-${String(clusters.length)}`,
      count: members.length,
      x: sumX / members.length,
      y: sumY / members.length,
      bounds: { minX, minY, maxX, maxY },
      memberIds: members.map(member => member.id),
    })
  }
  return clusters
}

function coordinateOf(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number') return undefined
  if (!Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, value))
}

interface ParsedGeo {
  readonly point?: GeoPoint
  readonly missing: readonly GeoComponent[]
}

function readGeo(item: Item): ParsedGeo {
  const raw = item.fields.geo
  const lat = coordinateOf(raw?.lat, -90, 90)
  const lng = coordinateOf(raw?.lng, -180, 180)
  if (lat !== undefined && lng !== undefined) return { point: { lat, lng }, missing: [] }
  const missing: GeoComponent[] = []
  if (lat === undefined) missing.push('lat')
  if (lng === undefined) missing.push('lng')
  return { missing }
}

/**
 * Project Items to the map view model: located points, pixel clusters,
 * unlocated Items with missing component details, point bounds, and the
 * effective viewport. Items with only one coordinate component are unlocated.
 * @param items - Items in the current view.
 * @param options - Viewport, selected id, and cluster threshold options.
 * @returns projected map data.
 */
export function toMapViewModel(
  items: readonly Item[],
  options: MapViewModelOptions = {},
): MapViewModel {
  const locatedItems: { readonly item: Item; readonly point: GeoPoint; readonly label: string }[] = []
  const unlocated: MapUnlocatedViewModel[] = []
  let missingGeoFields = 0
  for (const item of items) {
    const geo = readGeo(item)
    const rawLabel = item.fields.geo?.label
    const label = typeof rawLabel === 'string' ? rawLabel : ''
    if (geo.point === undefined) {
      unlocated.push({ id: item.id, title: item.title, status: item.status, missing: geo.missing })
      if (geo.missing.length === 1) missingGeoFields += 1
      continue
    }
    locatedItems.push({ item, point: geo.point, label })
  }
  let bounds: MapBounds | undefined
  if (locatedItems.length > 0) {
    const first = locatedItems[0].point
    let minLat = first.lat
    let maxLat = first.lat
    let minLng = first.lng
    let maxLng = first.lng
    for (const entry of locatedItems) {
      minLat = Math.min(minLat, entry.point.lat)
      maxLat = Math.max(maxLat, entry.point.lat)
      minLng = Math.min(minLng, entry.point.lng)
      maxLng = Math.max(maxLng, entry.point.lng)
    }
    bounds = { minLat, maxLat, minLng, maxLng }
  }
  const width = options.width ?? 800
  const height = options.height ?? 400
  const fit = fitMapViewport(bounds, width, height)
  const center = clampGeoPoint(options.center ?? fit.center)
  const zoom = clampMapZoom(options.zoom ?? fit.zoom)
  const viewport: MapViewport = { width, height, center, zoom }
  const points: MapPointViewModel[] = locatedItems.map(entry => {
    const projected = projectGeo(entry.point, viewport)
    return {
      id: entry.item.id,
      title: entry.item.title,
      lat: entry.point.lat,
      lng: entry.point.lng,
      label: entry.label,
      status: entry.item.status,
      x: projected.x,
      y: projected.y,
      selected: entry.item.id === options.selectedId,
    }
  })
  const threshold = options.clusterThresholdPx ?? MAP_CLUSTER_THRESHOLD_PX
  return {
    points,
    clusters: clusterPoints(points, threshold),
    unlocated,
    missingGeoFields,
    ...(bounds === undefined ? {} : { bounds }),
    viewport,
  }
}
