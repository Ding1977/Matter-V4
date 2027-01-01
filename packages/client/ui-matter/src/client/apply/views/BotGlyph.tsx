/** Sidebar entry glyph for the Bots panel. */
import styles from './placeholder.module.css'

/** Owner props supplied by the sidebar panel list. */
export interface BotGlyphProps {
  /** Requested square edge in pixels. */
  readonly size?: number
}

/**
 * Draw the Bots glyph; the sidebar owns the row button, label, and selection.
 * @param props - sidebar icon owner share.
 * @returns the inline glyph.
 */
export function BotGlyph({ size = 16 }: BotGlyphProps) {
  return (
    <svg className={styles.glyph} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="3" y="4.5" width="10" height="8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M8 2v2.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="8" cy="1.6" r="0.9" fill="currentColor" />
      <circle cx="6" cy="8.2" r="1" fill="currentColor" />
      <circle cx="10" cy="8.2" r="1" fill="currentColor" />
      <path d="M5.5 12.5v1.5M10.5 12.5v1.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
