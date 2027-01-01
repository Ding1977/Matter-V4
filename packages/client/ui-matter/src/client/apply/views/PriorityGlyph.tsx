/**
 * Priority glyph (14px SVG): Linear-style ascending signal bars colored with
 * DSH tokens. Urgent lights all three bars, high two, medium one, low a single
 * short bar, and none three neutral horizontal dashes.
 *
 * @module @matter/ui-matter/client/apply/views/PriorityGlyph
 */
import type { ReactNode } from 'react'
import type { PriorityLevel } from '../../contract/index.ts'
import { PRIORITY_GLYPH_COLOR } from '../../domain/index.ts'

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
 * @returns the 14px priority glyph.
 */
export function PriorityGlyph({ priority }: PriorityGlyphProps): ReactNode {
  let glyph: ReactNode
  if (priority === 'urgent') glyph = <Bars third={1} second={1} first={1} />
  else if (priority === 'high') glyph = <Bars third={0.25} second={1} first={1} />
  else if (priority === 'medium') glyph = <Bars third={0.25} second={0.25} first={1} />
  else if (priority === 'low') glyph = <rect x="2" y="7" width="2" height="7" rx="1" />
  else {
    glyph = (
      <>
        <rect x="1.5" y="7.25" width="3" height="1.5" rx="0.75" />
        <rect x="6.5" y="7.25" width="3" height="1.5" rx="0.75" />
        <rect x="11.5" y="7.25" width="3" height="1.5" rx="0.75" />
      </>
    )
  }
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="currentColor"
      style={{ color: PRIORITY_GLYPH_COLOR[priority] }}
      data-priority-glyph={priority}
      aria-hidden="true"
      focusable="false"
    >
      {glyph}
    </svg>
  )
}
