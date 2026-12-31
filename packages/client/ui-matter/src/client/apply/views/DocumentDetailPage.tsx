/** Route placeholder for one Matter item or document detail. */
import { createTranslator, type Translate } from '../locale.ts'
import styles from './placeholder.module.css'

/** Props delivered to the detail route component. */
export interface DocumentDetailPageProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
}

/**
 * Render the document detail placeholder; the body and aside tabs attach here.
 * @param props - optional route translator.
 * @returns the detail element.
 */
export function DocumentDetailPage({ t = createTranslator() }: DocumentDetailPageProps) {
  return (
    <section className={styles.root} data-matter-detail="item">
      <h1 className={styles.title}>{t('detail.title')}</h1>
    </section>
  )
}
