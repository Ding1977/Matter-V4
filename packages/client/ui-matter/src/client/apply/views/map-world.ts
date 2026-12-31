/**
 * Offline simplified world land outlines for the SVG map canvas. The rings
 * are low-resolution public-domain land contours decimated for a compact
 * source constant well under the 64KB budget; no network tiles, images, or
 * remote SVG are requested. Coordinates are `[lng, lat]` pairs in degrees;
 * path generation clamps coordinates and skips malformed rings so a missing or
 * invalid outline contract falls back to an empty path (grid and points only).
 */

/** Longitude/latitude pair in degrees. */
export type GeoCoordinate = readonly [lng: number, lat: number]

/** One named landmass with closed rings of geographic coordinates. */
export interface WorldLandmass {
  /** Stable landmass name for tests and debugging. */
  readonly name: string
  /** Outer rings (and coarse islands) in degrees. */
  readonly rings: readonly (readonly GeoCoordinate[])[]
}

/** SVG viewBox dimensions matching equirectangular world coordinates. */
export const WORLD_OUTLINE_VIEWBOX = { width: 360, height: 180 } as const

/** Simplified landmass contours rendered on the offline map canvas. */
export const WORLD_LANDMASSES: readonly WorldLandmass[] = [
  {
    name: 'north-america',
    rings: [[
      [-168, 65], [-160, 71], [-140, 70], [-125, 70], [-110, 68], [-95, 70],
      [-80, 73], [-65, 60], [-55, 52], [-65, 45], [-70, 42], [-75, 35],
      [-81, 25], [-90, 29], [-97, 26], [-105, 20], [-115, 30], [-125, 40],
      [-130, 55], [-145, 60], [-160, 58],
    ]],
  },
  {
    name: 'greenland',
    rings: [[
      [-55, 60], [-40, 60], [-20, 70], [-20, 82], [-45, 83], [-70, 78], [-60, 70],
    ]],
  },
  {
    name: 'south-america',
    rings: [[
      [-75, 10], [-60, 10], [-50, 0], [-35, -5], [-38, -20], [-48, -28],
      [-58, -38], [-65, -55], [-72, -50], [-75, -35], [-70, -18], [-80, -5], [-78, 5],
    ]],
  },
  {
    name: 'europe-asia',
    rings: [[
      [-10, 36], [0, 44], [-5, 50], [2, 52], [8, 55], [5, 60], [15, 68],
      [30, 71], [45, 68], [60, 72], [80, 73], [100, 76], [120, 73], [140, 72],
      [160, 70], [170, 66], [180, 65], [180, 55], [160, 60], [155, 52], [140, 45],
      [130, 40], [125, 35], [120, 30], [110, 20], [105, 10], [100, 5], [95, 10],
      [90, 22], [80, 10], [75, 8], [70, 20], [60, 25], [50, 30], [45, 37],
      [38, 42], [30, 40], [25, 40], [20, 38], [15, 40], [10, 44], [5, 43], [0, 40], [-5, 36],
    ]],
  },
  {
    name: 'africa',
    rings: [[
      [-17, 15], [-10, 35], [10, 37], [25, 32], [35, 30], [43, 12], [51, 12],
      [42, -2], [40, -15], [35, -25], [20, -35], [15, -30], [12, -18], [8, 4],
      [0, 5], [-8, 5],
    ]],
  },
  {
    name: 'australia',
    rings: [[
      [113, -22], [130, -12], [142, -11], [153, -25], [150, -38], [140, -38],
      [130, -32], [115, -35],
    ]],
  },
  {
    name: 'antarctica',
    rings: [[
      [-180, -70], [-150, -75], [-120, -73], [-90, -75], [-60, -65], [-30, -70],
      [0, -70], [30, -68], [60, -70], [90, -66], [120, -70], [150, -75], [180, -70],
      [180, -90], [-180, -90],
    ]],
  },
  {
    name: 'british-isles',
    rings: [[
      [-6, 50], [2, 51], [0, 58], [-5, 58], [-6, 54],
    ]],
  },
  {
    name: 'japan',
    rings: [[
      [130, 32], [140, 36], [145, 44], [140, 45], [135, 36],
    ]],
  },
  {
    name: 'madagascar',
    rings: [[
      [44, -16], [50, -14], [48, -25], [45, -25],
    ]],
  },
  {
    name: 'new-zealand',
    rings: [[
      [166, -46], [174, -41], [178, -38], [175, -36], [170, -42],
    ]],
  },
  {
    name: 'maritime-southeast-asia',
    rings: [
      [[95, 5], [105, -5], [110, -6], [105, 0], [98, 4]],
      [[131, -1], [150, -5], [150, -10], [140, -8], [132, -4]],
      [[110, 2], [118, 5], [118, -3], [112, -4]],
    ],
  },
]

/**
 * Build SVG path data for each valid land ring in a 360x180 viewBox where
 * longitude maps x = lng + 180 and latitude maps y = 90 - lat. Malformed
 * rings (fewer than three points or non-finite coordinates) are skipped.
 * @param landmasses - landmass rings; defaults to the bundled outline.
 * @returns one SVG path data string per valid ring.
 */
export function worldOutlinePaths(
  landmasses: readonly WorldLandmass[] = WORLD_LANDMASSES,
): string[] {
  const paths: string[] = []
  for (const landmass of landmasses) {
    for (const ring of landmass.rings) {
      if (ring.length < 3) continue
      const segments: string[] = []
      let valid = true
      for (const [lng, lat] of ring) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          valid = false
          break
        }
        const x = Math.min(180, Math.max(-180, lng)) + 180
        const y = 90 - Math.min(90, Math.max(-90, lat))
        const command = segments.length === 0 ? 'M' : 'L'
        segments.push(`${command}${x.toFixed(2)} ${y.toFixed(2)}`)
      }
      if (!valid) continue
      paths.push(`${segments.join(' ')} Z`)
    }
  }
  return paths
}

/**
 * Join all valid land ring paths into one SVG path string; returns an empty
 * string when no valid outline exists so callers can fall back to drawing only
 * the coordinate grid and points.
 * @param landmasses - landmass rings; defaults to the bundled outline.
 * @returns joined SVG path data, or an empty string.
 */
export function worldOutlinePath(
  landmasses: readonly WorldLandmass[] = WORLD_LANDMASSES,
): string {
  return worldOutlinePaths(landmasses).join(' ')
}
