/**
 * Toolbar for the Matter main views: item count, search, filter and display
 * popovers, compact density toggle, and create action. Filter and display
 * panels open in anchored popovers backed by the shared MenuSurface material.
 *
 * @module @matter/ui-matter/client/apply/views/ViewToolbar
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AlignJustify, Funnel, SlidersHorizontal } from 'lucide-react'
import type { CapabilityDescriptor, MatterViewState } from '../../contract/index.ts'
import {
  createDefaultViewState,
  setCompact,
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
  /** Visible item count for the current query and search. */
  readonly count: number
  /** Active view state; search and compact toggles update it through the callback. */
  readonly viewState: MatterViewState
  /** Available table columns from built-in paths and attached capabilities. */
  readonly availableColumns: readonly TableColumnModel[]
  /** Capability descriptors used by the filter and display panels. */
  readonly capabilities: readonly CapabilityDescriptor[]
  /** Replace the view state. */
  readonly onViewStateChange: (next: MatterViewState) => void
  /** Create a new item. */
  readonly onCreate: () => void
  /** Matter translator. */
  readonly t: Translate
}

/**
 * Render the view toolbar with search, filter, display, density, and create actions.
 * @param props - count, view state, columns, descriptors, callbacks, and translator.
 * @returns the toolbar element.
 */
export function ViewToolbar({
  count,
  viewState,
  availableColumns,
  capabilities,
  onViewStateChange,
  onCreate,
  t,
}: ViewToolbarProps): ReactNode {
  const [filterOpen, setFilterOpen] = useState(false)
  const [displayOpen, setDisplayOpen] = useState(false)
  const [searchExpanded, setSearchExpanded] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const filterFields = useMemo(() => buildFilterFields(t, capabilities), [t, capabilities])
  const filterCount = viewState.filter.conditions.length
  const searchOpen = searchExpanded || viewState.query !== ''
  const defaults = createDefaultViewState()
  const displayChanged = viewState.groupBy !== defaults.groupBy
    || viewState.sort.path !== defaults.sort.path
    || viewState.sort.dir !== defaults.sort.dir
    || viewState.compact !== defaults.compact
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
      <div className={css.leading}>
        <span className={css.count}>{t('toolbar.count', { count })}</span>
      </div>
      <div className={css.actions}>
        <Tooltip side="bottom" portal label={t('toolbar.search_label')}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={css.searchToggle}
            data-open={searchOpen ? 'true' : 'false'}
            aria-label={t('toolbar.search_label')}
            aria-expanded={searchOpen}
            icon={<IconSearchOutlineRegular size={14} />}
            onClick={() => { setSearchExpanded(true) }}
          />
        </Tooltip>
        <div className={css.searchWrap} data-open={searchOpen ? 'true' : 'false'}>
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
              setSearchExpanded(false)
            }}
          />
        </div>
        <Popover
          open={filterOpen}
          onOpenChange={(open) => {
            setFilterOpen(open)
            if (open) setDisplayOpen(false)
          }}
          label={t('filter.title')}
          width={340}
          align="end"
          trigger={(toggle) => (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={css.action}
              aria-label={filterLabel}
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
              icon={<Funnel size={14} strokeWidth={1.5} aria-hidden="true" />}
              onClick={toggle}
            >
              <span>{t('toolbar.filter')}</span>
              {filterCount > 0 ? <span className={css.badge}>{filterCount}</span> : null}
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
          width={340}
          align="end"
          trigger={(toggle) => (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={css.action}
              aria-label={t('toolbar.display')}
              aria-haspopup="dialog"
              aria-expanded={displayOpen}
              icon={<SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />}
              onClick={toggle}
            >
              <span>{t('toolbar.display')}</span>
              {displayChanged ? <span className={css.indicator} aria-hidden="true" /> : null}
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
        <Tooltip side="bottom" portal label={t('display.compact')}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={css.iconBtn}
            aria-label={t('display.compact')}
            aria-pressed={viewState.compact}
            icon={<AlignJustify size={14} strokeWidth={1.5} aria-hidden="true" />}
            onClick={() => { onViewStateChange(setCompact(viewState, !viewState.compact)) }}
          />
        </Tooltip>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={css.action}
          icon={<IconPlusOutlineRegular size={14} />}
          onClick={onCreate}
        >
          {t('toolbar.create')}
        </Button>
      </div>
    </div>
  )
}
