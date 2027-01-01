/**
 * Pure view-state transitions and projections shared by all seven Item views:
 * state transitions, persisted-state parsing, query pushdown, search and
 * filter matching, client-side sorting, grouping, and descriptor-driven table
 * columns. Zero React or DOM dependency; persistence uses an injected minimal
 * storage surface with an in-memory fallback.
 */
import { ITEM_STATUSES } from '../contract/index.ts'
import type {
  CapabilityDescriptor,
  FieldPredicate,
  Item,
  ItemQuery,
  ItemStatus,
  ListPropertyId,
  MatterViewKind,
  MatterViewState,
  OrderKey,
  PredicateOp,
  ViewFilter,
  ViewFilterLogic,
  ViewGroupBy,
} from '../contract/index.ts'

/** All Item view kinds in display order. */
export const ITEM_VIEW_KINDS: readonly MatterViewKind[] = [
  'list',
  'table',
  'board',
  'progress',
  'calendar',
  'card',
  'map',
]

/** Filter combinators in display order. */
export const VIEW_FILTER_LOGICS: readonly ViewFilterLogic[] = ['and', 'or']

/** Predicate operators accepted by the FilterPanel and kernel `where`. */
export const PREDICATE_OPS: readonly PredicateOp[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains']

/** Item lifecycle statuses in board and grouped-list order. */
export const STATUS_GROUP_ORDER: readonly ItemStatus[] = ITEM_STATUSES

/** Built-in table and property paths in display order. */
export const BUILTIN_FIELD_PATHS: readonly string[] = ['title', 'status', 'id', 'updatedAt']

/** List row metadata ids in fixed display order. */
export const LIST_PROPERTY_ORDER: readonly ListPropertyId[] = [
  'assignee',
  'schedule',
  'progress',
  'updatedAt',
  'createdAt',
]

/** Default visible list row metadata ids. */
export const DEFAULT_LIST_PROPERTIES: readonly ListPropertyId[] = [
  'assignee',
  'schedule',
  'progress',
  'updatedAt',
]

/** localStorage key for the persisted client view state. */
export const MATTER_VIEW_STATE_STORAGE_KEY = 'matter.view.v2'

/** Default visible properties before any local state is loaded. */
export const DEFAULT_VIEW_PROPERTIES: readonly string[] = [...BUILTIN_FIELD_PATHS]

/** Minimal storage surface used to persist view state, for example `window.localStorage`. */
export interface ViewStateStorage {
  /** Read one raw value, or null when missing. */
  getItem(key: string): string | null
  /** Write one raw value. */
  setItem(key: string, value: string): void
}

const memoryValues = new Map<string, string>()

const memoryStorage: ViewStateStorage = {
  getItem: key => memoryValues.get(key) ?? null,
  setItem: (key, value) => {
    memoryValues.set(key, value)
  },
}

const SORT_DIRECTIONS: readonly ('asc' | 'desc')[] = ['asc', 'desc']
const BUILT_IN_PATHS = new Set(['id', 'title', 'status', 'rev', 'createdAt', 'updatedAt'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : undefined
}

function isGroupBy(value: unknown): value is ViewGroupBy {
  if (value === 'none' || value === 'status') return true
  if (typeof value !== 'string') return false
  const dot = value.indexOf('.')
  return dot > 0 && dot < value.length - 1
}

function parseSort(value: unknown, fallback: OrderKey): OrderKey {
  if (!isRecord(value)) return fallback
  const path = value.path
  const dir = oneOf(SORT_DIRECTIONS, value.dir)
  if (typeof path !== 'string' || path.length === 0 || dir === undefined) return fallback
  return { path, dir }
}

function parseCondition(value: unknown): FieldPredicate | undefined {
  if (!isRecord(value)) return undefined
  const path = value.path
  const op = oneOf(PREDICATE_OPS, value.op)
  if (typeof path !== 'string' || path.length === 0 || op === undefined) return undefined
  return { path, op, value: value.value }
}

function parseFilter(value: unknown, fallback: ViewFilter): ViewFilter {
  if (!isRecord(value)) return fallback
  const logic = oneOf(VIEW_FILTER_LOGICS, value.logic) ?? fallback.logic
  if (!Array.isArray(value.conditions)) return { logic, conditions: [] }
  const conditions: FieldPredicate[] = []
  for (const entry of value.conditions) {
    const condition = parseCondition(entry)
    if (condition !== undefined) conditions.push(condition)
  }
  return { logic, conditions }
}

function parseProperties(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string')
}

function parseListProperties(value: unknown): ListPropertyId[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: ListPropertyId[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    if (!(LIST_PROPERTY_ORDER as readonly string[]).includes(entry)) continue
    const id = entry as ListPropertyId
    if (!result.includes(id)) result.push(id)
  }
  return result
}

function parseCollapsedGroups(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/**
 * Create a fresh default view state: list view grouped by status, sorted by
 * newest first, no filter or search, all built-in properties visible.
 */
export function createDefaultViewState(): MatterViewState {
  return {
    view: 'list',
    groupBy: 'status',
    sort: { path: 'createdAt', dir: 'desc' },
    filter: { logic: 'and', conditions: [] },
    query: '',
    properties: [...DEFAULT_VIEW_PROPERTIES],
    listProperties: [...DEFAULT_LIST_PROPERTIES],
    showEmptyGroups: false,
    collapsedGroups: [],
    compact: false,
  }
}

/** Default view state shared as the fallback value; never mutated. */
export const DEFAULT_VIEW_STATE: MatterViewState = createDefaultViewState()

/**
 * Parse a persisted view-state JSON string, falling back per field to defaults
 * when the value is missing or malformed.
 */
export function parseViewState(raw: string | null): MatterViewState {
  const fallback = createDefaultViewState()
  if (raw === null) return fallback
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (_error) {
    // Malformed persisted state falls back silently to defaults.
    return fallback
  }
  if (!isRecord(parsed)) return fallback
  const view = oneOf(ITEM_VIEW_KINDS, parsed.view) ?? fallback.view
  const groupBy = isGroupBy(parsed.groupBy) ? parsed.groupBy : fallback.groupBy
  const sort = parseSort(parsed.sort, fallback.sort)
  const filter = parseFilter(parsed.filter, fallback.filter)
  const query = typeof parsed.query === 'string' ? parsed.query : fallback.query
  const properties = parseProperties(parsed.properties) ?? fallback.properties
  const listProperties = parseListProperties(parsed.listProperties) ?? fallback.listProperties
  const showEmptyGroups = typeof parsed.showEmptyGroups === 'boolean'
    ? parsed.showEmptyGroups
    : fallback.showEmptyGroups
  const collapsedGroups = parseCollapsedGroups(parsed.collapsedGroups) ?? fallback.collapsedGroups
  const compact = typeof parsed.compact === 'boolean' ? parsed.compact : fallback.compact
  return {
    view,
    groupBy,
    sort,
    filter,
    query,
    properties,
    listProperties,
    showEmptyGroups,
    collapsedGroups,
    compact,
  }
}

/**
 * Load the persisted view state; storage read failures and malformed values
 * fall back silently to a default state.
 */
export function loadViewState(storage: ViewStateStorage = memoryStorage): MatterViewState {
  let raw: string | null
  try {
    raw = storage.getItem(MATTER_VIEW_STATE_STORAGE_KEY)
  } catch (_error) {
    // Storage access can throw under restricted embedding contexts.
    return createDefaultViewState()
  }
  return parseViewState(raw)
}

/**
 * Persist view state as JSON; write failures are swallowed so the in-memory
 * view state keeps working.
 */
export function saveViewState(state: MatterViewState, storage: ViewStateStorage = memoryStorage): void {
  try {
    storage.setItem(MATTER_VIEW_STATE_STORAGE_KEY, JSON.stringify(state))
  } catch (_error) {
    // Persistence is best-effort; callers keep the in-memory state.
  }
}

/** Switch the active view; no other field changes and the same query result is reused. */
export function switchView(state: MatterViewState, view: MatterViewKind): MatterViewState {
  return { ...state, view }
}

/** Change the grouping key used by the list and embedded views. */
export function setGroupBy(state: MatterViewState, groupBy: ViewGroupBy): MatterViewState {
  return { ...state, groupBy }
}

/** Set the primary sort key. */
export function setSort(state: MatterViewState, sort: OrderKey): MatterViewState {
  return { ...state, sort }
}

/** Flip the current sort direction between ascending and descending. */
export function toggleSortDir(state: MatterViewState): MatterViewState {
  return { ...state, sort: { path: state.sort.path, dir: state.sort.dir === 'asc' ? 'desc' : 'asc' } }
}

/** Replace the search text. */
export function setSearchQuery(state: MatterViewState, query: string): MatterViewState {
  return { ...state, query }
}

/** Toggle compact row density. */
export function setCompact(state: MatterViewState, compact: boolean): MatterViewState {
  return { ...state, compact }
}

/** Show or hide one list row metadata id. */
export function toggleListProperty(state: MatterViewState, id: ListPropertyId): MatterViewState {
  const next = state.listProperties.includes(id)
    ? state.listProperties.filter(entry => entry !== id)
    : [...state.listProperties, id]
  const selected = new Set(next)
  return { ...state, listProperties: LIST_PROPERTY_ORDER.filter(entry => selected.has(entry)) }
}

/** Replace visible list row metadata ids, keeping known ids in fixed order. */
export function setListProperties(
  state: MatterViewState,
  listProperties: readonly ListPropertyId[],
): MatterViewState {
  const selected = new Set(listProperties)
  return { ...state, listProperties: LIST_PROPERTY_ORDER.filter(id => selected.has(id)) }
}

/** Show or hide empty status and enum groups. */
export function setShowEmptyGroups(state: MatterViewState, showEmptyGroups: boolean): MatterViewState {
  return { ...state, showEmptyGroups }
}

/** Build the persisted collapse key for one group. */
export function collapsedGroupKey(groupBy: ViewGroupBy, key: string): string {
  return `${groupBy}:${key}`
}

/** Toggle one collapsed group under the current grouping namespace. */
export function toggleCollapsedGroup(state: MatterViewState, key: string): MatterViewState {
  return toggleCollapsedGroupKey(state, state.groupBy, key)
}

/** Toggle one collapsed group under an explicit grouping namespace. */
export function toggleCollapsedGroupKey(
  state: MatterViewState,
  groupBy: ViewGroupBy,
  key: string,
): MatterViewState {
  const fullKey = collapsedGroupKey(groupBy, key)
  if (state.collapsedGroups.includes(fullKey)) {
    return { ...state, collapsedGroups: state.collapsedGroups.filter(entry => entry !== fullKey) }
  }
  return { ...state, collapsedGroups: [...state.collapsedGroups, fullKey] }
}

/** Replace visible property paths. */
export function setProperties(state: MatterViewState, properties: readonly string[]): MatterViewState {
  return { ...state, properties: [...properties] }
}

/** Show or hide one property path, appending newly visible paths at the end. */
export function toggleProperty(state: MatterViewState, path: string): MatterViewState {
  if (state.properties.includes(path)) {
    return { ...state, properties: state.properties.filter(entry => entry !== path) }
  }
  return { ...state, properties: [...state.properties, path] }
}

/** Set how filter conditions combine. */
export function setFilterLogic(state: MatterViewState, logic: ViewFilterLogic): MatterViewState {
  return { ...state, filter: { ...state.filter, logic } }
}

/** Append one filter condition row. */
export function addFilterCondition(state: MatterViewState, condition: FieldPredicate): MatterViewState {
  return { ...state, filter: { ...state.filter, conditions: [...state.filter.conditions, condition] } }
}

/** Patch one condition row by index; out-of-range indexes return the state unchanged. */
export function updateFilterCondition(
  state: MatterViewState,
  index: number,
  patch: Partial<FieldPredicate>,
): MatterViewState {
  if (index < 0 || index >= state.filter.conditions.length) return state
  return {
    ...state,
    filter: {
      ...state.filter,
      conditions: state.filter.conditions.map((condition, position) =>
        position === index ? { ...condition, ...patch } : condition),
    },
  }
}

/** Remove one condition row by index; out-of-range indexes return the state unchanged. */
export function removeFilterCondition(state: MatterViewState, index: number): MatterViewState {
  if (index < 0 || index >= state.filter.conditions.length) return state
  return {
    ...state,
    filter: {
      ...state.filter,
      conditions: state.filter.conditions.filter((_condition, position) => position !== index),
    },
  }
}

/** Clear all filter conditions while keeping the chosen combinator. */
export function clearFilter(state: MatterViewState): MatterViewState {
  return { ...state, filter: { ...state.filter, conditions: [] } }
}

/**
 * Reset display settings (grouping, sort, properties, density) while keeping
 * the active view, filter, and search text.
 */
export function resetDisplay(state: MatterViewState): MatterViewState {
  const defaults = createDefaultViewState()
  return {
    ...state,
    groupBy: defaults.groupBy,
    sort: defaults.sort,
    properties: defaults.properties,
    listProperties: defaults.listProperties,
    showEmptyGroups: defaults.showEmptyGroups,
    collapsedGroups: defaults.collapsedGroups,
    compact: defaults.compact,
  }
}

/** Options passed through to `list` from the view state. */
export interface ViewStateQueryOptions {
  /** Cursor from the previous page's `next`. */
  readonly cursor?: string
  /** Page size, 1–500. */
  readonly limit?: number
}

/**
 * Convert view state to an `ItemQuery` pushdown: AND conditions become
 * `where`, OR conditions stay client-side, and the sort key becomes `orderBy`.
 */
export function toItemQuery(state: MatterViewState, options: ViewStateQueryOptions = {}): ItemQuery {
  const where = state.filter.logic === 'and' && state.filter.conditions.length > 0
    ? { where: [...state.filter.conditions] }
    : {}
  return {
    ...where,
    orderBy: [state.sort],
    include: ['progress'],
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  }
}

/**
 * Read a built-in path or `<capabilityId>.<field>` value from one Item.
 * Unknown paths without a dot return undefined.
 */
export function readItemField(item: Item, path: string): unknown {
  if (BUILT_IN_PATHS.has(path)) {
    switch (path) {
      case 'id':
        return item.id
      case 'title':
        return item.title
      case 'status':
        return item.status
      case 'rev':
        return item.rev
      case 'createdAt':
        return item.createdAt
      default:
        return item.updatedAt
    }
  }
  const dot = path.indexOf('.')
  if (dot === -1) return undefined
  return item.fields[path.slice(0, dot)]?.[path.slice(dot + 1)]
}

function matchesPredicate(actual: unknown, op: PredicateOp, expected: unknown): boolean {
  if (op === 'eq') return actual === expected
  if (op === 'ne') return actual !== expected
  if (op === 'in') return Array.isArray(expected) && expected.includes(actual)
  if (op === 'contains') {
    if (Array.isArray(actual)) return actual.includes(expected)
    if (typeof actual === 'string') return typeof expected === 'string' && actual.includes(expected)
    return false
  }
  if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
    if (typeof actual === 'number' && typeof expected === 'number') {
      if (op === 'gt') return actual > expected
      if (op === 'gte') return actual >= expected
      if (op === 'lt') return actual < expected
      return actual <= expected
    }
    if (typeof actual === 'string' && typeof expected === 'string') {
      if (op === 'gt') return actual > expected
      if (op === 'gte') return actual >= expected
      if (op === 'lt') return actual < expected
      return actual <= expected
    }
    return false
  }
  return false
}

/** Evaluate one field predicate against an Item. */
export function matchesFieldPredicate(item: Item, condition: FieldPredicate): boolean {
  return matchesPredicate(readItemField(item, condition.path), condition.op, condition.value)
}

/** Evaluate one ViewFilter against an Item; empty conditions always match. */
export function matchesFilter(item: Item, filter: ViewFilter): boolean {
  if (filter.conditions.length === 0) return true
  const evaluate = (condition: FieldPredicate): boolean => matchesFieldPredicate(item, condition)
  return filter.logic === 'or'
    ? filter.conditions.some(evaluate)
    : filter.conditions.every(evaluate)
}

/** Whether an Item title or id contains the search text (case-insensitive, trimmed). */
export function matchesSearch(item: Item, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return true
  return item.title.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle)
}

/**
 * Apply search and filter predicates client-side, preserving input order.
 * Used for OR filters, search, and views over an already fetched page.
 */
export function filterViewItems(
  items: readonly Item[],
  state: Pick<MatterViewState, 'filter' | 'query'>,
): Item[] {
  return items.filter(item => matchesSearch(item, state.query) && matchesFilter(item, state.filter))
}

type SortValue = number | string | boolean | null | undefined

function comparePresent(left: SortValue, right: SortValue): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  const a = left as never
  const b = right as never
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function compareSortValues(left: SortValue, right: SortValue, dir: 'asc' | 'desc'): number {
  const leftMissing = left === undefined || left === null
  const rightMissing = right === undefined || right === null
  if (leftMissing && rightMissing) return 0
  if (leftMissing) return 1
  if (rightMissing) return -1
  const order = comparePresent(left, right)
  return dir === 'desc' ? -order : order
}

/** Sort Items client-side by one OrderKey, mirroring kernel ordering (missing last, id tiebreak). */
export function sortItems(items: readonly Item[], sort: OrderKey): Item[] {
  return [...items].sort((left, right) => {
    const order = compareSortValues(
      readItemField(left, sort.path) as SortValue,
      readItemField(right, sort.path) as SortValue,
      sort.dir,
    )
    if (order !== 0) return order
    if (left.id < right.id) return -1
    if (left.id > right.id) return 1
    return 0
  })
}

/** Stringify a field value for table cells and group labels; missing becomes empty. */
export function formatFieldValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(formatFieldValue).join(', ')
  return JSON.stringify(value)
}

