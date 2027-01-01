/**
 * Document detail top bar: breadcrumb back to the document list with the
 * current Item id and title, a refresh action, and a more-actions menu.
 *
 * @module @matter/ui-matter/client/apply/views/DetailTopBar
 */
import { useState, type ReactNode } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ArrowLeft, ChevronRight, Ellipsis, RefreshCw } from 'lucide-react'
import { formatItemNumber } from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import css from './detail-top-bar.module.css'

/** Props of the document detail top bar. */
export interface DetailTopBarProps {
  /** Translator bound to the `matter` namespace. */
  readonly t: Translate
  /** Current Item id shown in the breadcrumb. */
  readonly itemId: string
  /** Current Item title shown in the breadcrumb. */
  readonly title: string
  /** Leave the detail page for the list. */
  readonly onBack: () => void
  /** Re-read the Item from the client. */
  readonly onRefresh: () => void
}

/**
 * Render the breadcrumb top bar.
 * @param props - translator, identity, and navigation callbacks.
 * @returns the top bar element.
 */
export function DetailTopBar({ t, itemId, title, onBack, onRefresh }: DetailTopBarProps): ReactNode {
  const [menuOpen, setMenuOpen] = useState(false)
  const displayId = formatItemNumber(itemId)
  const items: MenuEntry[] = [
    { id: 'refresh', label: t('detail.refresh') },
    { id: 'back', label: t('detail.back_action') },
  ]
  return (
    <div className={css.root} data-matter-detail-topbar="">
      <div className={css.left}>
        <nav className={css.breadcrumb} aria-label={t('detail.breadcrumb_label')}>
          <button
            type="button"
            className={css.crumbRoot}
            aria-label={t('detail.back_action')}
            title={t('detail.back')}
            onClick={onBack}
          >
            <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />
            <span>{t('detail.back')}</span>
          </button>
          <ChevronRight className={css.separator} size={14} strokeWidth={1.5} aria-hidden="true" />
          <span className={css.current} title={displayId + ' ' + title}>
            <span className={css.crumbId}>{displayId}</span>
            <span className={css.crumbTitle}>{title}</span>
          </span>
        </nav>
      </div>
      <div className={css.right}>
        <button
          type="button"
          className={css.iconButton}
          aria-label={t('detail.refresh')}
          title={t('detail.refresh')}
          onClick={onRefresh}
        >
          <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <Menu
          open={menuOpen}
          anchor={(
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('detail.more')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={t('detail.more')}
              onClick={() => { setMenuOpen(open => !open) }}
            >
              <Ellipsis size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
          items={items}
          onSelect={(id) => {
            setMenuOpen(false)
            if (id === 'refresh') onRefresh()
            else if (id === 'back') onBack()
          }}
          onClose={() => { setMenuOpen(false) }}
          portal
          align="end"
          side="bottom"
          autoFocus
          minWidthFromAnchor
        />
      </div>
    </div>
  )
}
