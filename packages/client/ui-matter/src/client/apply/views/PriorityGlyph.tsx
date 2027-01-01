/**
 * Priority glyph (14px SVG): v3-style monochrome priority mark that inherits
 * `currentColor`. Five levels: urgent is the boxed exclamation path, high
 * lights all three bars, medium dims the shortest bar, low dims the first two
 * (keeping the tallest lit), and none draws three horizontal dashes.
 *
 * @module @matter/ui-matter/client/apply/views/PriorityGlyph
 */
import type { ReactNode } from 'react'
import type { PriorityLevel } from '../../contract/index.ts'

/** Urgent mark: rounded square with an exclamation cut-out. */
const URGENT_PATH = 'M3 1C1.91067 1 1 1.91067 1 3V13C1 14.0893 1.91067 15 3 15H13C14.0893 15 15 14.0893 15 13V3C15 1.91067 14.0893 1 13 1H3ZM7 4L9 4L8.75391 8.99836H7.25L7 4ZM9 11C9 11.5523 8.55228 12 8 12C7.44772 12 7 11.5523 7 11C7 10.4477 7.44772 10 8 10C8.55228 10 9 10.4477 9 11Z'

/** Props of one priority glyph. */
export interface PriorityGlyphProps {
  /** Priority level to draw. */
  readonly priority: PriorityLevel
}

function Bars({ third, second, first }: {
  readonly third: number
  readonly second: number
  readonly first: number
}): ReactNode {
  return (
    <>
      <rect x="1.5" y="8" width="3" height="6" rx="1" fillOpacity={third} />
      <rect x="6.5" y="5" width="3" height="9" rx="1" fillOpacity={second} />
      <rect x="11.5" y="2" width="3" height="12" rx="1" fillOpacity={first} />
    </>
  )
}

/**
 * Render one priority glyph.
 * @param props - priority level to draw.
 * @returns the 14px monochrome priority glyph.
 */
export function PriorityGlyph({ priority }: PriorityGlyphProps): ReactNode {
  let glyph: ReactNode
  if (priority === 'urgent') glyph = <path d={URGENT_PATH} />
  else if (priority === 'high') glyph = <Bars third={1} second={1} first={1} />
  else if (priority === 'medium') glyph = <Bars third={1} second={1} first={0.4} />
  else if (priority === 'low') glyph = <Bars third={1} second={0.4} first={0.4} />
  else {
    glyph = (
      <>
        <rect x="1.5" y="7.25" width="3" height="1.5" rx="0.75" opacity="0.9" />
        <rect x="6.5" y="7.25" width="3" height="1.5" rx="0.75" opacity="0.9" />
        <rect x="11.5" y="7.25" width="3" height="1.5" rx="0.75" opacity="0.9" />
      </>
    )
  }
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="currentColor"
      data-priority-glyph={priority}
      aria-hidden="true"
      focusable="false"
    >
      {glyph}
    </svg>
  )
}
