/**
 * Shared loading, empty, and error state surface for the main views: skeleton
 * rows on the 44px/32px axis for loading, a centered icon/title/description
 * block for empty and error, and an optional action button.
 *
 * @module @matter/ui-matter/client/apply/views/StateBox
 */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { Button, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Inbox } from 'lucide-react'
import type { Translate } from '../locale.ts'
import css from './state-box.module.css'

/** Props the state box receives. */
export interface StateBoxProps {
  /** Which state surface to render. */
  readonly kind: 'loading' | 'empty' | 'error'
  /** Empty or error title; defaults to the matching dictionary key. */
  readonly title?: string
  /** Empty or error description; defaults to the matching dictionary key. */
  readonly description?: string
  /** Action button label; error states default to the retry label. */
  readonly actionLabel?: string
  /** Action button callback; omitted hides the action. */
  readonly onAction?: () => void
  /** Use compact skeleton row height. */
  readonly compact?: boolean
  /** Page-level padding for top-level states. */
  readonly page?: boolean
  /** Matter translator. */
  readonly t: Translate
}

const SKELETON_WIDTHS = ['wide', 'medium', 'short'] as const

/**
 * Render one loading, empty, or error state.
 * @param props - state kind, copy overrides, action, density, and translator.
 * @returns the state element.
 */
export function StateBox({
  kind,
  title,
  description,
  actionLabel,
  onAction,
  compact = false,
  page = false,
  t,
}: StateBoxProps): ReactNode {
  if (kind === 'loading') {
    return (
      <div className={clsx(css.state, page && css.page)} data-matter-state="loading" role="status" aria-live="polite">
        <span className={css.srOnly}>{t('state.loading')}</span>
        <div className={css.skeleton} aria-hidden="true">
          {SKELETON_WIDTHS.map(width => (
            <div key={width} className={clsx(css.skeletonRow, compact && css.skeletonRowCompact)}>
              <span className={css.skeletonMark} />
              <span className={css.skeletonId} />
              <span className={clsx(css.skeletonTitle, width === 'wide' ? css.skeletonTitleWide : width === 'medium' ? css.skeletonTitleMedium : css.skeletonTitleShort)} />
              <span className={css.skeletonMeta} />
            </div>
          ))}
        </div>
      </div>
    )
  }
  const isError = kind === 'error'
  const resolvedTitle = title ?? (isError ? t('state.error_title') : t('state.empty_title'))
  const resolvedDescription = description ?? (isError ? t('state.error_description') : t('state.empty_description'))
  const resolvedActionLabel = actionLabel ?? (isError ? t('state.retry') : undefined)
  return (
    <div className={clsx(css.state, page && css.page)} data-matter-state={kind}>
      <span className={css.iconSlot} aria-hidden="true">
        {isError
          ? <IconWarningOutlineRegular size={18} />
          : <Inbox size={18} strokeWidth={1.5} aria-hidden="true" />}
      </span>
      <p className={css.title}>{resolvedTitle}</p>
      <p className={css.description}>{resolvedDescription}</p>
      {onAction === undefined || resolvedActionLabel === undefined
        ? null
        : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={css.actionBtn}
            onClick={onAction}
          >
            {resolvedActionLabel}
          </Button>
        )}
    </div>
  )
}
