/**
 * Main Matter panel: header with title, subtitle, create action, and a
 * seven-segment view switcher; toolbar with search, filter, display, density,
 * and create actions; list, table, board, progress, calendar, card, and map
 * views over the same fetched items; session-local view state; and loading,
 * empty, and error states. The remote ItemClient is created on demand when no
 * client prop is supplied; tests inject a mock client.
 *
 * @module @matter/ui-matter/client/apply/views/MatterMainPage
 */
import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import {
  Button,
  IconPlusOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  ItemClient,
  MatterViewKind,
  MatterViewState,
} from '../../contract/index.ts'
import {
  ITEM_VIEW_KINDS,
  clearFilter,
  createRemoteItemClient,
  filterViewItems,
  loadViewState,
  saveViewState,
  setSearchQuery,
  setSort,
  sortItems,
  switchView,
  toAvailableTableColumns,
  toItemQuery,
  toggleSortDir,
  type ViewStateStorage,
} from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { BoardView } from './BoardView.tsx'
import { CalendarView } from './CalendarView.tsx'
import { CardView } from './CardView.tsx'
import { DocumentDetailPage } from './DocumentDetailPage.tsx'
import { ListView } from './ListView.tsx'
import { MapView, type MapViewportState } from './MapView.tsx'
import { ProgressView, type ProgressCanvasState } from './ProgressView.tsx'
import { StateBox } from './StateBox.tsx'
import { TableView } from './TableView.tsx'
import { ViewToolbar } from './ViewToolbar.tsx'
import { makeRequestId, viewKindLabel } from './view-helpers.tsx'
import css from './matter-main-page.module.css'

const defaultTranslator = createTranslator()
const LOCAL_ACTOR = 'user:local'

/** Props delivered to the main panel; the slot locale seat supplies `t`. */
export interface MatterMainPageProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
  /** Item client to use; omitted creates the same-origin remote client in browsers. */
  readonly client?: ItemClient
  /** Storage for persisted view state; defaults to `window.localStorage` when available. */
  readonly storage?: ViewStateStorage
  /** Open one item by id; omitted syncs the `?item=` query parameter best-effort. */
  readonly onOpenItem?: (id: string) => void
}

function resolveStorage(explicit: ViewStateStorage | undefined): ViewStateStorage | undefined {
  if (explicit !== undefined) return explicit
  try {
    if (typeof window === 'undefined') return undefined
    return window.localStorage
  } catch (_error) {
    // Restricted embedding contexts can deny localStorage; defaults are used instead.
    return undefined
  }
}

function createDefaultClient(): ItemClient | undefined {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return undefined
  try {
    return createRemoteItemClient({ baseUrl: window.location.origin })
  } catch (_error) {
    // A missing or invalid origin leaves the page in its loading state.
    return undefined
  }
}

function readOpenedItemIdFromLocation(): string | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    const match = /\/items\/([^/?#]+)/.exec(window.location.pathname)
    if (match?.[1] !== undefined) return decodeURIComponent(match[1])
    const search = new URLSearchParams(window.location.search)
    return search.get('item') ?? search.get('doc') ?? undefined
  } catch (_error) {
    // Restricted embedding contexts can hide location; the list stays mounted.
    return undefined
  }
}

