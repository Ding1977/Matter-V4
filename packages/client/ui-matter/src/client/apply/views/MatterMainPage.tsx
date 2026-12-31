/** Main-panel placeholder for the Matter item workspace. */
import { createTranslator, type Translate } from '../locale.ts'
import styles from './placeholder.module.css'

/** Props delivered to the main panel; the slot locale seat supplies `t`. */
export interface MatterMainPageProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
}

/**
 * Render the Matter main panel placeholder; the three item views attach here.
 * @param props - optional slot translator.
 * @returns the main panel element.
 */
export function MatterMainPage({ t = createTranslator() }: MatterMainPageProps) {
  return (
    <main className={styles.root} data-matter-main="items">
      <h1 className={styles.title}>{t('panel.title')}</h1>
      <p className={styles.body}>{t('panel.description')}</p>
    </main>
  )
}
