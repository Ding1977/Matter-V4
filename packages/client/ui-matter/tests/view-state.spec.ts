import { describe, expect, it } from 'vitest'
import type {
  CapabilityDescriptor,
  FieldPredicate,
  Item,
  ListPropertyId,
  MatterViewState,
  PredicateOp,
} from '../src/client/contract/index.ts'
import {
  BUILTIN_FIELD_PATHS,
  BUILTIN_VIEW_ID,
  DEFAULT_VIEW_PROPERTIES,
  DEFAULT_VIEW_STATE,
  ITEM_VIEW_KINDS,
  MATTER_VIEWS_STORAGE_KEY,
  PREDICATE_OPS,
  PRIORITY_FIELD_PATH,
  PRIORITY_LEVEL_ORDER,
  STATUS_GROUP_ORDER,
  VIEW_FILTER_LOGICS,
  addFilterCondition,
  addSavedView,
  clearFilter,
  collapsedGroupKey,
  createDefaultSavedView,
  createDefaultViewState,
  createDefaultViewsState,
  deleteSavedView,
  filterViewItems,
  formatFieldValue,
  groupItems,
  loadViewsState,
  matchesFieldPredicate,
  matchesFilter,
  matchesSearch,
  nextSavedViewId,
  nextViewName,
  parseViewState,
  parseViewsState,
  readItemField,
  removeFilterCondition,
  renameSavedView,
  replaceActiveView,
  resetDisplay,
  saveViewsState,
  selectSavedView,
  setDefaultSavedView,
  setCompact,
  setFilterLogic,
  setGroupBy,
  setListProperties,
  setProperties,
  setSearchQuery,
  setShowEmptyGroups,
  setSort,
  sortItems,
  switchView,
  toAvailableTableColumns,
  toItemQuery,
  toVisibleTableColumns,
  toggleCollapsedGroup,
  toggleCollapsedGroupKey,
  toggleListProperty,
  toggleProperty,
  toggleSortDir,
  updateFilterCondition,
  type ViewStateStorage,
} from '../src/client/domain/index.ts'

const items: Item[] = [
  {
    id: 'ITM-1',
    title: 'Alpha task',
    status: 'todo',
    rev: 1,
    createdAt: 100,
    updatedAt: 110,
    parentId: null,
    capabilities: ['milestone', 'acceptance'],
    fields: {
      milestone: { title: 'M1', targetDate: '2026-02-01' },
      acceptance: { criteria: ['a', 'b'] },
    },
  },
  {
    id: 'ITM-2',
    title: 'Beta task',
    status: 'in_progress',
    rev: 2,
    createdAt: 200,
    updatedAt: 220,
    parentId: 'ITM-1',
    capabilities: ['milestone'],
    fields: { milestone: { title: 'M2', targetDate: '2026-01-01' } },
  },
  {
    id: 'ITM-3',
    title: 'Gamma done',
    status: 'done',
    rev: 3,
    createdAt: 300,
    updatedAt: 330,
    parentId: null,
    capabilities: ['acceptance'],
    fields: { acceptance: { criteria: ['c'] } },
  },
  {
    id: 'ITM-4',
    title: 'Delta canceled',
    status: 'canceled',
    rev: 4,
    createdAt: 400,
    updatedAt: 410,
    parentId: null,
    capabilities: [],
    fields: {},
  },
]

