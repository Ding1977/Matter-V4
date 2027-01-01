/**
 * Pure view-state transitions and projections shared by all seven Item views:
 * state transitions, persisted-state parsing, query pushdown, search and
 * filter matching, client-side sorting, grouping, and descriptor-driven table
 * columns. Zero React or DOM dependency; persistence uses an injected minimal
 * storage surface with an in-memory fallback.
 */
import { ITEM_STATUSES } from '../contract/index.ts'
import { parseItemNumberQuery } from './item-number.ts'
import type {
  CapabilityDescriptor,
  FieldPredicate,
  Item,
  ItemQuery,
  ItemStatus,
  ListPropertyId,
  MatterSavedView,
  MatterViewKind,
  MatterViewsState,
  MatterViewState,
  OrderKey,
  PredicateOp,
  PriorityLevel,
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

/** Priority levels in vocabulary order. */
export const PRIORITY_LEVEL_ORDER: readonly PriorityLevel[] = [
  'none',
  'low',
  'medium',
  'high',
  'urgent',
]

/** Capability field path carrying the priority level. */
export const PRIORITY_FIELD_PATH = 'priority.level'

/** Id of the built-in saved view, which is always present and cannot be deleted. */
export const BUILTIN_VIEW_ID = 'all'

/** localStorage key for saved views, the active view, and the personal default. */
export const MATTER_VIEWS_STORAGE_KEY = 'matter.views.v1'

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

function parseViewStateValue(parsed: unknown, fallback: MatterViewState): MatterViewState {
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
  return parseViewStateValue(parsed, fallback)
}

/**
 * Create the built-in saved view with default configuration.
 * @param name - localized display name for the built-in view.
 * @returns the built-in view.
 */
export function createDefaultSavedView(name = 'All items'): MatterSavedView {
  return { id: BUILTIN_VIEW_ID, name, builtin: true, ...createDefaultViewState() }
}

/**
 * Create a fresh saved-view store containing only the built-in view.
 * @param name - localized display name for the built-in view.
 * @returns the default view store.
 */
export function createDefaultViewsState(name = 'All items'): MatterViewsState {
  const view = createDefaultSavedView(name)
  return { views: [view], activeId: view.id }
}

function cloneViewState(state: MatterViewState): MatterViewState {
  return {
    view: state.view,
    groupBy: state.groupBy,
    sort: { ...state.sort },
    filter: { ...state.filter, conditions: state.filter.conditions.map(condition => ({ ...condition })) },
    query: state.query,
    properties: [...state.properties],
    listProperties: [...state.listProperties],
    showEmptyGroups: state.showEmptyGroups,
    collapsedGroups: [...state.collapsedGroups],
    compact: state.compact,
  }
}

function parseSavedView(value: unknown): MatterSavedView | undefined {
  if (!isRecord(value)) return undefined
  const id = typeof value.id === 'string' && value.id.trim().length > 0 ? value.id : undefined
  const name = typeof value.name === 'string' && value.name.trim().length > 0 ? value.name.trim() : undefined
  if (id === undefined || name === undefined) return undefined
  const builtin = value.builtin === true || id === BUILTIN_VIEW_ID
  return {
    id,
    name,
    ...(builtin ? { builtin: true } : {}),
    ...parseViewStateValue(value, createDefaultViewState()),
  }
}

/**
 * Parse a persisted saved-view store, normalizing views and selecting the
 * active tab from the personal default, the stored active id, or the built-in view.
 * @param raw - persisted JSON text or null.
 * @param defaultName - localized name used when the built-in view must be restored.
 * @returns a validated view store.
 */
export function parseViewsState(raw: string | null, defaultName = 'All items'): MatterViewsState {
  const fallback = createDefaultViewsState(defaultName)
  if (raw === null) return fallback
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (_error) {
    // Malformed persisted state falls back silently to defaults.
    return fallback
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.views)) return fallback
  const views: MatterSavedView[] = []
  const seen = new Set<string>()
  for (const entry of parsed.views) {
    const view = parseSavedView(entry)
    if (view === undefined || seen.has(view.id)) continue
    seen.add(view.id)
    views.push(view)
  }
  if (views.length === 0) return fallback
  let builtin = views.find(view => view.builtin === true)
  if (builtin === undefined) {
    builtin = createDefaultSavedView(defaultName)
    views.unshift(builtin)
  }
  const builtinId = builtin.id
  const requestedDefault = typeof parsed.defaultViewId === 'string' ? parsed.defaultViewId : undefined
  const defaultViewId = requestedDefault !== undefined && views.some(view => view.id === requestedDefault)
    ? requestedDefault
    : undefined
  const requestedActive = typeof parsed.activeId === 'string' ? parsed.activeId : undefined
  const storedActive = requestedActive !== undefined && views.some(view => view.id === requestedActive)
    ? requestedActive
    : undefined
  const activeId = defaultViewId ?? storedActive ?? builtinId
  return { views, activeId, ...(defaultViewId === undefined ? {} : { defaultViewId }) }
}

