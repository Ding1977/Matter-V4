/**
 * Table view: native table with sortable headers whose columns come from the
 * visible properties projected over attached capability fields. Un-attached
 * capability columns stay hidden; status cells show the state dot plus the
 * localized status label, and empty cells render the em dash placeholder.
 *
 * @module @matter/ui-matter/client/apply/views/TableView
 */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  MatterViewState,
} from '../../contract/index.ts'
import {
  formatItemNumber,
  toAvailableTableColumns,
  toTableViewModel,
  type TableColumnViewModel,
  type TableRowViewModel,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { fieldLabel, formatShortDate, isItemStatus, statusDotState, statusLabel } from './view-helpers.tsx'
import css from './table-view.module.css'

/** Props the table view receives. */
export interface TableViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Capability descriptors used to derive and label columns. */
  readonly descriptors: readonly CapabilityDescriptor[]
  /** Active view state for visible properties, sort, and density. */
  readonly viewState: MatterViewState
  /** Request a sort change for one column path. */
  readonly onSortChange: (path: string) => void
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected row id. */
  readonly selectedId?: string
  /** Matter translator. */
  readonly t: Translate
}

function SortIcon({ dir }: { readonly dir?: 'asc' | 'desc' }): ReactNode {
  if (dir === 'asc') return <ArrowUp size={12} aria-hidden="true" />
  if (dir === 'desc') return <ArrowDown size={12} aria-hidden="true" />
  return <ArrowUpDown size={12} aria-hidden="true" />
}

function columnClass(path: string): string {
  if (path === 'title') return css.colTitle ?? ''
  if (path === 'status') return css.colStatus ?? ''
  if (path === 'id') return clsx(css.colId, css.colSecondary)
  return clsx(css.colField, css.colSecondary)
}

function renderCell(
  row: TableRowViewModel,
  column: TableColumnViewModel,
  onOpenItem: (id: string) => void,
  t: Translate,
): ReactNode {
  if (column.path === 'title') {
    return (
      <button
        type="button"
        className={css.titleButton}
        data-matter-open={row.id}
        onClick={() => { onOpenItem(row.id) }}
      >
        {row.cells.title}
      </button>
    )
  }
  if (column.path === 'status') {
    const raw = row.cells.status ?? ''
    const status = isItemStatus(raw) ? raw : undefined
    return (
      <span className={css.statusCell}>
        <StateDot state={status === undefined ? 'idle' : statusDotState(status)} size={8} />
        <span>{status === undefined ? raw : statusLabel(t, status)}</span>
      </span>
    )
  }
  const rawValue = row.cells[column.path] ?? ''
  if (rawValue === '') return <span className={css.placeholder}>{t('field.empty')}</span>
  if (column.path === 'id') return <span className={css.cellText}>{formatItemNumber(rawValue)}</span>
  if (column.path === 'updatedAt' || column.path === 'createdAt') {
    const timestamp = Number(rawValue)
    if (Number.isFinite(timestamp)) {
      return <span className={css.cellText}>{formatShortDate(timestamp)}</span>
    }
  }
  return <span className={css.cellText}>{rawValue}</span>
}

/**
 * Render the sortable table view.
 * @param props - items, descriptors, view state, callbacks, and translator.
 * @returns the table element inside its horizontal scroll wrapper.
 */
export function TableView({
  items,
  descriptors,
  viewState,
  onSortChange,
  onOpenItem,
  selectedId,
  t,
}: TableViewProps): ReactNode {
  const model = toTableViewModel(items, descriptors, {
    properties: viewState.properties,
    sort: viewState.sort,
  })
  const available = new Set(toAvailableTableColumns(items, descriptors).map(column => column.path))
  const columns = model.columns.filter(column => available.has(column.path))

  return (
    <div className={css.root} data-matter-view="table">
      <div className={css.scroll}>
        <table
          className={clsx(css.table, viewState.compact && css.tableCompact)}
          data-density={viewState.compact ? 'compact' : 'normal'}
          aria-label={t('view.table')}
        >
          <thead>
            <tr>
              {columns.map(column => {
                const label = fieldLabel(t, column.path, column.label)
                const ariaSort = column.sortDir === 'asc'
                  ? 'ascending'
                  : column.sortDir === 'desc' ? 'descending' : 'none'
                return (
                  <th
                    key={column.path}
                    scope="col"
                    className={clsx(css.headCell, columnClass(column.path))}
                    data-matter-column={column.path}
                    aria-sort={ariaSort}
                  >
                    <button
                      type="button"
                      className={css.sortButton}
                      aria-label={t('table.sort_by', { column: label })}
                      onClick={() => { onSortChange(column.path) }}
                    >
                      <span>{label}</span>
                      <span className={css.sortIcon}><SortIcon dir={column.sortDir} /></span>
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {model.rows.map(row => (
              <tr
                key={row.id}
                className={css.row}
                data-matter-row={row.id}
                data-selected={selectedId === row.id ? 'true' : 'false'}
              >
                {columns.map(column => (
                  <td
                    key={column.path}
                    className={clsx(css.rowCell, columnClass(column.path))}
                  >
                    {renderCell(row, column, onOpenItem, t)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