const descriptors: CapabilityDescriptor[] = [
  {
    id: 'milestone',
    label: 'Milestone',
    fields: {
      title: { type: 'string' },
      targetDate: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'acceptance',
    label: 'Acceptance',
    fields: {
      criteria: { type: 'string[]' },
    },
    version: 1,
  },
  {
    id: 'cycle',
    label: 'Cycle',
    fields: {
      start: { type: 'date' },
    },
    version: 1,
  },
]

function memoryStorage(initial: Record<string, string> = {}): {
  storage: ViewStateStorage
  values: Map<string, string>
} {
  const values = new Map<string, string>(Object.entries(initial))
  const storage: ViewStateStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
  return { storage, values }
}

describe('view state defaults and transitions', () => {
  it('exposes the spec view states, filter logic, operators, and built-in paths', () => {
    expect(ITEM_VIEW_KINDS).toEqual(['list', 'table', 'board', 'progress', 'calendar', 'card', 'map'])
    expect(VIEW_FILTER_LOGICS).toEqual(['and', 'or'])
    expect(PREDICATE_OPS).toEqual(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains'])
    expect(STATUS_GROUP_ORDER).toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    expect(BUILTIN_FIELD_PATHS).toEqual(['title', 'status', 'id', 'updatedAt'])
    expect(DEFAULT_VIEW_PROPERTIES).toEqual(['title', 'status', 'id', 'updatedAt'])
    expect(MATTER_VIEWS_STORAGE_KEY).toBe('matter.views.v1')
    expect(PRIORITY_LEVEL_ORDER).toEqual(['none', 'low', 'medium', 'high', 'urgent'])
    expect(PRIORITY_FIELD_PATH).toBe('priority.level')
  })

  it('creates fresh default view states and matches the shared default', () => {
    const state = createDefaultViewState()
    expect(state).toEqual({
      view: 'list',
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'desc' },
      filter: { logic: 'and', conditions: [] },
      query: '',
      properties: ['title', 'status', 'id', 'updatedAt'],
      listProperties: ['assignee', 'schedule', 'progress', 'updatedAt'],
      showEmptyGroups: false,
      collapsedGroups: [],
      compact: false,
    })
    expect(DEFAULT_VIEW_STATE).toEqual(state)
    const second = createDefaultViewState()
    expect(second).not.toBe(state)
    expect(second.filter).not.toBe(state.filter)
    expect(second.sort).not.toBe(state.sort)
    expect(second.properties).not.toBe(state.properties)
    expect(second.listProperties).not.toBe(state.listProperties)
    expect(second.collapsedGroups).not.toBe(state.collapsedGroups)
  })

  it('switches views without changing other state or mutating the input', () => {
    const state = createDefaultViewState()
    const next = switchView(state, 'board')
    expect(next).toEqual({ ...state, view: 'board' })
    expect(state.view).toBe('list')
    expect(next.groupBy).toBe(state.groupBy)
    expect(next.sort).toBe(state.sort)
    expect(next.filter).toBe(state.filter)
  })

  it('updates display controls purely', () => {
    let state = createDefaultViewState()
    state = setGroupBy(state, 'milestone.title')
    expect(state.groupBy).toBe('milestone.title')
    state = setSort(state, { path: 'title', dir: 'asc' })
    expect(state.sort).toEqual({ path: 'title', dir: 'asc' })
    expect(toggleSortDir(state).sort).toEqual({ path: 'title', dir: 'desc' })
    expect(toggleSortDir(createDefaultViewState()).sort).toEqual({ path: 'createdAt', dir: 'asc' })
    state = setSearchQuery(state, 'find me')
    expect(state.query).toBe('find me')
    state = setCompact(state, true)
    expect(state.compact).toBe(true)
    const inputProperties = ['title', 'status']
    state = setProperties(state, inputProperties)
    expect(state.properties).toEqual(['title', 'status'])
    expect(state.properties).not.toBe(inputProperties)
    state = toggleProperty(state, 'status')
    expect(state.properties).toEqual(['title'])
    state = toggleProperty(state, 'milestone.title')
    expect(state.properties).toEqual(['title', 'milestone.title'])
  })

  it('updates list properties, empty groups, and collapsed groups purely', () => {
    let state = createDefaultViewState()
    state = toggleListProperty(state, 'assignee')
    expect(state.listProperties).toEqual(['schedule', 'progress', 'updatedAt'])
    state = toggleListProperty(state, 'createdAt')
    expect(state.listProperties).toEqual(['schedule', 'progress', 'updatedAt', 'createdAt'])
    state = toggleListProperty(state, 'schedule')
    state = toggleListProperty(state, 'schedule')
    expect(state.listProperties).toEqual(['schedule', 'progress', 'updatedAt', 'createdAt'])

    state = setListProperties(state, ['createdAt', 'updatedAt', 'bogus' as ListPropertyId, 'assignee'])
    expect(state.listProperties).toEqual(['assignee', 'updatedAt', 'createdAt'])

    state = setShowEmptyGroups(state, true)
    expect(state.showEmptyGroups).toBe(true)
    state = setShowEmptyGroups(state, false)
    expect(state.showEmptyGroups).toBe(false)

    expect(collapsedGroupKey('status', 'todo')).toBe('status:todo')
    state = toggleCollapsedGroup(state, 'todo')
    expect(state.collapsedGroups).toEqual(['status:todo'])
    state = toggleCollapsedGroup(state, 'done')
    expect(state.collapsedGroups).toEqual(['status:todo', 'status:done'])
    state = toggleCollapsedGroup(state, 'todo')
    expect(state.collapsedGroups).toEqual(['status:done'])

    state = toggleCollapsedGroupKey(state, 'decision.kind', 'decision')
    expect(state.collapsedGroups).toEqual(['status:done', 'decision.kind:decision'])
    state = toggleCollapsedGroupKey(state, 'decision.kind', 'decision')
    expect(state.collapsedGroups).toEqual(['status:done'])
  })

  it('updates, removes, and clears filter conditions by index', () => {
    let state = createDefaultViewState()
    state = setFilterLogic(state, 'or')
    expect(state.filter.logic).toBe('or')
    state = addFilterCondition(state, { path: 'status', op: 'eq', value: 'todo' })
    state = addFilterCondition(state, { path: 'title', op: 'contains', value: 'a' })
    expect(state.filter.conditions).toHaveLength(2)

    state = updateFilterCondition(state, 1, { value: 'task' })
    expect(state.filter.conditions[1]).toEqual({ path: 'title', op: 'contains', value: 'task' })
    expect(updateFilterCondition(state, -1, { value: 'x' })).toBe(state)
    expect(updateFilterCondition(state, 2, { value: 'x' })).toBe(state)

    state = removeFilterCondition(state, 0)
    expect(state.filter.conditions).toEqual([{ path: 'title', op: 'contains', value: 'task' }])
    expect(removeFilterCondition(state, -1)).toBe(state)
    expect(removeFilterCondition(state, 1)).toBe(state)

    state = clearFilter(state)
    expect(state.filter).toEqual({ logic: 'or', conditions: [] })
  })

  it('resets display controls while keeping view, filter, and search', () => {
    let state = createDefaultViewState()
    state = switchView(state, 'table')
    state = setFilterLogic(state, 'or')
    state = addFilterCondition(state, { path: 'status', op: 'eq', value: 'todo' })
    state = setSearchQuery(state, 'alpha')
    state = setGroupBy(state, 'none')
    state = setSort(state, { path: 'title', dir: 'asc' })
    state = setProperties(state, ['title'])
    state = setListProperties(state, ['createdAt'])
    state = setShowEmptyGroups(state, true)
    state = toggleCollapsedGroupKey(state, 'none', 'all')
    state = setCompact(state, true)

    const reset = resetDisplay(state)
    expect(reset).toEqual({
      view: 'table',
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'desc' },
      filter: { logic: 'or', conditions: [{ path: 'status', op: 'eq', value: 'todo' }] },
      query: 'alpha',
      properties: ['title', 'status', 'id', 'updatedAt'],
      listProperties: ['assignee', 'schedule', 'progress', 'updatedAt'],
      showEmptyGroups: false,
      collapsedGroups: [],
      compact: false,
    })
  })
})

