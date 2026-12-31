/** Right-sidebar evidence tab placeholder. */
import { createTranslator, type Translate } from '../locale.ts'
import styles from './placeholder.module.css'

/** Props delivered to the right-sidebar tab body. */
export interface EvidencePanelProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
}

/**
 * Render the evidence tab placeholder; the evidence projection attaches here.
 * @param props - optional slot translator.
 * @returns the tab body element.
 */
export function EvidencePanel({ t = createTranslator() }: EvidencePanelProps) {
  return (
    <section className={styles.root} data-matter-tab="evidence">
      <h2 className={styles.title}>{t('detail.tab_evidence')}</h2>
      <p className={styles.body}>{t('evidence.empty')}</p>
    </section>
  )
}
