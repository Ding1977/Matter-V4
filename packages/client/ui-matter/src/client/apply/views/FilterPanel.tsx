/**
 * Filter panel aligned to Linear: an Add filter input row, AND / OR logic,
 * either an attribute list with icons for quick field add or the editable
 * condition rows (field, operator, value, remove), and a clear action footer.
 *
 * @module @matter/ui-matter/client/apply/views/FilterPanel
 */
import type { ReactNode } from 'react'
import {
  Button,
  IconCloseOutlineRegular,
  IconPlusOutlineRegular,
  IconTrashOutlineRegular,
  Input,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  Boxes,
  Calendar,
  ChevronRight,
  Gauge,
  Hash,
  Type,
  User,
} from 'lucide-react'
import type { FieldPredicate, PredicateOp, ViewFilter } from '../../contract/index.ts'
import type { Translate } from '../locale.ts'
import { SelectMenu } from './SelectMenu.tsx'
import { StatusGlyph } from './StatusGlyph.tsx'
import {
  conditionValueDisplay,
  isItemStatus,
  opLabel,
  toPredicateValue,
  type FilterFieldSpec,
} from './view-helpers.tsx'
import css from './panels.module.css'

/** Props the filter panel receives. */
export interface FilterPanelProps {
  /** Current filter conditions and logic. */
  readonly filter: ViewFilter
  /** Field specifications derived from capability descriptors. */
  readonly fields: readonly FilterFieldSpec[]
  /** Replace the filter value. */
  readonly onChange: (next: ViewFilter) => void
  /** Matter translator. */
  readonly t: Translate
}

function fieldIcon(path: string): ReactNode {
  if (path === 'status') return <StatusGlyph status="todo" />
  if (path === 'title') return <Type size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path === 'id') return <Hash size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path.endsWith('.assignee')) return <User size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path.startsWith('schedule.')) return <Calendar size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path === 'progress' || path.endsWith('.progress')) return <Gauge size={14} strokeWidth={1.5} aria-hidden="true" />
  return <Boxes size={14} strokeWidth={1.5} aria-hidden="true" />
}

/**
 * Render the filter condition builder.
 * @param props - filter value, field specs, change callback, and translator.
 * @returns the panel content.
 */