describe('view state persistence', () => {
  it('parses null, invalid JSON, and non-object persisted values as defaults', () => {
    const fallback = createDefaultViewState()
    expect(parseViewState(null)).toEqual(fallback)
    expect(parseViewState('{not json')).toEqual(fallback)
    expect(parseViewState('[]')).toEqual(fallback)
    expect(parseViewState('42')).toEqual(fallback)
    expect(parseViewState('null')).toEqual(fallback)
  })

  it('round-trips valid persisted view state', () => {
    const state: MatterViewState = {
      view: 'table',
      groupBy: 'milestone.title',
      sort: { path: 'title', dir: 'asc' },
      filter: {
        logic: 'or',
        conditions: [
          { path: 'status', op: 'eq', value: 'todo' },
          { path: 'acceptance.criteria', op: 'contains', value: 'a' },
        ],
      },
      query: 'alpha',
      properties: ['title', 'acceptance.criteria'],
      listProperties: ['assignee', 'createdAt'],
      showEmptyGroups: true,
      collapsedGroups: ['status:todo', 'milestone.title:M1'],
      compact: true,
    }
    expect(parseViewState(JSON.stringify(state))).toEqual(state)
    expect(parseViewState(JSON.stringify({ ...state, groupBy: 'none', view: 'board' }))).toMatchObject({
      view: 'board',
      groupBy: 'none',
    })
    expect(parseViewState(JSON.stringify({ ...state, groupBy: 'status', view: 'list' }))).toMatchObject({
      view: 'list',
      groupBy: 'status',
    })
    for (const view of ['progress', 'calendar', 'card', 'map'] as const) {
      expect(parseViewState(JSON.stringify({ ...state, view })).view).toBe(view)
    }
  })

  it('falls back per field and drops malformed conditions and properties', () => {
    const fallback = createDefaultViewState()
    const raw = JSON.stringify({
      view: 'grid',
      groupBy: 'nodots',
      sort: { path: '', dir: 'sideways' },
      filter: {
        logic: 'xor',
        conditions: [
          null,
          { path: 7, op: 'eq', value: 1 },
          { path: '', op: 'eq', value: 1 },
          { path: 'title', op: 'bogus', value: 'x' },
          { path: 'title', op: 'eq', value: 'keep' },
        ],
      },
      query: 7,
      properties: ['title', 3, 'status'],
      listProperties: ['assignee', 7, 'assignee', 'bogus', 'createdAt'],
      showEmptyGroups: 'yes',
      collapsedGroups: ['status:todo', 9, null, 'status:done'],
      compact: 'yes',
    })
    expect(parseViewState(raw)).toEqual({
      ...fallback,
      filter: { logic: 'and', conditions: [{ path: 'title', op: 'eq', value: 'keep' }] },
      properties: ['title', 'status'],
      listProperties: ['assignee', 'createdAt'],
      collapsedGroups: ['status:todo', 'status:done'],
    })

    const boundaryGroups = JSON.stringify({ groupBy: '.x' })
    expect(parseViewState(boundaryGroups).groupBy).toBe('status')
    expect(parseViewState(JSON.stringify({ groupBy: 'x.' })).groupBy).toBe('status')
    expect(parseViewState(JSON.stringify({ groupBy: 3 })).groupBy).toBe('status')
    expect(parseViewState(JSON.stringify({ groupBy: 'a.b' })).groupBy).toBe('a.b')
    expect(parseViewState(JSON.stringify({ groupBy: 'none' })).groupBy).toBe('none')

    expect(parseViewState(JSON.stringify({ sort: 'bad' })).sort).toEqual(fallback.sort)
    expect(parseViewState(JSON.stringify({ sort: { path: 5, dir: 'asc' } })).sort).toEqual(fallback.sort)
    expect(parseViewState(JSON.stringify({ sort: { path: 'title', dir: 'up' } })).sort).toEqual(fallback.sort)
    expect(parseViewState(JSON.stringify({ sort: { path: 'title', dir: 'asc' } })).sort).toEqual({
      path: 'title',
      dir: 'asc',
    })
    expect(parseViewState(JSON.stringify({ sort: { path: 'title', dir: 'desc' } })).sort).toEqual({
      path: 'title',
      dir: 'desc',
    })

    expect(parseViewState(JSON.stringify({ filter: 4 })).filter).toEqual(fallback.filter)
    expect(parseViewState(JSON.stringify({ filter: { logic: 'or', conditions: 'bad' } })).filter).toEqual({
      logic: 'or',
      conditions: [],
    })
    expect(parseViewState(JSON.stringify({ filter: { logic: 'or' } })).filter).toEqual({
      logic: 'or',
      conditions: [],
    })
    expect(parseViewState(JSON.stringify({ properties: 'title' })).properties).toEqual(fallback.properties)
    expect(parseViewState(JSON.stringify({ listProperties: 'assignee' })).listProperties).toEqual(fallback.listProperties)
    expect(parseViewState(JSON.stringify({ listProperties: [] })).listProperties).toEqual([])
    expect(parseViewState(JSON.stringify({ collapsedGroups: 'status:todo' })).collapsedGroups).toEqual([])
    expect(parseViewState(JSON.stringify({ showEmptyGroups: true })).showEmptyGroups).toBe(true)
  })
})