/** One group produced by {@link groupItems}. */
export interface ItemGroup {
  /** Stable group key; `all` for the ungrouped pseudo-group. */
  readonly key: string
  /** Raw group value for display or localization; empty for ungrouped or missing. */
  readonly label: string
  /** Items in the group, preserving input order. */
  readonly items: readonly Item[]
}

/** Options for {@link groupItems}. */
export interface GroupItemsOptions {
  /** Include empty status columns or descriptor enum values when true. */
  readonly includeEmpty?: boolean
  /** Capability descriptors used to seed empty enum groups. */
  readonly descriptors?: readonly CapabilityDescriptor[]
}

/**
 * Group Items by `none` (one `all` group), `status` (fixed lifecycle order),
 * or a capability field value. Empty status and enum groups appear only when
 * `includeEmpty` is true.
 */
export function groupItems(
  items: readonly Item[],
  groupBy: ViewGroupBy,
  options: GroupItemsOptions = {},
): ItemGroup[] {
  if (groupBy === 'none') return [{ key: 'all', label: '', items: [...items] }]
  if (groupBy === 'status') {
    const groups: ItemGroup[] = []
    for (const status of STATUS_GROUP_ORDER) {
      const matching = items.filter(item => item.status === status)
      if (matching.length === 0 && options.includeEmpty !== true) continue
      groups.push({ key: status, label: status, items: matching })
    }
    return groups
  }
  const groups = new Map<string, Item[]>()
  if (options.includeEmpty === true) {
    const dot = groupBy.indexOf('.')
    const capabilityId = groupBy.slice(0, dot)
    const field = groupBy.slice(dot + 1)
    for (const descriptor of options.descriptors ?? []) {
      if (descriptor.id !== capabilityId) continue
      const values = descriptor.fields[field]?.enum
      if (values === undefined) continue
      for (const value of values) groups.set(value, [])
    }
  }
  for (const item of items) {
    const key = formatFieldValue(readItemField(item, groupBy))
    const existing = groups.get(key)
    if (existing === undefined) groups.set(key, [item])
    else existing.push(item)
  }
  return [...groups.entries()].map(([key, groupItems]) => ({ key, label: key, items: groupItems }))
}

