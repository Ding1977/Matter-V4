/** Sidebar entry glyph for the Matter panel. */
import styles from './placeholder.module.css'

/** Owner props supplied by the sidebar panel list. */
export interface MatterGlyphProps {
  /** Requested square edge in pixels. */
  readonly size?: number
}

/**
 * Draw the Matter glyph; the sidebar owns the row button, label, and selection.
 * @param props - sidebar icon owner share.
 * @returns the inline glyph.
 */
export function MatterGlyph({ size = 16 }: MatterGlyphProps) {
  return (
    <svg className={styles.glyph} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="9" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="2" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}