describe('saved view store', () => {
  it('creates fresh default saved views and stores', () => {
    const view = createDefaultSavedView('All work')
    expect(view).toEqual({
      id: BUILTIN_VIEW_ID,
      name: 'All work',
      builtin: true,
      ...createDefaultViewState(),
    })
    expect(createDefaultSavedView().name).toBe('All items')
    const state = createDefaultViewsState()
    expect(state).toEqual({ views: [createDefaultSavedView()], activeId: BUILTIN_VIEW_ID })
    expect(state.views[0]).not.toBe(createDefaultSavedView())
    expect(createDefaultViewsState('全部条目').views[0]?.name).toBe('全部条目')
  })

  it('parses persisted saved views, drops malformed entries, and restores the builtin view', () => {
    const fallback = createDefaultViewsState('All work')
    expect(parseViewsState(null, 'All work')).toEqual(fallback)
    expect(parseViewsState('{not json', 'All work')).toEqual(fallback)
    expect(parseViewsState('[]', 'All work')).toEqual(fallback)
    expect(parseViewsState(JSON.stringify({ views: 'bad' }), 'All work')).toEqual(fallback)
    expect(parseViewsState(JSON.stringify({ views: [] }), 'All work')).toEqual(fallback)
    expect(parseViewsState(JSON.stringify({ views: [null, { id: '', name: 'x' }, { id: 'v', name: ' ' }] }), 'All work'))
      .toEqual(fallback)

    const custom = {
      id: 'view-2',
      name: '  Table view  ',
      view: 'table',
      groupBy: 'none',
      sort: { path: 'title', dir: 'asc' },
      filter: { logic: 'or', conditions: [{ path: 'status', op: 'eq', value: 'done' }] },
      query: 'q',
      properties: ['title'],
      listProperties: ['createdAt'],
      showEmptyGroups: true,
      collapsedGroups: ['status:done'],
      compact: true,
    }
    const raw = JSON.stringify({
      views: [
        custom,
        { ...custom, id: 'view-2', name: 'duplicate id' },
        { ...custom, id: 'view-1', name: 'First', builtin: true },
        { ...custom, id: 'all', name: 'Renamed builtin' },
      ],
      activeId: 'view-2',
      defaultViewId: 'missing',
    })
    const parsed = parseViewsState(raw, 'All work')
    expect(parsed.views.map(view => view.id)).toEqual(['view-2', 'view-1', 'all'])
    expect(parsed.views[0]).toEqual({ ...custom, name: 'Table view' })
    expect(parsed.views[2]?.builtin).toBe(true)
    expect(parsed.activeId).toBe('view-2')
    expect(parsed.defaultViewId).toBeUndefined()

    const withoutBuiltin = parseViewsState(JSON.stringify({
      views: [{ id: 'view-1', name: 'Mine' }],
      activeId: 'unknown',
    }), 'All work')
    expect(withoutBuiltin.views[0]).toEqual(createDefaultSavedView('All work'))
    expect(withoutBuiltin.activeId).toBe('all')
    expect(withoutBuiltin.views[1]).toMatchObject({ id: 'view-1', name: 'Mine' })

    const withDefault = parseViewsState(JSON.stringify({
      views: [{ id: 'view-1', name: 'Mine' }, { id: 'all', name: 'All', builtin: true }],
      activeId: 'view-1',
      defaultViewId: 'view-1',
    }))
    expect(withDefault.activeId).toBe('view-1')
    expect(withDefault.defaultViewId).toBe('view-1')

    const invalidActive = parseViewsState(JSON.stringify({
      views: [{ id: 'all', name: 'All', builtin: true }],
      activeId: 42,
    }))
    expect(invalidActive).toEqual({ views: [createDefaultSavedView('All')], activeId: 'all' })
  })

  it('loads and saves saved views through injected storage and swallows failures', () => {
    const { storage, values } = memoryStorage()
    expect(loadViewsState(storage, '全部条目')).toEqual(createDefaultViewsState('全部条目'))

    const state = addSavedView(createDefaultViewsState(), 'View 1').state
    saveViewsState(state, storage)
    expect(values.get(MATTER_VIEWS_STORAGE_KEY)).toBe(JSON.stringify(state))
    expect(loadViewsState(storage)).toEqual(state)

    const brokenRead: ViewStateStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    }
    expect(loadViewsState(brokenRead, 'Blocked')).toEqual(createDefaultViewsState('Blocked'))

    const brokenWrite: ViewStateStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(() => saveViewsState(state, brokenWrite)).not.toThrow()
  })

  it('round-trips through the module memory storage when no storage is passed', () => {
    expect(loadViewsState()).toEqual(createDefaultViewsState())
    const state = addSavedView(createDefaultViewsState(), 'Memory').state
    saveViewsState(state)
    expect(loadViewsState()).toEqual(state)
  })

  it('replaces the active view, selects, adds, renames, deletes, and sets defaults', () => {
    let state = createDefaultViewsState()
    const changed = replaceActiveView(state, { ...createDefaultViewState(), query: 'hello', view: 'board' })
    expect(changed.views[0]).toMatchObject({ id: 'all', name: 'All items', builtin: true, query: 'hello', view: 'board' })
    expect(changed.views[0]?.filter).not.toBe(state.views[0]?.filter)
    expect(replaceActiveView(state, changeViewStateFixture()).activeId).toBe('all')

    expect(selectSavedView(state, 'missing')).toBe(state)
    state = selectSavedView(state, BUILTIN_VIEW_ID)
    expect(state.activeId).toBe('all')

    expect(nextSavedViewId(state.views)).toBe('view-1')
    expect(nextSavedViewId([...state.views, { ...createDefaultSavedView('V1'), id: 'view-1', builtin: undefined }])).toBe('view-2')
    expect(nextViewName(state.views, n => 'View ' + String(n))).toBe('View 2')
    expect(nextViewName(
      [{ ...createDefaultSavedView('View 2'), id: 'all' }],
      n => 'View ' + String(n),
    )).toBe('View 3')

    const added = addSavedView(state, '  My view  ')
    expect(added.view).toMatchObject({ id: 'view-1', name: 'My view' })
    expect(added.view.builtin).toBeUndefined()
    expect(added.state.views.map(view => view.id)).toEqual(['all', 'view-1'])
    expect(added.state.activeId).toBe('view-1')
    expect(added.state.views[1]?.filter).not.toBe(state.views[0]?.filter)

    const fromFirst = addSavedView({ views: state.views, activeId: 'missing' }, 'Fallback')
    expect(fromFirst.view.id).toBe('view-1')
    const fromEmpty = addSavedView({ views: [], activeId: 'none' }, 'Empty')
    expect(fromEmpty.view).toMatchObject({ id: 'view-1', name: 'Empty', view: 'list' })

    expect(renameSavedView(added.state, 'view-1', '   ')).toBe(added.state)
    expect(renameSavedView(added.state, 'missing', 'Name')).toBe(added.state)
    const renamed = renameSavedView(added.state, 'view-1', '  Renamed  ')
    expect(renamed.views[1]?.name).toBe('Renamed')
    expect(renameSavedView(renamed, 'all', 'All work').views[0]?.name).toBe('All work')

    expect(setDefaultSavedView(state, 'missing')).toBe(state)
    const defaulted = setDefaultSavedView(added.state, 'view-1')
    expect(defaulted.defaultViewId).toBe('view-1')

    expect(deleteSavedView(state, 'all')).toBe(state)
    expect(deleteSavedView(added.state, 'missing')).toBe(added.state)
    const deletedActive = deleteSavedView(defaulted, 'view-1')
    expect(deletedActive.views.map(view => view.id)).toEqual(['all'])
    expect(deletedActive.activeId).toBe('all')
    expect(deletedActive.defaultViewId).toBe('all')

    const two = addSavedView(renamed, 'Second').state
    const deletedInactive = deleteSavedView(two, 'view-1')
    expect(deletedInactive.activeId).toBe(two.activeId)
    expect(deletedInactive.defaultViewId).toBeUndefined()
    const withoutBuiltin = {
      views: [
        { ...createDefaultViewState(), id: 'a', name: 'A' },
        { ...createDefaultViewState(), id: 'b', name: 'B' },
      ],
      activeId: 'b',
    }
    expect(deleteSavedView(withoutBuiltin, 'b').activeId).toBe('a')
  })
})