/**
 * Load the saved-view store; storage read failures and malformed values fall
 * back silently to the built-in view.
 * @param storage - storage surface; defaults to an in-memory fallback.
 * @param defaultName - localized name used for the built-in view.
 * @returns a validated view store.
 */
export function loadViewsState(
  storage: ViewStateStorage = memoryStorage,
  defaultName = 'All items',
): MatterViewsState {
  let raw: string | null
  try {
    raw = storage.getItem(MATTER_VIEWS_STORAGE_KEY)
  } catch (_error) {
    // Storage access can throw under restricted embedding contexts.
    return createDefaultViewsState(defaultName)
  }
  return parseViewsState(raw, defaultName)
}

/**
 * Persist the saved-view store; write failures are swallowed so the in-memory
 * state keeps working.
 * @param state - current view store.
 * @param storage - storage surface; defaults to an in-memory fallback.
 */
export function saveViewsState(
  state: MatterViewsState,
  storage: ViewStateStorage = memoryStorage,
): void {
  try {
    storage.setItem(MATTER_VIEWS_STORAGE_KEY, JSON.stringify(state))
  } catch (_error) {
    // Persistence is best-effort; callers keep the in-memory state.
  }
}

/**
 * Replace the active view's configuration while keeping its id, name, and builtin flag.
 * @param state - current view store.
 * @param next - next configuration for the active view.
 * @returns the updated store.
 */
export function replaceActiveView(state: MatterViewsState, next: MatterViewState): MatterViewsState {
  return {
    ...state,
    views: state.views.map(view => (view.id === state.activeId
      ? {
          ...cloneViewState(next),
          id: view.id,
          name: view.name,
          ...(view.builtin === true ? { builtin: true } : {}),
        }
      : view)),
  }
}

/**
 * Activate one saved view; unknown ids leave the store unchanged.
 * @param state - current view store.
 * @param id - view id to activate.
 * @returns the updated store.
 */
export function selectSavedView(state: MatterViewsState, id: string): MatterViewsState {
  return state.views.some(view => view.id === id) ? { ...state, activeId: id } : state
}

/**
 * Compute the next unused saved-view id.
 * @param views - existing saved views.
 * @returns a unique `view-<n>` id.
 */
export function nextSavedViewId(views: readonly MatterSavedView[]): string {
  const existing = new Set(views.map(view => view.id))
  let index = 1
  while (existing.has('view-' + String(index))) index += 1
  return 'view-' + String(index)
}

/**
 * Compute the next unused default view name.
 * @param views - existing saved views.
 * @param format - formatter for a 1-based candidate index.
 * @returns a name not used by any existing view.
 */
export function nextViewName(
  views: readonly MatterSavedView[],
  format: (index: number) => string,
): string {
  let index = views.length + 1
  let name = format(index)
  while (views.some(view => view.name === name)) {
    index += 1
    name = format(index)
  }
  return name
}

/**
 * Clone the active view into a new user view and activate it.
 * @param state - current view store.
 * @param name - display name for the new view.
 * @returns the updated store and the created view.
 */
export function addSavedView(
  state: MatterViewsState,
  name: string,
): { readonly state: MatterViewsState; readonly view: MatterSavedView } {
  const active = state.views.find(view => view.id === state.activeId) ?? state.views[0] ?? createDefaultSavedView()
  const view: MatterSavedView = {
    ...cloneViewState(active),
    id: nextSavedViewId(state.views),
    name: name.trim(),
  }
  return { state: { ...state, views: [...state.views, view], activeId: view.id }, view }
}

/**
 * Rename one saved view; blank names are rejected and unknown ids leave the store unchanged.
 * @param state - current view store.
 * @param id - view id to rename.
 * @param name - new display name.
 * @returns the updated store.
 */
export function renameSavedView(state: MatterViewsState, id: string, name: string): MatterViewsState {
  const trimmed = name.trim()
  if (trimmed === '' || !state.views.some(view => view.id === id)) return state
  return {
    ...state,
    views: state.views.map(view => (view.id === id ? { ...view, name: trimmed } : view)),
  }
}

