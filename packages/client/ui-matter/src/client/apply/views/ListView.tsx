/**
 * List view: rows at 44px (32px compact) with status dot, id, title, status
 * label, and update date. Rows group by status or a capability field with
 * collapsible group headers; the component also renders loading, empty, and
 * error states when used directly.
 *
 * @module @matter/ui-matter/client/apply/views/ListView
 */
import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconChevronDownOutlineRegular,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  MatterViewState,
} from '../../contract/index.ts'
import { toListViewModel, type ListRowViewModel } from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { StateBox } from './StateBox.tsx'
import {
  formatUpdatedDate,
  isItemStatus,
  statusDotState,
  statusLabel,
} from './view-helpers.tsx'
import css from './list-view.module.css'

/** Props the list view receives. */
export interface ListViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Active view state for grouping and density. */
  readonly viewState: MatterViewState
  /** Capability descriptors for empty enum groups. */
  readonly descriptors: readonly CapabilityDescriptor[]
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected row id. */
  readonly selectedId?: string
  /** Surface state; defaults to ready. */
  readonly status?: 'loading' | 'ready' | 'error'
  /** Retry callback for the error state. */
  readonly onRetry?: () => void
  /** Matter translator. */
  readonly t: Translate
}

/**
 * Render the list view with optional status grouping and collapsible headers.
 * @param props - items, view state, descriptors, callbacks, and translator.
 * @returns the list element.
 */
export function ListView({
  items,
  viewState,
  descriptors,
  onOpenItem,
  selectedId,
  status = 'ready',
  onRetry,
  t,
}: ListViewProps): ReactNode {
  const [collapsed, setCollapsed] = useState<Readonly<Record<string, boolean>>>({})

  if (status === 'loading') return <StateBox kind="loading" page compact={viewState.compact} t={t} />
  if (status === 'error') {
    return <StateBox kind="error" page t={t} actionLabel={t('state.retry')} onAction={onRetry} />
  }
  if (items.length === 0) {
    return (
      <StateBox
        kind="empty"
        page
        t={t}
        title={t('state.empty_title')}
        description={t('state.empty_description')}
      />
    )
  }

  const model = toListViewModel(items, {
    includeUpdatedAt: true,
    groupBy: viewState.groupBy,
    descriptors,
  })

  const renderRow = (row: ListRowViewModel): ReactNode => (
    <li key={row.id} className={css.rowItem}>
      <button
        type="button"
        className={clsx(css.row, viewState.compact && css.compact)}
        data-matter-row={row.id}
        data-selected={selectedId === row.id ? 'true' : 'false'}
        onClick={() => { onOpenItem(row.id) }}
      >
        <span className={css.dot}><StateDot state={statusDotState(row.status)} size={10} /></span>
        <span className={css.id}>{row.id}</span>
        <span className={css.title}>{row.title}</span>
        <span className={css.trailing}>
          <span className={css.statusText}>{statusLabel(t, row.status)}</span>
          {row.updatedAt === undefined
            ? null
            : <span className={css.updated}>{formatUpdatedDate(row.updatedAt, t)}</span>}
        </span>
      </button>
    </li>
  )

  if (model.groups === undefined) {
    return (
      <div
        className={css.root}
        data-matter-view="list"
        data-density={viewState.compact ? 'compact' : 'normal'}
      >
        <ul className={css.body}>{model.rows.map(renderRow)}</ul>
      </div>
    )
  }

  return (
    <div
      className={css.root}
      data-matter-view="list"
      data-density={viewState.compact ? 'compact' : 'normal'}
    >
      <div className={css.body}>
        {model.groups.map(group => {
          const isCollapsed = collapsed[group.key] === true
          const label = isItemStatus(group.key) ? statusLabel(t, group.key) : group.label
          return (
            <section key={group.key} className={css.group} data-matter-group={group.key}>
              <button
                type="button"
                className={css.groupHead}
                aria-expanded={!isCollapsed}
                onClick={() => {
                  setCollapsed(current => ({ ...current, [group.key]: !isCollapsed }))
                }}
              >
                <span className={css.groupCaret}><IconChevronDownOutlineRegular size={12} /></span>
                <span className={css.groupLabel}>{label}</span>
                <span className={css.groupCount}>{'(' + String(group.rows.length) + ')'}</span>
              </button>
              {isCollapsed ? null : <ul className={css.rows}>{group.rows.map(renderRow)}</ul>}
            </section>
          )
        })}
      </div>
    </div>
  )
}
