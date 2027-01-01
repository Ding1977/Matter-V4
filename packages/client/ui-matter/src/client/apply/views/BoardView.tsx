/**
 * Board view: status columns in the fixed lifecycle order (or capability
 * field columns when grouped by one) with 220px-minimum columns, 10x12 cards,
 * status dots, card metadata, and enabled capability property values.
 *
 * @module @matter/ui-matter/client/apply/views/BoardView
 */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  ItemStatus,
  MatterViewState,
} from '../../contract/index.ts'
import {
  formatFieldValue,
  formatItemNumber,
  groupItems,
  readItemField,
  toBoardViewModel,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { fieldLabel, isItemStatus, statusDotState, statusLabel } from './view-helpers.tsx'
import css from './board-view.module.css'

/** Props the board view receives. */
export interface BoardViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Capability descriptors for capability-field grouping. */
  readonly descriptors: readonly CapabilityDescriptor[]
  /** Active view state for grouping and visible properties. */
  readonly viewState: MatterViewState
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected card id. */
  readonly selectedId?: string
  /** Matter translator. */
  readonly t: Translate
}

interface BoardColumn {
  readonly key: string
  readonly label: string
  readonly status?: ItemStatus
  readonly items: readonly Item[]
}

/**
 * Render the board view with fixed status columns or capability-field columns.
 * @param props - items, descriptors, view state, callbacks, and translator.
 * @returns the board element.
 */
export function BoardView({
  items,
  descriptors,
  viewState,
  onOpenItem,
  selectedId,
  t,
}: BoardViewProps): ReactNode {
  let columns: BoardColumn[]
  if (viewState.groupBy === 'none' || viewState.groupBy === 'status') {
    columns = toBoardViewModel(items).map(column => ({
      key: column.status,
      label: statusLabel(t, column.status),
      status: column.status,
      items: column.items,
    }))
  } else {
    columns = groupItems(items, viewState.groupBy, { includeEmpty: true, descriptors }).map(group => {
      const status = isItemStatus(group.key) ? group.key : undefined
      const label = status !== undefined
        ? statusLabel(t, status)
        : group.label === '' ? t('field.empty') : group.label
      return {
        key: group.key === '' ? 'empty' : group.key,
        label,
        ...(status === undefined ? {} : { status }),
        items: group.items,
      }
    })
  }
  const extraProperties = viewState.properties.filter(path =>
    path !== 'title' && path !== 'status' && path !== 'id' && path !== 'updatedAt')

  return (
    <div className={css.board} data-matter-view="board">
      {columns.map(column => (
        <section
          key={column.key}
          className={css.column}
          data-matter-column={column.key}
          aria-label={column.label}
        >
          <div className={css.columnHead}>
            {column.status === undefined
              ? null
              : (
                <span className={css.columnDot}>
                  <StateDot state={statusDotState(column.status)} size={10} />
                </span>
              )}
            <span className={css.columnLabel}>{column.label}</span>
            <span className={css.columnCount}>{column.items.length}</span>
          </div>
          {column.items.map(item => (
            <button
              key={item.id}
              type="button"
              className={css.card}
              data-matter-card={item.id}
              data-selected={selectedId === item.id ? 'true' : 'false'}
              onClick={() => { onOpenItem(item.id) }}
            >
              <span className={css.cardTitle}>{item.title}</span>
              {extraProperties.map(path => {
                const value = formatFieldValue(readItemField(item, path))
                if (value === '') return null
                return (
                  <span key={path} className={css.cardField}>
                    <span className={css.cardFieldLabel}>{fieldLabel(t, path, path)}</span>
                    {' · '}
                    <span>{value}</span>
                  </span>
                )
              })}
              <span className={css.cardMeta}>
                <span className={css.cardId}>{formatItemNumber(item.id)}</span>
                <span className={css.cardStatus}>
                  <StateDot state={statusDotState(item.status)} size={8} />
                  <span>{statusLabel(t, item.status)}</span>
                </span>
              </span>
            </button>
          ))}
          {column.items.length === 0
            ? <p className={css.emptyColumn}>{t('board.empty_column')}</p>
            : null}
        </section>
      ))}
    </div>
  )
}