export function FilterPanel({ filter, fields, onChange, t }: FilterPanelProps): ReactNode {
  const first = fields[0]
  const patchCondition = (index: number, patch: Partial<FieldPredicate>): void => {
    onChange({
      ...filter,
      conditions: filter.conditions.map((condition, position) =>
        position === index ? { ...condition, ...patch } : condition),
    })
  }
  const addConditionFor = (spec: FilterFieldSpec): void => {
    const initialValue = spec.kind === 'select' ? (spec.options[0]?.value ?? '') : ''
    onChange({
      ...filter,
      conditions: [...filter.conditions, { path: spec.path, op: spec.defaultOp, value: initialValue }],
    })
  }
  const addCondition = (): void => {
    if (first !== undefined) addConditionFor(first)
  }
  const removeCondition = (index: number): void => {
    onChange({ ...filter, conditions: filter.conditions.filter((_condition, position) => position !== index) })
  }
  const clear = (): void => {
    onChange({ ...filter, conditions: [] })
  }

  return (
    <div className={css.panel} data-matter-panel="filter">
      <div className={css.section}>
        <button
          type="button"
          className={css.addFilter}
          data-filter-add=""
          onClick={addCondition}
        >
          <IconPlusOutlineRegular size={14} />
          <span className={css.addFilterText}>{t('filter.add')}</span>
        </button>
        <div className={css.logicRow}>
          <span className={css.logicLabel}>{t('filter.logic_label')}</span>
          <SelectMenu
            label={t('filter.logic_label')}
            value={filter.logic}
            options={[
              { value: 'and', label: t('filter.logic_and') },
              { value: 'or', label: t('filter.logic_or') },
            ]}
            onChange={(value) => { onChange({ ...filter, logic: value === 'or' ? 'or' : 'and' }) }}
            className={css.logicSelect}
          />
          <span className={css.conditionCount}>{t('filter.condition_count', { count: filter.conditions.length })}</span>
        </div>
        {filter.conditions.length === 0
          ? (
            <>
              <p className={css.hint}>{t('filter.empty')}</p>
              {fields.length === 0
                ? null
                : (
                  <ul className={css.fieldList} aria-label={t('filter.field')}>
                    {fields.map(field => (
                      <li key={field.path}>
                        <button
                          type="button"
                          className={css.fieldRow}
                          data-filter-field={field.path}
                          onClick={() => { addConditionFor(field) }}
                        >
                          <span className={css.fieldIcon} data-filter-field-icon="">{fieldIcon(field.path)}</span>
                          <span className={css.fieldLabel} data-filter-field-label="">{field.label}</span>
                          <span className={css.fieldChevron} aria-hidden="true">
                            <ChevronRight size={14} strokeWidth={1.5} />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </>
          )
          : (
            <div className={css.conditions}>
              {filter.conditions.map((condition, index) => {
                const spec = fields.find(field => field.path === condition.path) ?? first
                if (spec === undefined) return null
                return (
                  <div className={css.filterRow} key={condition.path + '-' + String(index)} data-filter-condition="">
                    <SelectMenu
                      label={t('filter.field')}
                      value={spec.path}
                      options={fields.map(field => ({
                        value: field.path,
                        label: field.label,
                        icon: fieldIcon(field.path),
                      }))}
                      onChange={(value) => {
                        const nextSpec = fields.find(field => field.path === value) ?? spec
                        const nextValue = nextSpec.kind === 'select' ? (nextSpec.options[0]?.value ?? '') : ''
                        patchCondition(index, { path: nextSpec.path, op: nextSpec.defaultOp, value: nextValue })
                      }}
                      className={css.filterSelect}
                    />
                    <SelectMenu
                      label={t('filter.operator')}
                      value={condition.op}
                      options={spec.ops.map(op => ({ value: op, label: opLabel(t, op) }))}
                      onChange={(value) => { patchCondition(index, { op: value as PredicateOp }) }}
                      className={css.filterSelect}
                    />
                    {spec.kind === 'select'
                      ? (
                        <SelectMenu
                          label={t('filter.value')}
                          value={conditionValueDisplay(condition.value)}
                          options={[
                            { value: '', label: t('filter.choose_value') },
                            ...spec.options.map(option => ({
                              ...option,
                              ...(spec.path === 'status' && isItemStatus(option.value)
                                ? { icon: <StatusGlyph status={option.value} /> }
                                : {}),
                            })),
                          ]}
                          onChange={(value) => { patchCondition(index, { value: toPredicateValue(spec, value) }) }}
                          className={css.filterSelect}
                        />
                      )
                      : (
                        <Input
                          type="text"
                          className={css.filterInput}
                          aria-label={t('filter.value')}
                          placeholder={t('filter.value_placeholder')}
                          value={conditionValueDisplay(condition.value)}
                          onChange={(event) => {
                            patchCondition(index, { value: toPredicateValue(spec, event.currentTarget.value) })
                          }}
                        />
                      )}
                    <Tooltip side="bottom" portal label={t('filter.remove')}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={css.removeBtn}
                        aria-label={t('filter.remove')}
                        icon={<IconTrashOutlineRegular size={14} />}
                        onClick={() => { removeCondition(index) }}
                      />
                    </Tooltip>
                  </div>
                )
              })}
            </div>
          )}
      </div>
      {filter.conditions.length > 0
        ? (
          <div className={css.footer}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={css.footerBtn}
              icon={<IconCloseOutlineRegular size={14} />}
              onClick={clear}
            >
              {t('filter.clear')}
            </Button>
          </div>
        )
        : null}
    </div>
  )
}
