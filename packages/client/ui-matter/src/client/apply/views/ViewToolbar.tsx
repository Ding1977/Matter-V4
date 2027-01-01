/**
 * List-view toolbar actions aligned to the Linear view bar: collapsible
 * search, filter and display icon buttons with popovers, and refresh with
 * spinner. Filter and display panels open in anchored popovers backed by the
 * shared MenuSurface material.
 *
 * @module @matter/ui-matter/client/apply/views/ViewToolbar
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Funnel, SlidersHorizontal } from 'lucide-react'
import type { CapabilityDescriptor, MatterViewState } from '../../contract/index.ts'
import {
  createDefaultViewState,
  setSearchQuery,
  type TableColumnModel,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { DisplayPanel } from './DisplayPanel.tsx'
import { FilterPanel } from './FilterPanel.tsx'
import { Popover } from './Popover.tsx'
import { SearchField } from './SearchField.tsx'
import { buildFilterFields } from './view-helpers.tsx'
import css from './toolbar.module.css'

/** Props the toolbar receives. */
export interface ViewToolbarProps {
  /** Active view state; search updates it through the callback. */
  readonly viewState: MatterViewState
  /** Available table columns from built-in paths and attached capabilities. */
  readonly availableColumns: readonly TableColumnModel[]
  /** Capability descriptors used by the filter and display panels. */
  readonly capabilities: readonly CapabilityDescriptor[]
  /** Replace the view state. */
  readonly onViewStateChange: (next: MatterViewState) => void
  /** Refresh capabilities and the current list query. */
  readonly onRefresh: () => void
  /** Whether a refresh is in flight. */
  readonly refreshing: boolean
  /** Matter translator. */
  readonly t: Translate
}

/**
 * Render the view toolbar icon actions: search, filter, display, and refresh.
 * @param props - view state, columns, descriptors, callbacks, and translator.
 * @returns the toolbar element.
 */
export function ViewToolbar({
  viewState,
  availableColumns,
  capabilities,
  onViewStateChange,
  onRefresh,
  refreshing,
  t,
}: ViewToolbarProps): ReactNode {
  const [filterOpen, setFilterOpen] = useState(false)
  const [displayOpen, setDisplayOpen] = useState(false)
  const [searchExpanded, setSearchExpanded] = useState(viewState.query !== '')
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const filterFields = useMemo(() => buildFilterFields(t, capabilities), [t, capabilities])
  const filterCount = viewState.filter.conditions.length
  const defaults = createDefaultViewState()
  const displayChanged = viewState.groupBy !== defaults.groupBy
    || viewState.sort.path !== defaults.sort.path
    || viewState.sort.dir !== defaults.sort.dir
    || viewState.compact !== defaults.compact
    || viewState.showEmptyGroups !== defaults.showEmptyGroups
    || viewState.collapsedGroups.length > 0
    || viewState.listProperties.length !== defaults.listProperties.length
    || viewState.listProperties.some(id => !defaults.listProperties.includes(id))
    || viewState.properties.length !== defaults.properties.length
    || viewState.properties.some(path => !defaults.properties.includes(path))
  const filterLabel = filterCount > 0
    ? t('toolbar.filter_count', { count: filterCount })
    : t('toolbar.filter')

  useEffect(() => {
    if (searchExpanded) searchInputRef.current?.focus()
  }, [searchExpanded])

  return (
    <div className={css.toolbar} data-matter-toolbar="">
      <div className={css.actions}>
        <Tooltip side="bottom" portal label={t('toolbar.search_label')}>
          <Button
            ref={searchToggleRef}
            type="button"
            variant="ghost"
            size="sm"
            className={css.iconBtn}
            data-search-toggle=""
            data-open={searchExpanded ? 'true' : 'false'}
            aria-label={t('toolbar.search_label')}
            aria-expanded={searchExpanded}
            icon={<IconSearchOutlineRegular size={15} />}
            onClick={() => {
              setSearchExpanded(open => !open)
            }}
          />
        </Tooltip>
        {searchExpanded
          ? (
            <div
              className={css.searchWrap}
              data-open="true"
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                onViewStateChange(setSearchQuery(viewState, ''))
                setSearchExpanded(false)
                searchToggleRef.current?.focus()
              }}
            >
              <SearchField
                className={css.search}
                inputRef={searchInputRef}
                label={t('toolbar.search_label')}
                placeholder={t('toolbar.search_placeholder')}
                value={viewState.query}
                onChange={(value) => { onViewStateChange(setSearchQuery(viewState, value)) }}
                clearLabel={t('toolbar.search_clear')}
                onClear={() => {
                  onViewStateChange(setSearchQuery(viewState, ''))
                  searchInputRef.current?.focus()
                }}
              />
            </div>
          )
          : null}
        <Popover
          open={filterOpen}
          onOpenChange={(open) => {
            setFilterOpen(open)
            if (open) setDisplayOpen(false)
          }}
          label={t('filter.title')}
          width={344}
          align="end"
          trigger={(toggle) => (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={css.iconBtn}
              data-filter-button=""
              aria-label={filterLabel}
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
              onClick={toggle}
            >
              <span className={css.iconWrap}>
                <Funnel size={15} strokeWidth={1.5} aria-hidden="true" />
                {filterCount > 0 ? <span className={css.badge}>{filterCount}</span> : null}
              </span>
            </Button>
          )}
        >
          <FilterPanel
            filter={viewState.filter}
            fields={filterFields}
            onChange={(filter) => { onViewStateChange({ ...viewState, filter }) }}
            t={t}
          />
        </Popover>
        <Popover
          open={displayOpen}
          onOpenChange={(open) => {
            setDisplayOpen(open)
            if (open) setFilterOpen(false)
          }}
          label={t('display.title')}
          width={344}
          align="end"
          trigger={(toggle) => (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={css.iconBtn}
              data-display-button=""
              aria-label={t('toolbar.display')}
              aria-haspopup="dialog"
              aria-expanded={displayOpen}
              onClick={toggle}
            >
              <span className={css.iconWrap}>
                <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
                {displayChanged ? <span className={css.indicator} aria-hidden="true" /> : null}
              </span>
            </Button>
          )}
        >
          <DisplayPanel
            state={viewState}
            columns={availableColumns}
            capabilities={capabilities}
            onChange={onViewStateChange}
            t={t}
          />
        </Popover>
        <Tooltip side="bottom" portal label={t('toolbar.refresh')}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={css.iconBtn}
            data-refresh-button=""
            data-refreshing={refreshing ? 'true' : 'false'}
            aria-label={t('toolbar.refresh')}
            disabled={refreshing}
            icon={<IconRefreshOutlineRegular size={15} className={clsx(refreshing && css.spinning)} />}
            onClick={onRefresh}
          />
        </Tooltip>
      </div>
    </div>
  )
}
