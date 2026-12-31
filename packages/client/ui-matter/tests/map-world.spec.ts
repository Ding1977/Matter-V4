import { describe, expect, it } from 'vitest'
import {
  WORLD_LANDMASSES,
  WORLD_OUTLINE_VIEWBOX,
  worldOutlinePath,
  worldOutlinePaths,
  type WorldLandmass,
} from '../src/client/apply/views/map-world.ts'

describe('offline world outline', () => {
  it('ships a compact bundled outline under the 64KB budget', () => {
    expect(WORLD_LANDMASSES.length).toBeGreaterThan(5)
    expect(WORLD_OUTLINE_VIEWBOX).toEqual({ width: 360, height: 180 })
    expect(JSON.stringify(WORLD_LANDMASSES).length).toBeLessThanOrEqual(64 * 1024)
    const path = worldOutlinePath()
    expect(path.startsWith('M')).toBe(true)
    expect(path.endsWith('Z')).toBe(true)
    expect(path.length).toBeLessThanOrEqual(64 * 1024)
    expect(worldOutlinePaths().length).toBeGreaterThan(5)
  })

  it('converts valid rings into viewBox paths and clamps coordinates', () => {
    const custom: WorldLandmass[] = [{
      name: 'test',
      rings: [
        [[0, 0], [10, 0], [10, 10]],
        [[-200, 100], [0, 0], [180, -90]],
        [[0, 0], [1, 1]],
        [[Number.NaN, 0], [1, 0], [2, 0]],
        [[0, Number.NaN], [1, 0], [2, 0]],
      ],
    }]
    const paths = worldOutlinePaths(custom)
    expect(paths).toEqual([
      'M180.00 90.00 L190.00 90.00 L190.00 80.00 Z',
      'M0.00 0.00 L180.00 90.00 L360.00 180.00 Z',
    ])
    expect(worldOutlinePath(custom)).toBe(paths.join(' '))
  })

  it('falls back to an empty path when no valid outline exists', () => {
    expect(worldOutlinePaths([])).toEqual([])
    expect(worldOutlinePath([])).toBe('')
    expect(worldOutlinePath([{ name: 'empty', rings: [] }])).toBe('')
  })
})
