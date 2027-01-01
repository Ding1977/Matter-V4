/**
 * Pure view-model projections for the list, table, and board views. These
 * helpers contain no React or DOM dependency so they can run in tests and
 * later feed slot components.
 */
import { ITEM_STATUSES } from '../contract/index.ts'
import type { CapabilityDescriptor, Item, ItemStatus, OrderKey, ViewGroupBy } from '../contract/index.ts'
import {
  formatFieldValue,
  groupItems,
  readItemField,
  toAvailableTableColumns,
  toVisibleTableColumns,
} from './view-state.ts'

const BOARD_STATUSES: readonly ItemStatus[] = ITEM_STATUSES

/** One row in the list view. */
export interface ListRowViewModel {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** Last update time, present when `includeUpdatedAt` is true. */
  readonly updatedAt?: number
}

/** One group of list rows. */
export interface ListGroupViewModel {
  /** Group key: status value or stringified capability field value. */
  readonly key: string
  /** Raw group value for display or localization. */
  readonly label: string
  /** Rows in the group, preserving input order. */
  readonly rows: ListRowViewModel[]
}

/** Projected list view rows and optional groups. */
export interface ListViewModel {
  /** Flat rows in input order. */
  readonly rows: ListRowViewModel[]
  /** Groups in display order; present when `groupBy` is neither omitted nor `none`. */
  readonly groups?: ListGroupViewModel[]
}

/** Options for {@link toListViewModel}. */
export interface ListViewModelOptions {
  /** Include `updatedAt` on each row for row metadata. */
  readonly includeUpdatedAt?: boolean
  /** Group rows by status or a capability field; `none` or omitted keeps a flat list. */
  readonly groupBy?: ViewGroupBy
  /** Include empty status columns or descriptor enum values when grouping. */
  readonly includeEmptyGroups?: boolean
  /** Capability descriptors used to seed empty enum groups. */
  readonly descriptors?: readonly CapabilityDescriptor[]
}

/** One table column. */
export interface TableColumnViewModel {
  /** Field path, for example `title` or `acceptance.criteria`. */
  readonly path: string
  /** Label; capability columns read `<descriptor label> · <field>`. */
  readonly label: string
  /** Sort direction when this column is the active sort key. */
  readonly sortDir?: 'asc' | 'desc'
}

/** One table row with stringified cells keyed by column path. */
export interface TableRowViewModel {
  /** Item id. */
  readonly id: string
  /** Cell text keyed by column path; missing values are empty strings. */
  readonly cells: Record<string, string>
}

/** Projected table view columns and rows. */
export interface TableViewModel {
  /** Columns in display order. */
  readonly columns: TableColumnViewModel[]
  /** Rows in input order. */
  readonly rows: TableRowViewModel[]
}

/** Options for {@link toTableViewModel}. */
export interface TableViewModelOptions {
  /** Visible field paths in order; omitted keeps `title`/`status` plus attached capability fields. */
  readonly properties?: readonly string[]
  /** Active sort key; the matching column carries `sortDir`. */
  readonly sort?: OrderKey
}

function listRowOf(item: Item, includeUpdatedAt: boolean): ListRowViewModel {
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    ...(includeUpdatedAt ? { updatedAt: item.updatedAt } : {}),
  }
}

/**
 * Project Items to list view rows, optionally including row metadata and
 * grouping by status or a capability field.
 */
export function toListViewModel(
  items: readonly Item[],
  options: ListViewModelOptions = {},
): ListViewModel {
  const includeUpdatedAt = options.includeUpdatedAt === true
  const rows = items.map(item => listRowOf(item, includeUpdatedAt))
  const groupBy = options.groupBy
  if (groupBy === undefined || groupBy === 'none') return { rows }
  const groups = groupItems(items, groupBy, {
    ...(options.includeEmptyGroups === undefined ? {} : { includeEmpty: options.includeEmptyGroups }),
    ...(options.descriptors === undefined ? {} : { descriptors: options.descriptors }),
  }).map(group => ({
    key: group.key,
    label: group.label,
    rows: group.items.map(item => listRowOf(item, includeUpdatedAt)),
  }))
  return { rows, groups }
}

/**
 * Project Items and capability descriptors to table columns and cells.
 * Without options it keeps the legacy `title`/`status` plus attached
 * capability columns; `properties` selects visible columns in order and
 * `sort` marks the matching column with its direction.
 */
export function toTableViewModel(
  items: readonly Item[],
  descriptors: readonly CapabilityDescriptor[],
  options: TableViewModelOptions = {},
): TableViewModel {
  const baseColumns: TableColumnViewModel[] = options.properties !== undefined
    ? toVisibleTableColumns(items, descriptors, options.properties)
    : toAvailableTableColumns(items, descriptors).filter(column => column.path !== 'id' && column.path !== 'updatedAt')
  const sort = options.sort
  const columns = sort === undefined
    ? baseColumns
    : baseColumns.map(column => (column.path === sort.path ? { ...column, sortDir: sort.dir } : column))
  const rows = items.map(item => {
    const cells: Record<string, string> = {
      title: item.title,
      status: item.status,
    }
    for (const column of columns) {
      if (column.path === 'title' || column.path === 'status') continue
      cells[column.path] = formatFieldValue(readItemField(item, column.path))
    }
    return { id: item.id, cells }
  })
  return { columns, rows }
}

/** Group Items into the seven fixed status columns, keeping empty columns. */
export function toBoardViewModel(items: readonly Item[]): {
  status: ItemStatus
  title: string
  items: Item[]
}[] {
  return BOARD_STATUSES.map(status => ({
    status,
    title: status,
    items: items.filter(item => item.status === status),
  }))
}
