import { describe, expect, it } from 'vitest'
import type { Item, ItemStatus } from '../src/client/contract/index.ts'
import {
  MAP_CLUSTER_THRESHOLD_PX,
  MAP_ZOOM_MAX,
  MAP_ZOOM_MIN,
  clampGeoPoint,
  clampMapZoom,
  clusterPoints,
  fitMapViewport,
  projectGeo,
  toMapViewModel,
  unprojectGeo,
  type MapViewport,
} from '../src/client/domain/index.ts'

function makeItem(
  id: string,
  fields: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
  status: ItemStatus = 'todo',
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

describe('map zoom and projection', () => {
  it('clamps zoom and geographic points', () => {
    expect(clampMapZoom(Number.NaN)).toBe(MAP_ZOOM_MIN)
    expect(clampMapZoom(Number.POSITIVE_INFINITY)).toBe(MAP_ZOOM_MIN)
    expect(clampMapZoom(0.2)).toBe(MAP_ZOOM_MIN)
    expect(clampMapZoom(99)).toBe(MAP_ZOOM_MAX)
    expect(clampMapZoom(4)).toBe(4)
    expect(clampGeoPoint({ lat: 100, lng: -200 })).toEqual({ lat: 90, lng: -180 })
    expect(clampGeoPoint({ lat: -10, lng: 20 })).toEqual({ lat: -10, lng: 20 })
  })

  it('projects equirectangular coordinates and clamps input', () => {
    const world: MapViewport = {
      width: 360,
      height: 180,
      center: { lat: 0, lng: 0 },
      zoom: 1,
    }
    expect(projectGeo({ lat: 0, lng: 0 }, world)).toEqual({ x: 180, y: 90 })
    expect(projectGeo({ lat: 90, lng: 180 }, world)).toEqual({ x: 360, y: 0 })
    expect(projectGeo({ lat: -90, lng: -180 }, world)).toEqual({ x: 0, y: 180 })
    expect(projectGeo({ lat: 100, lng: 200 }, world)).toEqual({ x: 360, y: 0 })
    expect(projectGeo({ lat: 0, lng: 10 }, { ...world, zoom: 100 })).toEqual({ x: 340, y: 90 })
    expect(projectGeo({ lat: 0, lng: 10 }, { ...world, zoom: 0 })).toEqual({ x: 190, y: 90 })
    expect(projectGeo({ lat: 0, lng: 0 }, { ...world, center: { lat: 10, lng: 20 } }))
      .toEqual({ x: 160, y: 100 })
  })

  it('unprojects pixels back to geographic coordinates', () => {
    const world: MapViewport = {
      width: 360,
      height: 180,
      center: { lat: 0, lng: 0 },
      zoom: 1,
    }
    expect(unprojectGeo({ x: 180, y: 90 }, world)).toEqual({ lat: 0, lng: 0 })
    expect(unprojectGeo({ x: 0, y: 0 }, world)).toEqual({ lat: 90, lng: -180 })
    expect(unprojectGeo({ x: 360, y: 180 }, world)).toEqual({ lat: -90, lng: 180 })
    expect(unprojectGeo({ x: -1000, y: -1000 }, world)).toEqual({ lat: 90, lng: -180 })
    expect(unprojectGeo({ x: 50, y: 50 }, { width: 0, height: 0, center: { lat: 5, lng: 6 }, zoom: 2 }))
      .toEqual({ lat: 5, lng: 6 })

    const viewport: MapViewport = {
      width: 1000,
      height: 500,
      center: { lat: 20, lng: 30 },
      zoom: 3.5,
    }
    for (const point of [
      { lat: 10, lng: 20 },
      { lat: -45, lng: 150 },
      { lat: 70, lng: -160 },
    ]) {
      const projected = projectGeo(point, viewport)
      const roundTrip = unprojectGeo(projected, viewport)
      expect(roundTrip.lat).toBeCloseTo(point.lat, 9)
      expect(roundTrip.lng).toBeCloseTo(point.lng, 9)
    }
  })

  it('fits viewports to bounds with padding and world clamping', () => {
    const world = fitMapViewport(undefined, 360, 180)
    expect(world).toEqual({ width: 360, height: 180, center: { lat: 0, lng: 0 }, zoom: 1 })
    const zero = fitMapViewport({ minLat: 10, maxLat: 20, minLng: 10, maxLng: 20 }, 0, 400)
    expect(zero).toEqual({ width: 0, height: 400, center: { lat: 15, lng: 15 }, zoom: 1 })
    const fitted = fitMapViewport({ minLat: 10, maxLat: 20, minLng: 10, maxLng: 20 }, 800, 400)
    expect(fitted.center).toEqual({ lat: 15, lng: 15 })
    expect(fitted.zoom).toBeCloseTo(180 / 13, 6)
    expect(fitMapViewport({ minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 }, 800, 400).zoom)
      .toBe(MAP_ZOOM_MIN)
    expect(fitMapViewport({ minLat: 5, maxLat: 5, minLng: 5, maxLng: 5 }, 800, 400).zoom)
      .toBe(MAP_ZOOM_MAX)
  })
})

describe('clusterPoints', () => {
  it('merges close points into clusters and drops singletons', () => {
    expect(clusterPoints([])).toEqual([])
    const points = [
      { id: 'A', x: 0, y: 0 },
      { id: 'B', x: 10, y: 0 },
      { id: 'C', x: 100, y: 0 },
    ]
    const clusters = clusterPoints(points)
    expect(clusters).toEqual([{
      id: 'cluster-0',
      count: 2,
      x: 5,
      y: 0,
      bounds: { minX: 0, minY: 0, maxX: 10, maxY: 0 },
      memberIds: ['A', 'B'],
    }])
    expect(clusterPoints(points, 5)).toEqual([])
    expect(MAP_CLUSTER_THRESHOLD_PX).toBe(16)
  })

  it('merges transitively connected chains and skips visited points', () => {
    const points = [
      { id: 'A', x: 0, y: 0 },
      { id: 'B', x: 10, y: 0 },
      { id: 'C', x: 20, y: 0 },
      { id: 'D', x: 100, y: 100 },
    ]
    const clusters = clusterPoints(points, 12)
    expect(clusters).toHaveLength(1)
    expect(clusters[0]).toMatchObject({
      count: 3,
      x: 10,
      y: 0,
      bounds: { minX: 0, minY: 0, maxX: 20, maxY: 0 },
      memberIds: ['A', 'B', 'C'],
    })
  })
})

describe('toMapViewModel', () => {
  it('projects located points, keeps partial coordinates unlocated, and fits bounds', () => {
    const items: Item[] = [
      makeItem('ITM-A', { geo: { lat: 31.23, lng: 121.47, label: 'Shanghai' } }, 'in_progress'),
      makeItem('ITM-B', { geo: { lat: 40, lng: -73, label: 7 } }),
      makeItem('ITM-C', { geo: { lat: 10 } }, 'done'),
      makeItem('ITM-D', { geo: { lng: 20 } }),
      makeItem('ITM-E'),
      makeItem('ITM-F', { geo: { lat: Number.NaN, lng: 5 } }),
      makeItem('ITM-G', { geo: { lat: 'bad', lng: 5 } }),
      makeItem('ITM-H', { geo: { lat: 100, lng: -200, label: '' } }),
    ]
    const view = toMapViewModel(items, { width: 800, height: 400, selectedId: 'ITM-A' })
    expect(view.points.map(point => point.id)).toEqual(['ITM-A', 'ITM-B', 'ITM-H'])
    expect(view.points[0]).toMatchObject({
      id: 'ITM-A',
      title: 'Item ITM-A',
      lat: 31.23,
      lng: 121.47,
      label: 'Shanghai',
      status: 'in_progress',
      selected: true,
    })
    expect(view.points[1]).toMatchObject({ id: 'ITM-B', label: '', selected: false })
    expect(view.points[2]).toMatchObject({ id: 'ITM-H', lat: 90, lng: -180, label: '' })
    expect(view.bounds).toEqual({ minLat: 31.23, maxLat: 90, minLng: -180, maxLng: 121.47 })
    expect(view.viewport).toEqual(fitMapViewport(view.bounds, 800, 400))

    expect(view.unlocated).toEqual([
      { id: 'ITM-C', title: 'Item ITM-C', status: 'done', missing: ['lng'] },
      { id: 'ITM-D', title: 'Item ITM-D', status: 'todo', missing: ['lat'] },
      { id: 'ITM-E', title: 'Item ITM-E', status: 'todo', missing: ['lat', 'lng'] },
      { id: 'ITM-F', title: 'Item ITM-F', status: 'todo', missing: ['lat'] },
      { id: 'ITM-G', title: 'Item ITM-G', status: 'todo', missing: ['lat'] },
    ])
    expect(view.missingGeoFields).toBe(4)
    expect(view.clusters).toEqual([])
  })

  it('uses explicit viewport options and clusters close points', () => {
    const items: Item[] = [
      makeItem('P1', { geo: { lat: 0, lng: 0, label: 'One' } }),
      makeItem('P2', { geo: { lat: 0, lng: 0.1, label: 'Two' } }),
      makeItem('P3', { geo: { lat: 10, lng: 10, label: 'Three' } }),
    ]
    const view = toMapViewModel(items, {
      width: 800,
      height: 400,
      center: { lat: 0, lng: 0 },
      zoom: 1,
      selectedId: 'P3',
    })
    expect(view.viewport).toEqual({
      width: 800,
      height: 400,
      center: { lat: 0, lng: 0 },
      zoom: 1,
    })
    expect(view.points).toHaveLength(3)
    expect(view.points.map(point => point.selected)).toEqual([false, false, true])
    expect(view.clusters).toHaveLength(1)
    expect(view.clusters[0]).toMatchObject({
      count: 2,
      memberIds: ['P1', 'P2'],
    })
    expect(view.clusters[0]?.x).toBeCloseTo((view.points[0].x + view.points[1].x) / 2, 9)
    expect(view.clusters[0]?.y).toBeCloseTo((view.points[0].y + view.points[1].y) / 2, 9)

    const spaced = toMapViewModel(items, {
      width: 800,
      height: 400,
      center: { lat: 0, lng: 0 },
      zoom: 1,
      clusterThresholdPx: 0.001,
    })
    expect(spaced.clusters).toEqual([])
  })

  it('handles batches with no located points and default viewport size', () => {
    const view = toMapViewModel([makeItem('ITM-E'), makeItem('ITM-F', { geo: { lat: 5 } })])
    expect(view.points).toEqual([])
    expect(view.clusters).toEqual([])
    expect(view.missingGeoFields).toBe(1)
    expect('bounds' in view).toBe(false)
    expect(view.viewport).toEqual({
      width: 800,
      height: 400,
      center: { lat: 0, lng: 0 },
      zoom: 1,
    })
  })
})