function changeViewStateFixture(): MatterViewState {
  return { ...createDefaultViewState(), query: 'next' }
}

describe('query pushdown and field access', () => {
  it('converts view state to an ItemQuery with AND where, orderBy, cursor, and limit', () => {
    const base = createDefaultViewState()
    expect(toItemQuery(base)).toEqual({
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
    })

    const filtered: MatterViewState = {
      ...base,
      filter: {
        logic: 'and',
        conditions: [{ path: 'acceptance.criteria', op: 'contains', value: 'a' }],
      },
    }
    expect(toItemQuery(filtered, { cursor: 'next-1', limit: 25 })).toEqual({
      where: [{ path: 'acceptance.criteria', op: 'contains', value: 'a' }],
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
      cursor: 'next-1',
      limit: 25,
    })

    const orFilter: MatterViewState = {
      ...base,
      filter: { logic: 'or', conditions: [{ path: 'status', op: 'eq', value: 'todo' }] },
    }
    expect(toItemQuery(orFilter, { limit: 10 })).toEqual({
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
      limit: 10,
    })

    const emptyAnd: MatterViewState = { ...base, filter: { logic: 'and', conditions: [] } }
    expect(toItemQuery(emptyAnd, { cursor: 'c1' })).toEqual({
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
      cursor: 'c1',
    })

    const priorityOnly: MatterViewState = {
      ...base,
      filter: { logic: 'and', conditions: [{ path: 'priority.level', op: 'eq', value: 'none' }] },
    }
    expect(toItemQuery(priorityOnly)).toEqual({
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
    })

    const idFilter: MatterViewState = {
      ...base,
      filter: { logic: 'and', conditions: [{ path: 'id', op: 'eq', value: '#1' }] },
    }
    expect(toItemQuery(idFilter)).toEqual({
      where: [{ path: 'id', op: 'eq', value: 'ITM-1' }],
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
    })
  })

  it('reads built-in and capability field paths', () => {
    const item = items[0] as Item
    expect(readItemField(item, 'id')).toBe('ITM-1')
    expect(readItemField(item, 'title')).toBe('Alpha task')
    expect(readItemField(item, 'status')).toBe('todo')
    expect(readItemField(item, 'rev')).toBe(1)
    expect(readItemField(item, 'createdAt')).toBe(100)
    expect(readItemField(item, 'updatedAt')).toBe(110)
    expect(readItemField(item, 'acceptance.criteria')).toEqual(['a', 'b'])
    expect(readItemField(item, 'missing.field')).toBeUndefined()
    expect(readItemField(item, 'unknown')).toBeUndefined()
    expect(readItemField(item, 'priority.level')).toBe('none')
    expect(readItemField({ ...item, fields: { priority: { level: 'urgent' } } }, 'priority.level')).toBe('urgent')
    expect(readItemField({ ...item, fields: { priority: { level: 5 } } }, 'priority.level')).toBe('none')
  })

  it('formats field values for cells and group labels', () => {
    expect(formatFieldValue(undefined)).toBe('')
    expect(formatFieldValue(null)).toBe('')
    expect(formatFieldValue('text')).toBe('text')
    expect(formatFieldValue(3)).toBe('3')
    expect(formatFieldValue(true)).toBe('true')
    expect(formatFieldValue(['a', 'b', 7])).toBe('a, b, 7')
    expect(formatFieldValue({ a: 1 })).toBe('{"a":1}')
  })
})

