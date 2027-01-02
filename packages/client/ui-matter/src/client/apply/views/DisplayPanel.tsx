/**
 * Display settings panel aligned to v3: an icon view-type grid, grouping and
 * ordering rows, empty groups and compact switches, a List options section, a
 * wrap-flow grid of display property pills, and a footer reset button.
 * Dropdowns, switches, pills, and buttons use the official DSH primitives.
 *
 * @module @matter/ui-matter/client/apply/views/DisplayPanel
 */
import type { ReactNode } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  Pill,
  Switch,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  Calendar,
  ChartGantt,
  LayoutGrid,
  List,
  Map as MapIcon,
  SquareKanban,
  Table2,
} from 'lucide-react'
import type {
  CapabilityDescriptor,
  MatterViewKind,
  MatterViewState,
  ViewGroupBy,
} from '../../contract/index.ts'
import {
  ITEM_VIEW_KINDS,
  LIST_PROPERTY_ORDER,
  PRIORITY_FIELD_PATH,
  resetDisplay,
  setCompact,
  setGroupBy,
  setShowEmptyGroups,
  setSort,
  switchView,
  toggleListProperty,
  toggleProperty,
  toggleSortDir,
  type TableColumnModel,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { SelectMenu } from './SelectMenu.tsx'
import {
  capabilityFieldOptions,
  fieldLabel,
  listPropertyLabel,
  viewKindLabel,
} from './view-helpers.tsx'
import css from './panels.module.css'

/** Props the display panel receives. */
export interface DisplayPanelProps {
  /** Active view state. */
  readonly state: MatterViewState
  /** Available table columns from built-in paths and attached capabilities. */
  readonly columns: readonly TableColumnModel[]
  /** Capability descriptors used for sort and grouping options. */
  readonly capabilities: readonly CapabilityDescriptor[]
  /** Replace the view state. */
  readonly onChange: (next: MatterViewState) => void
  /** Matter translator. */
  readonly t: Translate
}

function viewTypeIcon(kind: MatterViewKind): ReactNode {
  if (kind === 'list') return <List size={14} strokeWidth={1.5} aria-hidden="true" />
  if (kind === 'table') return <Table2 size={14} strokeWidth={1.5} aria-hidden="true" />
  if (kind === 'board') return <SquareKanban size={14} strokeWidth={1.5} aria-hidden="true" />
  if (kind === 'progress') return <ChartGantt size={14} strokeWidth={1.5} aria-hidden="true" />
  if (kind === 'calendar') return <Calendar size={14} strokeWidth={1.5} aria-hidden="true" />
  if (kind === 'card') return <LayoutGrid size={14} strokeWidth={1.5} aria-hidden="true" />
  return <MapIcon size={14} strokeWidth={1.5} aria-hidden="true" />
}

/**
 * Render the display settings panel.
 * @param props - view state, available columns, descriptors, change callback, and translator.
 * @returns the panel content.
 */
export function DisplayPanel({
  state,
  columns,
  capabilities,
  onChange,
  t,
}: DisplayPanelProps): ReactNode {
  const priorityOption = { value: PRIORITY_FIELD_PATH, label: t('field.priority') }
  const fieldOptions = capabilityFieldOptions(t, capabilities)
    .filter(option => option.value !== PRIORITY_FIELD_PATH)
  const sortOptions = [
    { value: 'createdAt', label: t('field.createdAt') },
    { value: 'updatedAt', label: t('field.updatedAt') },
    { value: 'title', label: t('field.title') },
    { value: 'status', label: t('field.status') },
    priorityOption,
    ...fieldOptions.map(option => ({ value: option.value, label: option.label })),
  ]
  const groupOptions = [
    { value: 'none', label: t('display.group_none') },
    { value: 'status', label: t('field.status') },
    priorityOption,
    ...fieldOptions
      .filter(option => option.type !== 'string[]' && option.type !== 'object')
      .map(option => ({ value: option.value, label: option.label })),
  ]
  const sortDirLabel = state.sort.dir === 'desc' ? t('display.sort_desc') : t('display.sort_asc')
  const listMode = state.view === 'list'

  return (
    <div className={css.panel} data-matter-panel="display">
      <div className={css.section}>
        <div className={css.viewTypeGrid} role="group" aria-label={t('view.switch_label')}>
          {ITEM_VIEW_KINDS.map(kind => (
            <button
              key={kind}
              type="button"
              className={css.viewTypeBtn}
              aria-pressed={state.view === kind}
              data-display-tab={kind}
              onClick={() => { onChange(switchView(state, kind)) }}
            >
              {viewTypeIcon(kind)}
              {viewKindLabel(t, kind)}
            </button>
          ))}
        </div>
      </div>
      <div className={css.section}>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('display.group_by')}</span>
          <SelectMenu
            label={t('display.group_by')}
            value={state.groupBy}
            options={groupOptions}
            onChange={(value) => { onChange(setGroupBy(state, value as ViewGroupBy)) }}
            className={css.rowSelect}
          />
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('display.sort_by')}</span>
          <div className={css.range}>
            <Tooltip side="bottom" portal label={sortDirLabel}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={css.dirBtn}
                aria-label={sortDirLabel}
                icon={state.sort.dir === 'desc'
                  ? <IconChevronDownOutlineRegular size={14} />
                  : <IconChevronUpOutlineRegular size={14} />}
                onClick={() => { onChange(toggleSortDir(state)) }}
              />
            </Tooltip>
            <SelectMenu
              label={t('display.sort_by')}
              value={state.sort.path}
              options={sortOptions}
              onChange={(value) => { onChange(setSort(state, { path: value, dir: state.sort.dir })) }}
              className={css.sortSelect}
            />
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('display.show_empty_groups')}</span>
          <Switch
            checked={state.showEmptyGroups}
            label={t('display.show_empty_groups')}
            onChange={(next) => { onChange(setShowEmptyGroups(state, next)) }}
          />
        </div>
      </div>
      <div className={css.section}>
        <h3 className={css.sectionTitle}>{t('display.list_options')}</h3>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('display.compact')}</span>
          <Switch
            checked={state.compact}
            label={t('display.compact')}
            onChange={(next) => { onChange(setCompact(state, next)) }}
          />
        </div>
      </div>
      <div className={css.section}>
        <h3 className={css.sectionTitle}>{t('display.properties')}</h3>
        <div className={css.chips}>
          {listMode
            ? LIST_PROPERTY_ORDER.map(id => {
              const active = state.listProperties.includes(id)
              return (
                <Pill
                  key={id}
                  active={active}
                  aria-pressed={active}
                  data-list-property={id}
                  className={css.propChip}
                  onClick={() => { onChange(toggleListProperty(state, id)) }}
                >
                  {listPropertyLabel(t, id)}
                </Pill>
              )
            })
            : columns.map(column => {
              const active = state.properties.includes(column.path)
              const label = fieldLabel(t, column.path, column.label)
              return (
                <Pill
                  key={column.path}
                  active={active}
                  aria-pressed={active}
                  data-property-chip={column.path}
                  className={css.propChip}
                  onClick={() => { onChange(toggleProperty(state, column.path)) }}
                >
                  {label}
                </Pill>
              )
            })}
        </div>
      </div>
      <div className={css.panelFooter}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={css.resetBtn}
          onClick={() => { onChange(resetDisplay(state)) }}
        >
          {t('display.reset')}
        </Button>
      </div>
    </div>
  )
}