/** One table column derived from built-in paths and capability descriptors. */
export interface TableColumnModel {
  /** Field path, for example `title` or `acceptance.criteria`. */
  readonly path: string
  /** Label; capability columns read `<descriptor label> · <field>`. */
  readonly label: string
}

/** List all table columns: built-in paths plus fields of attached capabilities. */
export function toAvailableTableColumns(
  items: readonly Item[],
  descriptors: readonly CapabilityDescriptor[],
): TableColumnModel[] {
  const attached = new Set<string>()
  for (const item of items) {
    for (const capabilityId of item.capabilities) attached.add(capabilityId)
  }
  const columns: TableColumnModel[] = BUILTIN_FIELD_PATHS.map(path => ({ path, label: path }))
  for (const descriptor of descriptors) {
    if (!attached.has(descriptor.id)) continue
    for (const field of Object.keys(descriptor.fields)) {
      columns.push({ path: `${descriptor.id}.${field}`, label: `${descriptor.label} · ${field}` })
    }
  }
  return columns
}

/**
 * Select visible table columns in `properties` order; unknown paths keep the
 * raw path as their label so their values still render as plain text.
 */
export function toVisibleTableColumns(
  items: readonly Item[],
  descriptors: readonly CapabilityDescriptor[],
  properties: readonly string[],
): TableColumnModel[] {
  const available = new Map(toAvailableTableColumns(items, descriptors).map(column => [column.path, column]))
  return properties.map(path => available.get(path) ?? { path, label: path })
}