/**
 * Delete one user view; the built-in view and the last remaining view are kept.
 * @param state - current view store.
 * @param id - view id to delete.
 * @returns the updated store.
 */
export function deleteSavedView(state: MatterViewsState, id: string): MatterViewsState {
  if (state.views.length <= 1) return state
  const target = state.views.find(view => view.id === id)
  if (target === undefined || target.builtin === true) return state
  const views = state.views.filter(view => view.id !== id)
  const fallbackId = ((views.find(view => view.builtin === true) ?? views[0]) as MatterSavedView).id
  const activeId = state.activeId === id ? fallbackId : state.activeId
  const defaultViewId = state.defaultViewId === id ? fallbackId : state.defaultViewId
  return {
    views,
    activeId,
    ...(defaultViewId === undefined ? {} : { defaultViewId }),
  }
}

/**
 * Mark one existing view as the personal default opened on mount.
 * @param state - current view store.
 * @param id - view id to mark as default.
 * @returns the updated store unchanged when the id is unknown.
 */
export function setDefaultSavedView(state: MatterViewsState, id: string): MatterViewsState {
  return state.views.some(view => view.id === id) ? { ...state, defaultViewId: id } : state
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
  const pushdown = state.filter.conditions
    .filter(condition => condition.path !== PRIORITY_FIELD_PATH)
    .map(normalizeIdPredicate)
  const where = state.filter.logic === 'and' && pushdown.length > 0
    ? { where: [...pushdown] }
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
  if (path === PRIORITY_FIELD_PATH) {
    const level = item.fields.priority?.level
    return typeof level === 'string' ? level : 'none'
  }
  const dot = path.indexOf('.')
  if (dot === -1) return undefined
  return item.fields[path.slice(0, dot)]?.[path.slice(dot + 1)]
}

function normalizeIdValue(value: unknown): unknown {
  return typeof value === 'string' ? parseItemNumberQuery(value) ?? value : value
}

function normalizeIdPredicate(condition: FieldPredicate): FieldPredicate {
  if (condition.path !== 'id') return condition
  if (Array.isArray(condition.value)) {
    return { ...condition, value: condition.value.map(normalizeIdValue) }
  }
  return { ...condition, value: normalizeIdValue(condition.value) }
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
  const normalized = normalizeIdPredicate(condition)
  return matchesPredicate(readItemField(item, normalized.path), normalized.op, normalized.value)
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
  if (item.title.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle)) return true
  const parsed = parseItemNumberQuery(needle)
  return parsed !== undefined && parseItemNumberQuery(item.id) === parsed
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

function comparePriorityValues(left: unknown, right: unknown, dir: 'asc' | 'desc'): number {
  const leftRank = PRIORITY_LEVEL_ORDER.indexOf(left as PriorityLevel)
  const rightRank = PRIORITY_LEVEL_ORDER.indexOf(right as PriorityLevel)
  const order = leftRank === rightRank ? 0 : leftRank < rightRank ? -1 : 1
  return dir === 'desc' ? -order : order
}

/** Sort Items client-side by one OrderKey, mirroring kernel ordering (missing last, id tiebreak). */
export function sortItems(items: readonly Item[], sort: OrderKey): Item[] {
  return [...items].sort((left, right) => {
    const leftValue = readItemField(left, sort.path) as SortValue
    const rightValue = readItemField(right, sort.path) as SortValue
    const order = sort.path === PRIORITY_FIELD_PATH
      ? comparePriorityValues(leftValue, rightValue, sort.dir)
      : compareSortValues(leftValue, rightValue, sort.dir)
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
  const dot = groupBy.indexOf('.')
  const capabilityId = groupBy.slice(0, dot)
  const field = groupBy.slice(dot + 1)
  let enumValues: readonly string[] | undefined
  for (const descriptor of options.descriptors ?? []) {
    if (descriptor.id !== capabilityId) continue
    enumValues = descriptor.fields[field]?.enum
    if (enumValues !== undefined) break
  }
  const groups = new Map<string, Item[]>()
  if (enumValues !== undefined) {
    for (const value of enumValues) {
      const matching = items.filter(item => formatFieldValue(readItemField(item, groupBy)) === value)
      if (matching.length === 0 && options.includeEmpty !== true) continue
      groups.set(value, matching)
    }
  }
  for (const item of items) {
    const key = formatFieldValue(readItemField(item, groupBy))
    if (enumValues !== undefined && enumValues.includes(key)) continue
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
