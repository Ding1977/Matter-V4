/**
 * Pure view-model projections for the list, table, and board views. These
 * helpers contain no React or DOM dependency so they can run in tests and
 * later feed slot components.
 */
import { ITEM_STATUSES } from '../contract/index.ts'
import type {
  CapabilityDescriptor,
  Item,
  ItemStatus,
  ItemView,
  ListPropertyId,
  OrderKey,
  PriorityLevel,
  ViewGroupBy,
} from '../contract/index.ts'
import {
  DEFAULT_LIST_PROPERTIES,
  LIST_PROPERTY_ORDER,
  PRIORITY_LEVEL_ORDER,
  formatFieldValue,
  groupItems,
  readItemField,
  toAvailableTableColumns,
  toVisibleTableColumns,
} from './view-state.ts'

const BOARD_STATUSES: readonly ItemStatus[] = ITEM_STATUSES

/** Color tokens for the seven status glyphs. */
export const STATUS_GLYPH_COLOR: Readonly<Record<ItemStatus, string>> = {
  backlog: 'var(--dsw-alias-label-secondary)',
  todo: 'var(--dsw-alias-state-done-primary)',
  in_progress: 'var(--dsw-alias-state-business-primary)',
  in_review: 'var(--dsw-alias-state-warn-primary)',
  done: 'var(--dsw-alias-state-success-primary)',
  canceled: 'var(--dsw-alias-state-error-primary)',
  duplicate: 'var(--dsw-alias-label-tertiary)',
}

/** Color tokens for the five priority glyphs. */
export const PRIORITY_GLYPH_COLOR: Readonly<Record<PriorityLevel, string>> = {
  none: 'var(--dsw-alias-label-tertiary)',
  low: 'var(--dsw-alias-label-secondary)',
  medium: 'var(--dsw-alias-state-business-primary)',
  high: 'var(--dsw-alias-state-warn-primary)',
  urgent: 'var(--dsw-alias-state-error-primary)',
}

/** One row in the list view. */
export interface ListRowViewModel {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** Item priority level; defaults to `none` when the capability is absent. */
  readonly priority: PriorityLevel
  /** Raw assignee Bot id when visible and assigned. */
  readonly assignee?: string
  /** Formatted schedule range `MM-DD – MM-DD` when visible and scheduled. */
  readonly schedule?: string
  /** Formatted progress `done/total` when visible and computable. */
  readonly progress?: string
  /** Last update timestamp when visible. */
  readonly updatedAt?: number
  /** Creation timestamp when visible. */
  readonly createdAt?: number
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
  /** Visible trailing metadata ids in fixed order; defaults to the list defaults. */
  readonly listProperties?: readonly ListPropertyId[]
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

function shortMonthDay(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${month}-${day}`
}

/**
 * Read one item's priority level, falling back to `none` for absent or unknown values.
 * @param item - Item to inspect.
 * @returns the priority level.
 */
export function readPriority(item: Item): PriorityLevel {
  const raw = item.fields.priority?.level
  return typeof raw === 'string' && (PRIORITY_LEVEL_ORDER as readonly string[]).includes(raw)
    ? raw as PriorityLevel
    : 'none'
}

function readAssignee(item: Item): string | undefined {
  const value = item.fields.assignment?.assignee
  return typeof value === 'string' && value !== '' ? value : undefined
}

function scheduleMonthDay(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '') return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return shortMonthDay(date.getTime())
}

function readSchedule(item: Item): string | undefined {
  const start = scheduleMonthDay(item.fields.schedule?.start)
  const end = scheduleMonthDay(item.fields.schedule?.end)
  if (start === undefined && end === undefined) return undefined
  if (start === undefined) return end
  if (end === undefined) return start
  return `${start} – ${end}`
}

function readProgress(item: ItemView): string | undefined {
  const raw = item.derived?.progress
  if (typeof raw !== 'object' || raw === null) return undefined
  const done = (raw as Record<string, unknown>).done
  const total = (raw as Record<string, unknown>).total
  if (typeof done !== 'number' || typeof total !== 'number' || total === 0) return undefined
  return `${String(done)}/${String(total)}`
}

/**
 * Read one list row metadata value as display text: raw assignee id, schedule
 * `MM-DD – MM-DD` in UTC, progress `done/total`, or `MM-DD` timestamp.
 */
export function readListProperty(item: ItemView, property: ListPropertyId): string | undefined {
  if (property === 'assignee') return readAssignee(item)
  if (property === 'schedule') return readSchedule(item)
  if (property === 'progress') return readProgress(item)
  if (property === 'updatedAt') return shortMonthDay(item.updatedAt)
  return shortMonthDay(item.createdAt)
}

function listRowOf(item: ItemView, properties: readonly ListPropertyId[]): ListRowViewModel {
  const row: {
    id: string
    title: string
    status: ItemStatus
    priority: PriorityLevel
    assignee?: string
    schedule?: string
    progress?: string
    updatedAt?: number
    createdAt?: number
  } = { id: item.id, title: item.title, status: item.status, priority: readPriority(item) }
  for (const property of LIST_PROPERTY_ORDER) {
    if (!properties.includes(property)) continue
    if (property === 'updatedAt') row.updatedAt = item.updatedAt
    else if (property === 'createdAt') row.createdAt = item.createdAt
    else {
      const value = readListProperty(item, property)
      if (value !== undefined) row[property] = value
    }
  }
  return row
}

/**
 * Project Items to list view rows, optionally including row metadata and
 * grouping by status or a capability field.
 */
export function toListViewModel(
  items: readonly ItemView[],
  options: ListViewModelOptions = {},
): ListViewModel {
  const properties = options.listProperties ?? DEFAULT_LIST_PROPERTIES
  const rows = items.map(item => listRowOf(item, properties))
  const groupBy = options.groupBy
  if (groupBy === undefined || groupBy === 'none') return { rows }
  const groups = groupItems(items, groupBy, {
    ...(options.includeEmptyGroups === undefined ? {} : { includeEmpty: options.includeEmptyGroups }),
    ...(options.descriptors === undefined ? {} : { descriptors: options.descriptors }),
  }).map(group => ({
    key: group.key,
    label: group.label,
    rows: group.items.map(item => listRowOf(item as ItemView, properties)),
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