function syncOpenedItemLocation(itemId: string | undefined): void {
  try {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (itemId === undefined) {
      url.searchParams.delete('item')
      url.searchParams.delete('doc')
      if (/^\/items\//.test(url.pathname)) url.pathname = '/'
    } else {
      url.searchParams.set('item', itemId)
    }
    window.history.replaceState(null, '', url.toString())
  } catch (_error) {
    // Query-string sync is best-effort; navigation does not depend on history.
  }
}

/**
 * Render the Matter main panel with the active view, toolbar, and states.
 * @param props - optional translator, Item client, view-state storage, and item opener.
 * @returns the main panel element.
 */
export function MatterMainPage({
  t = defaultTranslator,
  client: providedClient,
  storage,
  onOpenItem,
}: MatterMainPageProps): ReactNode {
  const [fallbackClient, setFallbackClient] = useState<ItemClient | undefined>(
    () => providedClient ?? createDefaultClient(),
  )
  const [viewState, setViewState] = useState<MatterViewState>(
    () => loadViewState(resolveStorage(storage)),
  )
  const [openedItemId, setOpenedItemId] = useState<string | undefined>(
    () => (onOpenItem === undefined ? readOpenedItemIdFromLocation() : undefined),
  )
  const [calendarMonth, setCalendarMonth] = useState<string | undefined>(undefined)
  const [progressCanvas, setProgressCanvas] = useState<ProgressCanvasState | undefined>(undefined)
  const [mapViewport, setMapViewport] = useState<MapViewportState | undefined>(undefined)
  const [mapSelectedId, setMapSelectedId] = useState<string | undefined>(undefined)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [items, setItems] = useState<readonly Item[]>([])
  const [capabilities, setCapabilities] = useState<readonly CapabilityDescriptor[]>([])
  const [reloadToken, setReloadToken] = useState(0)
  const client = providedClient ?? fallbackClient

  useEffect(() => {
    if (providedClient !== undefined) setFallbackClient(providedClient)
  }, [providedClient])

  useEffect(() => {
    saveViewState(viewState, resolveStorage(storage))
  }, [viewState, storage])

  const queryKey = useMemo(() => JSON.stringify(toItemQuery(viewState)), [viewState])

  useEffect(() => {
    if (client === undefined) return
    let cancelled = false
    setStatus('loading')
    const load = async (): Promise<void> => {
      try {
        const [capabilityList, result] = await Promise.all([
          client.capabilities(),
          client.list(toItemQuery(viewState)),
        ])
        if (cancelled) return
        setCapabilities(capabilityList)
        setItems(result.items)
        setStatus('ready')
      } catch (_error) {
        if (cancelled) return
        setStatus('error')
      }
    }
    void load()
    return () => { cancelled = true }
  }, [client, queryKey, reloadToken])

  const visibleItems = useMemo(() => {
    const filtered = filterViewItems(items, viewState)
    return sortItems(filtered, viewState.sort)
  }, [items, viewState])

  const availableColumns = useMemo(
    () => toAvailableTableColumns(items, capabilities),
    [items, capabilities],
  )

  const viewTabs = useMemo<readonly { readonly kind: MatterViewKind; readonly label: string }[]>(
    () => ITEM_VIEW_KINDS.map(kind => ({ kind, label: viewKindLabel(t, kind) })),
    [t],
  )

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number | undefined
    if (event.key === 'ArrowLeft') next = (index + ITEM_VIEW_KINDS.length - 1) % ITEM_VIEW_KINDS.length
    else if (event.key === 'ArrowRight') next = (index + 1) % ITEM_VIEW_KINDS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = ITEM_VIEW_KINDS.length - 1
    if (next === undefined) return
    event.preventDefault()
    const nextKind = ITEM_VIEW_KINDS[next]
    if (nextKind === undefined) return
    setViewState(current => switchView(current, nextKind))
    const tablist = event.currentTarget.parentElement
    tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]').item(next)?.focus()
  }

  const hasActiveFilter = viewState.query.trim() !== '' || viewState.filter.conditions.length > 0

  const retry = (): void => {
    setReloadToken(value => value + 1)
  }

  const handleCreate = (): void => {
    if (client === undefined) return
    const create = async (): Promise<void> => {
      try {
        await client.create({
          title: t('toolbar.create_title'),
          actor: LOCAL_ACTOR,
          requestId: makeRequestId(),
        })
        setReloadToken(value => value + 1)
      } catch (_error) {
        setStatus('error')
      }
    }
    void create()
  }

  const handleOpenItem = (id: string): void => {
    if (onOpenItem !== undefined) {
      onOpenItem(id)
      return
    }
    setOpenedItemId(id)
    syncOpenedItemLocation(id)
  }

  const handleBackToList = (): void => {
    setOpenedItemId(undefined)
    syncOpenedItemLocation(undefined)
  }

  const handleSortChange = (path: string): void => {
    setViewState(current =>
      current.sort.path === path
        ? toggleSortDir(current)
        : setSort(current, { path, dir: 'asc' }))
  }

  const clearAllFilters = (): void => {
    setViewState(current => setSearchQuery(clearFilter(current), ''))
  }

  const renderBody = (): ReactNode => {
    if (status === 'loading') {
      return <StateBox kind="loading" page compact={viewState.compact} t={t} />
    }
    if (status === 'error') {
      return (
        <StateBox
          kind="error"
          page
          t={t}
          actionLabel={t('state.retry')}
          onAction={retry}
        />
      )
    }
    if (visibleItems.length === 0) {
      if (hasActiveFilter) {
        return (
          <StateBox
            kind="empty"
            page
            t={t}
            title={t('state.empty_filtered_title')}
            description={t('state.empty_filtered_description')}
            actionLabel={t('state.clear_filter')}
            onAction={clearAllFilters}
          />
        )
      }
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
    if (viewState.view === 'table') {
      return (
        <TableView
          items={visibleItems}
          descriptors={capabilities}
          viewState={viewState}
          onSortChange={handleSortChange}
          onOpenItem={handleOpenItem}
          t={t}
        />
      )
    }
    if (viewState.view === 'board') {
      return (
        <BoardView
          items={visibleItems}
          descriptors={capabilities}
          viewState={viewState}
          onOpenItem={handleOpenItem}
          t={t}
        />
      )
    }
    if (viewState.view === 'progress') {
      return (
        <ProgressView
          items={visibleItems}
          descriptors={capabilities}
          viewState={viewState}
          onOpenItem={handleOpenItem}
          canvas={progressCanvas}
          onCanvasChange={setProgressCanvas}
          t={t}
        />
      )
    }
    if (viewState.view === 'calendar') {
      return (
        <CalendarView
          items={visibleItems}
          descriptors={capabilities}
          viewState={viewState}
          onOpenItem={handleOpenItem}
          month={calendarMonth}
          onMonthChange={setCalendarMonth}
          t={t}
        />
      )
    }
    if (viewState.view === 'card') {
      return (
        <CardView
          items={visibleItems}
          descriptors={capabilities}
          viewState={viewState}
          onOpenItem={handleOpenItem}
          t={t}
        />
      )
    }
    if (viewState.view === 'map') {
      return (
        <MapView
          items={visibleItems}
          descriptors={capabilities}
          viewState={viewState}
          onOpenItem={handleOpenItem}
          selectedId={mapSelectedId}
          onSelect={setMapSelectedId}
          viewport={mapViewport}
          onViewportChange={setMapViewport}
          t={t}
        />
      )
    }
    return (
      <ListView
        items={visibleItems}
        viewState={viewState}
        descriptors={capabilities}
        onOpenItem={handleOpenItem}
        t={t}
      />
    )
  }

  if (openedItemId !== undefined && onOpenItem === undefined) {
    return (
      <DocumentDetailPage
        t={t}
        {...(client === undefined ? {} : { client })}
        itemId={openedItemId}
        onBack={handleBackToList}
      />
    )
  }

  return (
    <main className={css.root} data-matter-main="items">
      <div className={css.frame}>
        <header className={css.header}>
          <div className={css.headerBar}>
            <div className={css.heading}>
              <h1 className={css.title}>{t('panel.title')}</h1>
              <p className={css.intro}>{t('panel.description')}</p>
            </div>
            <div className={css.headerActions}>
              <Button
                type="button"
                variant="primary"
                size="sm"
                className={css.createBtn}
                icon={<IconPlusOutlineRegular size={14} />}
                disabled={client === undefined}
                onClick={handleCreate}
              >
                {t('toolbar.create')}
              </Button>
            </div>
            <div className={css.tabsWrap} data-view-tabs="">
              <div
                className={css.tabs}
                role="tablist"
                aria-label={t('view.switch_label')}
              >
                {viewTabs.map((tab, index) => (
                  <button
                    key={tab.kind}
                    type="button"
                    role="tab"
                    id={'matter-view-' + tab.kind}
                    className={css.tab}
                    data-view-tab={tab.kind}
                    aria-controls="matter-view-panel"
                    aria-selected={viewState.view === tab.kind}
                    tabIndex={viewState.view === tab.kind ? 0 : -1}
                    onClick={() => { setViewState(current => switchView(current, tab.kind)) }}
                    onKeyDown={(event) => { handleTabKeyDown(event, index) }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>
        <ViewToolbar
          count={visibleItems.length}
          viewState={viewState}
          availableColumns={availableColumns}
          capabilities={capabilities}
          onViewStateChange={setViewState}
          onCreate={handleCreate}
          t={t}
        />
        <section
          className={css.body}
          id="matter-view-panel"
          role="tabpanel"
          aria-labelledby={'matter-view-' + viewState.view}
        >
          {renderBody()}
        </section>
      </div>
    </main>
  )
}
