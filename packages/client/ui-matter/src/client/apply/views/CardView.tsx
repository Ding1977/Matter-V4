/**
 * Card view: responsive auto-fill grid of Item cards reusing the board card
 * geometry. Each card shows its title, up to six property rows from the
 * visible properties (including schedule, dependency, and milestone
 * summaries), id, status dot, and status label; optional grouping adds
 * section headers. Includes loading, empty, and error states.
 *
 * @module @matter/ui-matter/client/apply/views/CardView
 */
import { useMemo, type ReactNode } from 'react'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  MatterViewState,
} from '../../contract/index.ts'
import { formatItemNumber, toCardViewModel, type CardItemViewModel } from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { StateBox } from './StateBox.tsx'
import {
  fieldLabel,
  isItemStatus,
  statusDotState,
  statusLabel,
} from './view-helpers.tsx'
import css from './card-view.module.css'

/** Props of the card view. */
export interface CardViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Capability descriptors used for property labels and grouping. */
  readonly descriptors: readonly CapabilityDescriptor[]
  /** Active view state for properties and grouping. */
  readonly viewState: MatterViewState
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected card id. */
  readonly selectedId?: string
  /** Surface state; defaults to ready. */
  readonly status?: 'loading' | 'ready' | 'error'
  /** Retry callback for the error state. */
  readonly onRetry?: () => void
  /** Matter translator. */
  readonly t: Translate
}

function groupLabelOf(t: Translate, key: string, label: string): string {
  if (isItemStatus(key)) return statusLabel(t, key)
  if (label === '') return t('field.empty')
  return label
}

/**
 * Render the card grid view for the current Items.
 * @param props - items, descriptors, view state, callbacks, and translator.
 * @returns the card view element.
 */
export function CardView({
  items,
  descriptors,
  viewState,
  onOpenItem,
  selectedId,
  status = 'ready',
  onRetry,
  t,
}: CardViewProps): ReactNode {
  const model = useMemo(
    () => toCardViewModel(items, descriptors, {
      properties: viewState.properties,
      ...(viewState.groupBy === 'none' ? {} : { groupBy: viewState.groupBy }),
      formatBlockedSummary: (blocked, blocking) => t('card.blocked_summary', { blocked, blocking }),
    }),
    [items, descriptors, viewState.properties, viewState.groupBy, t],
  )

  if (status === 'loading') {
    return (
      <div
        className={css.root}
        data-matter-view="card"
        data-matter-state="loading"
        role="status"
        aria-live="polite"
      >
        <span className={css.srOnly}>{t('card.loading')}</span>
        <div className={css.skeletonGrid} aria-hidden="true">
          {['a', 'b', 'c'].map(key => (
            <div key={key} className={css.skeletonCard}>
              <span className={css.skeletonTitle} />
              <span className={css.skeletonField} />
              <span className={css.skeletonFieldShort} />
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className={css.root} data-matter-view="card">
        <StateBox
          kind="error"
          page
          t={t}
          actionLabel={t('state.retry')}
          {...(onRetry === undefined ? {} : { onAction: onRetry })}
        />
      </div>
    )
  }
  if (items.length === 0) {
    return (
      <div className={css.root} data-matter-view="card">
        <StateBox kind="empty" page t={t} />
      </div>
    )
  }

  const renderCard = (card: CardItemViewModel): ReactNode => (
    <button
      key={card.id}
      type="button"
      className={css.card}
      data-matter-card={card.id}
      data-selected={selectedId === card.id ? 'true' : 'false'}
      onClick={() => { onOpenItem(card.id) }}
    >
      <span className={css.cardTitle}>{card.title}</span>
      {card.fields.map(field => (
        <span key={field.path} className={css.cardField} data-card-field={field.path}>
          <span className={css.cardFieldLabel}>{fieldLabel(t, field.path, field.label)}</span>
          {' · '}
          <span>{field.value === '' ? t('field.empty') : field.path === 'id' ? formatItemNumber(field.value) : field.value}</span>
        </span>
      ))}
      <span className={css.cardMeta}>
        <span className={css.cardId}>{formatItemNumber(card.id)}</span>
        <span className={css.cardStatus}>
          <StateDot state={statusDotState(card.status)} size={8} />
          <span>{statusLabel(t, card.status)}</span>
        </span>
      </span>
    </button>
  )

  return (
    <div
      className={css.root}
      data-matter-view="card"
      data-density={viewState.compact ? 'compact' : 'normal'}
    >
      {model.groups === undefined
        ? (
          <div className={css.grid} role="list" aria-label={t('card.grid_label')}>
            {model.cards.map(renderCard)}
          </div>
        )
        : model.groups.map(group => (
          <section key={group.key} className={css.group} data-matter-group={group.key}>
            <div className={css.groupHead}>
              <span className={css.groupLabel}>{groupLabelOf(t, group.key, group.label)}</span>
              <span className={css.groupCount}>{'(' + String(group.cards.length) + ')'}</span>
            </div>
            <div className={css.grid} role="list" aria-label={t('card.grid_label')}>
              {group.cards.map(renderCard)}
            </div>
          </section>
        ))}
    </div>
  )
}
