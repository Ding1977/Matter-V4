/**
 * Pure card grid projection. Derives each card's title, status, and ordered
 * field rows from the visible properties and capability descriptors, caps the
 * fields at six non-title/status paths, summarizes schedule, dependency, and
 * milestone values, and optionally groups cards by status or a capability
 * field. Zero React or DOM dependency.
 */
import type {
  CapabilityDescriptor,
  Item,
  ItemStatus,
  ViewGroupBy,
} from '../contract/index.ts'
import { buildDependencyGraph, type DependencyGraph } from './progress-views.ts'
import {
  formatFieldValue,
  groupItems,
  readItemField,
  toAvailableTableColumns,
  toVisibleTableColumns,
} from './view-state.ts'

/** Maximum non-title/status fields rendered on one card. */
export const MAX_CARD_FIELDS = 6

/** One formatted property row on a card. */
export interface CardField {
  /** Field path, for example `schedule.start` or `id`. */
  readonly path: string
  /** Display label from descriptors or the raw path. */
  readonly label: string
  /** Formatted value string. */
  readonly value: string
}

/** One projected card. */
export interface CardItemViewModel {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** Visible property rows in display order. */
  readonly fields: readonly CardField[]
}

/** One card group. */
export interface CardGroup {
  /** Stable group key. */
  readonly key: string
  /** Raw group label value. */
  readonly label: string
  /** Cards in display order. */
  readonly cards: readonly CardItemViewModel[]
}

/** Options for {@link toCardViewModel}. */
export interface CardViewModelOptions {
  /** Visible property paths; omitted uses built-ins plus attached capability fields. */
  readonly properties?: readonly string[]
  /** Group cards by status or a capability field; omitted or `none` skips groups. */
  readonly groupBy?: ViewGroupBy
  /** Include empty status or descriptor enum groups when grouping. */
  readonly includeEmptyGroups?: boolean
  /** Formatter for the `dependency.blockedBy` summary; defaults to an English fallback. */
  readonly formatBlockedSummary?: (blocked: number, blocking: number) => string
}

/** Projected cards and optional groups. */
export interface CardViewModel {
  /** Cards in input order. */
  readonly cards: readonly CardItemViewModel[]
  /** Groups in display order; present only when grouped. */
  readonly groups?: readonly CardGroup[]
}

function formatCardTimestamp(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${month}-${day}`
}

function cardFieldValue(
  item: Item,
  path: string,
  graph: DependencyGraph,
  formatBlockedSummary: (blocked: number, blocking: number) => string,
): string {
  if (path === 'updatedAt' || path === 'createdAt') {
    return formatCardTimestamp(readItemField(item, path))
  }
  if (path === 'dependency.blockedBy') {
    const blocked = graph.blockedBy[item.id].length
    const blocking = graph.blocking[item.id].length
    return formatBlockedSummary(blocked, blocking)
  }
  if (path === 'schedule.start') {
    const start = formatFieldValue(readItemField(item, 'schedule.start'))
    const end = formatFieldValue(readItemField(item, 'schedule.end'))
    if (start !== '' && end !== '') return `${start} → ${end}`
    if (start !== '') return start
    return end
  }
  if (path === 'milestone.targetDate') {
    const date = formatFieldValue(readItemField(item, 'milestone.targetDate'))
    const title = formatFieldValue(readItemField(item, 'milestone.title'))
    if (title !== '' && date !== '') return `${title} · ${date}`
    if (date !== '') return date
    return title
  }
  return formatFieldValue(readItemField(item, path))
}

/**
 * Project Items to cards with descriptor-derived property rows and optional
 * grouping. Title and status are always separate card fields; the first six
 * other visible properties become formatted field rows.
 * @param items - Items in the current view.
 * @param descriptors - Capability descriptors used for labels and groups.
 * @param options - Visible properties and grouping options.
 * @returns projected cards and optional groups.
 */
export function toCardViewModel(
  items: readonly Item[],
  descriptors: readonly CapabilityDescriptor[],
  options: CardViewModelOptions = {},
): CardViewModel {
  const available = toAvailableTableColumns(items, descriptors)
  const baseColumns = options.properties === undefined
    ? available
    : toVisibleTableColumns(items, descriptors, options.properties)
  const columns = baseColumns
    .filter(column => column.path !== 'title' && column.path !== 'status')
    .slice(0, MAX_CARD_FIELDS)
  const graph = buildDependencyGraph(items)
  const formatBlockedSummary = options.formatBlockedSummary
    ?? ((blocked: number, blocking: number) => `blocked by ${String(blocked)} · blocks ${String(blocking)}`)
  const cards: CardItemViewModel[] = items.map(item => ({
    id: item.id,
    title: item.title,
    status: item.status,
    fields: columns.map(column => ({
      path: column.path,
      label: column.label,
      value: cardFieldValue(item, column.path, graph, formatBlockedSummary),
    })),
  }))
  const groupBy = options.groupBy
  if (groupBy === undefined || groupBy === 'none') return { cards }
  const cardById = new Map<string, CardItemViewModel>()
  for (const card of cards) cardById.set(card.id, card)
  const groups: CardGroup[] = groupItems(items, groupBy, {
    descriptors,
    ...(options.includeEmptyGroups === true ? { includeEmpty: true } : {}),
  }).map(group => ({
    key: group.key,
    label: group.label,
    cards: group.items.map(item => cardById.get(item.id) as CardItemViewModel),
  }))
  return { cards, groups }
}