describe('search and filtering', () => {
  it('matches search text against title and id case-insensitively', () => {
    const item = items[0] as Item
    expect(matchesSearch(item, '')).toBe(true)
    expect(matchesSearch(item, '   ')).toBe(true)
    expect(matchesSearch(item, 'ALPHA')).toBe(true)
    expect(matchesSearch(item, 'itm-1')).toBe(true)
    expect(matchesSearch(item, '#1')).toBe(true)
    expect(matchesSearch(item, '1')).toBe(true)
    expect(matchesSearch(item, '#2')).toBe(false)
    expect(matchesSearch({ ...item, id: 'ABC-X', title: 'Other' }, '1')).toBe(false)
    expect(matchesSearch(item, 'missing')).toBe(false)
  })

  it('evaluates every predicate operator with AND and OR logic', () => {
    const item = items[0] as Item
    expect(matchesFilter(item, { logic: 'and', conditions: [] })).toBe(true)
    expect(matchesFilter(item, {
      logic: 'and',
      conditions: [{ path: 'status', op: 'eq', value: 'todo' }, { path: 'title', op: 'contains', value: 'Alpha' }],
    })).toBe(true)
    expect(matchesFilter(item, {
      logic: 'and',
      conditions: [{ path: 'status', op: 'eq', value: 'todo' }, { path: 'status', op: 'eq', value: 'done' }],
    })).toBe(false)
    expect(matchesFilter(item, {
      logic: 'or',
      conditions: [{ path: 'status', op: 'eq', value: 'done' }, { path: 'status', op: 'eq', value: 'todo' }],
    })).toBe(true)
    expect(matchesFilter(item, {
      logic: 'or',
      conditions: [{ path: 'status', op: 'eq', value: 'done' }, { path: 'status', op: 'eq', value: 'canceled' }],
    })).toBe(false)

    const check = (predicate: FieldPredicate): boolean =>
      matchesFilter(item, { logic: 'and', conditions: [predicate] })

    expect(check({ path: 'status', op: 'eq', value: 'todo' })).toBe(true)
    expect(check({ path: 'status', op: 'eq', value: 'done' })).toBe(false)
    expect(check({ path: 'status', op: 'ne', value: 'done' })).toBe(true)
    expect(check({ path: 'status', op: 'ne', value: 'todo' })).toBe(false)
    expect(check({ path: 'status', op: 'in', value: ['todo', 'done'] })).toBe(true)
    expect(check({ path: 'status', op: 'in', value: 'todo' })).toBe(false)
    expect(check({ path: 'acceptance.criteria', op: 'contains', value: 'a' })).toBe(true)
    expect(check({ path: 'acceptance.criteria', op: 'contains', value: 'z' })).toBe(false)
    expect(check({ path: 'title', op: 'contains', value: 'Alpha' })).toBe(true)
    expect(check({ path: 'title', op: 'contains', value: 5 })).toBe(false)
    expect(check({ path: 'rev', op: 'contains', value: 1 })).toBe(false)

    expect(check({ path: 'createdAt', op: 'gt', value: 99 })).toBe(true)
    expect(check({ path: 'createdAt', op: 'gt', value: 100 })).toBe(false)
    expect(check({ path: 'createdAt', op: 'gte', value: 100 })).toBe(true)
    expect(check({ path: 'createdAt', op: 'gte', value: 101 })).toBe(false)
    expect(check({ path: 'createdAt', op: 'lt', value: 101 })).toBe(true)
    expect(check({ path: 'createdAt', op: 'lt', value: 100 })).toBe(false)
    expect(check({ path: 'createdAt', op: 'lte', value: 100 })).toBe(true)
    expect(check({ path: 'createdAt', op: 'lte', value: 99 })).toBe(false)

    expect(check({ path: 'title', op: 'gt', value: 'A' })).toBe(true)
    expect(check({ path: 'title', op: 'gt', value: 'Z' })).toBe(false)
    expect(check({ path: 'title', op: 'gte', value: 'Alpha task' })).toBe(true)
    expect(check({ path: 'title', op: 'gte', value: 'Z' })).toBe(false)
    expect(check({ path: 'title', op: 'lt', value: 'Z' })).toBe(true)
    expect(check({ path: 'title', op: 'lt', value: 'A' })).toBe(false)
    expect(check({ path: 'title', op: 'lte', value: 'Alpha task' })).toBe(true)
    expect(check({ path: 'title', op: 'lte', value: 'A' })).toBe(false)
    expect(check({ path: 'title', op: 'gt', value: 5 })).toBe(false)
    expect(check({ path: 'title', op: 'bogus' as PredicateOp, value: 'x' })).toBe(false)
  })

  it('evaluates one field predicate through matchesFieldPredicate', () => {
    const item = items[0] as Item
    expect(matchesFieldPredicate(item, { path: 'status', op: 'eq', value: 'todo' })).toBe(true)
    expect(matchesFieldPredicate(item, { path: 'title', op: 'contains', value: 'zzz' })).toBe(false)
  })

  it('normalizes #n, n, and ITM-n id predicates before comparison', () => {
    const item = items[0] as Item
    expect(matchesFieldPredicate(item, { path: 'id', op: 'eq', value: '#1' })).toBe(true)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'eq', value: '1' })).toBe(true)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'eq', value: 'ITM-1' })).toBe(true)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'ne', value: '#1' })).toBe(false)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'in', value: ['#1', 2] })).toBe(true)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'contains', value: '#1' })).toBe(true)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'eq', value: 'beta' })).toBe(false)
    expect(matchesFieldPredicate(item, { path: 'id', op: 'eq', value: 1 })).toBe(false)
  })

  it('filters Items client-side by search and filter together', () => {
    const state = {
      query: 'alpha',
      filter: { logic: 'and' as const, conditions: [{ path: 'status', op: 'eq' as const, value: 'todo' }] },
    }
    expect(filterViewItems(items, state).map(item => item.id)).toEqual(['ITM-1'])
    expect(filterViewItems(items, { query: 'nothing', filter: state.filter })).toEqual([])
    expect(filterViewItems(items, { query: 'task', filter: { logic: 'and', conditions: [] } }).map(item => item.id))
      .toEqual(['ITM-1', 'ITM-2'])
  })
})

