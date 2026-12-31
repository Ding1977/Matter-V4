/** Right-sidebar decision tab placeholder. */
import { createTranslator, type Translate } from '../locale.ts'
import styles from './placeholder.module.css'

/** Props delivered to the right-sidebar tab body. */
export interface DecisionPanelProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
}

/**
 * Render the decision tab placeholder; the decision queue attaches here.
 * @param props - optional slot translator.
 * @returns the tab body element.
 */
export function DecisionPanel({ t = createTranslator() }: DecisionPanelProps) {
  return (
    <section className={styles.root} data-matter-tab="decision">
      <h2 className={styles.title}>{t('detail.tab_decision')}</h2>
      <p className={styles.body}>{t('decision.empty')}</p>
    </section>
  )
}