describe('sorting', () => {
  it('sorts numbers ascending, descending, and strings, keeping input intact', () => {
    expect(sortItems(items, { path: 'createdAt', dir: 'asc' }).map(item => item.id))
      .toEqual(['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4'])
    expect(sortItems(items, { path: 'createdAt', dir: 'desc' }).map(item => item.id))
      .toEqual(['ITM-4', 'ITM-3', 'ITM-2', 'ITM-1'])
    expect(sortItems(items, { path: 'title', dir: 'asc' }).map(item => item.title))
      .toEqual(['Alpha task', 'Beta task', 'Delta canceled', 'Gamma done'])
    expect(items.map(item => item.id)).toEqual(['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4'])
  })

  it('sorts missing values last and breaks ties by ascending id', () => {
    const missing: Item[] = [
      { ...items[0], id: 'ITM-B', fields: {} },
      { ...items[0], id: 'ITM-A', fields: {} },
      { ...items[0], id: 'ITM-C', fields: { milestone: { title: 'B' } } },
      { ...items[0], id: 'ITM-D', fields: { milestone: { title: 'A' } } },
      { ...items[0], id: 'ITM-E', fields: { milestone: { title: null } } },
    ]
    expect(sortItems(missing, { path: 'milestone.title', dir: 'asc' }).map(item => item.id))
      .toEqual(['ITM-D', 'ITM-C', 'ITM-A', 'ITM-B', 'ITM-E'])
    expect(sortItems(missing, { path: 'milestone.title', dir: 'desc' }).map(item => item.id))
      .toEqual(['ITM-C', 'ITM-D', 'ITM-A', 'ITM-B', 'ITM-E'])
  })

  it('sorts priority levels semantically from none to urgent', () => {
    const priorities = ['urgent', 'none', 'medium', 'low', 'high'] as const
    const ranked: Item[] = priorities.map((level, index) => ({
      ...(items[0] as Item),
      id: 'ITM-' + String(index),
      fields: { priority: { level } },
    }))
    expect(sortItems(ranked, { path: 'priority.level', dir: 'asc' }).map(item => item.fields.priority?.level))
      .toEqual(['none', 'low', 'medium', 'high', 'urgent'])
    expect(sortItems(ranked, { path: 'priority.level', dir: 'desc' }).map(item => item.fields.priority?.level))
      .toEqual(['urgent', 'high', 'medium', 'low', 'none'])
    const same: Item[] = [
      { ...(items[0] as Item), id: 'ITM-B', fields: { priority: { level: 'high' } } },
      { ...(items[0] as Item), id: 'ITM-A', fields: { priority: { level: 'high' } } },
    ]
    expect(sortItems(same, { path: 'priority.level', dir: 'asc' }).map(item => item.id)).toEqual(['ITM-A', 'ITM-B'])
  })

  it('returns zero when both ids and sort values are equal', () => {
    const first: Item = { ...items[0], id: 'ITM-X' }
    const second: Item = { ...items[0], id: 'ITM-X' }
    expect(sortItems([first, second], { path: 'createdAt', dir: 'asc' }).map(item => item.id))
      .toEqual(['ITM-X', 'ITM-X'])
    const sameTitleA: Item = { ...items[0], id: 'ITM-A', title: 'Same' }
    const sameTitleB: Item = { ...items[0], id: 'ITM-B', title: 'Same' }
    expect(sortItems([sameTitleB, sameTitleA], { path: 'title', dir: 'asc' }).map(item => item.id))
      .toEqual(['ITM-A', 'ITM-B'])
  })
})

describe('grouping', () => {
  it('returns one ungrouped group for none', () => {
    const groups = groupItems(items, 'none')
    expect(groups).toEqual([{ key: 'all', label: '', items }])
    expect(groups[0]?.items).not.toBe(items)
  })

  it('groups by status in fixed order, optionally including empty statuses', () => {
    const subset = [items[0] as Item]
    expect(groupItems(subset, 'status').map(group => group.key)).toEqual(['todo'])
    expect(groupItems(subset, 'status', { includeEmpty: true }).map(group => group.key))
      .toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    const all = groupItems(items, 'status')
    expect(all.map(group => [group.key, group.items.length])).toEqual([
      ['todo', 1],
      ['in_progress', 1],
      ['done', 1],
      ['canceled', 1],
    ])
  })

  it('groups by a capability field and seeds empty enum groups', () => {
    expect(groupItems(items, 'acceptance.criteria').map(group => [group.key, group.items.map(item => item.id)]))
      .toEqual([
        ['a, b', ['ITM-1']],
        ['', ['ITM-2', 'ITM-4']],
        ['c', ['ITM-3']],
      ])

    const enumDescriptor: CapabilityDescriptor = {
      id: 'milestone',
      label: 'Milestone',
      fields: {
        title: { type: 'string' },
        stage: { type: 'enum', enum: ['late', 'early'] },
      },
      version: 1,
    }
    const staged: Item[] = [
      { ...items[0], id: 'ITM-A', fields: { milestone: { stage: 'early' } } },
      { ...items[0], id: 'ITM-B', fields: { milestone: { stage: 'late' } } },
    ]
    const groups = groupItems(staged, 'milestone.stage', {
      includeEmpty: true,
      descriptors: [
        { id: 'other', label: 'Other', fields: { stage: { type: 'enum', enum: ['x'] } }, version: 1 },
        enumDescriptor,
        { id: 'milestone', label: 'Milestone non-enum', fields: { title: { type: 'string' } }, version: 1 },
      ],
    })
    expect(groups.map(group => [group.key, group.items.map(item => item.id)])).toEqual([
      ['late', ['ITM-B']],
      ['early', ['ITM-A']],
    ])

    const seededEmpty = groupItems([], 'milestone.stage', {
      includeEmpty: true,
      descriptors: [enumDescriptor],
    })
    expect(seededEmpty.map(group => [group.key, group.items.length])).toEqual([
      ['late', 0],
      ['early', 0],
    ])
    expect(groupItems(items, 'acceptance.criteria', { includeEmpty: true }).length).toBeGreaterThan(0)
    const onlyEarly: Item[] = [{ ...items[0], id: 'ITM-E', fields: { milestone: { stage: 'early' } } }]
    expect(groupItems(onlyEarly, 'milestone.stage', { descriptors: [enumDescriptor] }).map(group => group.key))
      .toEqual(['early'])
    expect(groupItems(onlyEarly, 'milestone.stage', { includeEmpty: true, descriptors: [enumDescriptor] })
      .map(group => [group.key, group.items.length])).toEqual([['late', 0], ['early', 1]])
  })
})

describe('descriptor-driven table columns', () => {
  it('lists built-in and attached capability columns', () => {
    expect(toAvailableTableColumns(items, descriptors)).toEqual([
      { path: 'title', label: 'title' },
      { path: 'status', label: 'status' },
      { path: 'id', label: 'id' },
      { path: 'updatedAt', label: 'updatedAt' },
      { path: 'milestone.title', label: 'Milestone · title' },
      { path: 'milestone.targetDate', label: 'Milestone · targetDate' },
      { path: 'acceptance.criteria', label: 'Acceptance · criteria' },
    ])
  })

  it('selects visible columns in property order and falls back for unknown paths', () => {
    expect(toVisibleTableColumns(items, descriptors, ['acceptance.criteria', 'missing.path', 'title'])).toEqual([
      { path: 'acceptance.criteria', label: 'Acceptance · criteria' },
      { path: 'missing.path', label: 'missing.path' },
      { path: 'title', label: 'title' },
    ])
  })
})
