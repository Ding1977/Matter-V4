/**
 * Filter panel aligned to Linear: a searchable ghost field picker, a value
 * submenu for enum/status/priority fields, AND / OR logic, editable ghost
 * condition rows (field, operator, value, remove), and a clear action footer.
 *
 * @module @matter/ui-matter/client/apply/views/FilterPanel
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import {
  Button,
  IconCloseOutlineRegular,
  IconSearchOutlineRegular,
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
import { PRIORITY_FIELD_PATH, formatItemNumber } from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { PriorityGlyph } from './PriorityGlyph.tsx'
import { SelectMenu } from './SelectMenu.tsx'
import { StatusGlyph } from './StatusGlyph.tsx'
import {
  conditionValueDisplay,
  isItemStatus,
  isPriorityLevel,
  opLabel,
  priorityLabel,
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

type PickerStage =
  | { readonly kind: 'fields' }
  | { readonly kind: 'value'; readonly path: string }

function fieldIcon(path: string): ReactNode {
  if (path === 'status') return <StatusGlyph status="todo" />
  if (path === PRIORITY_FIELD_PATH) return <PriorityGlyph priority="medium" />
  if (path === 'title') return <Type size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path === 'id') return <Hash size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path.endsWith('.assignee')) return <User size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path.startsWith('schedule.')) return <Calendar size={14} strokeWidth={1.5} aria-hidden="true" />
  if (path === 'progress' || path.endsWith('.progress')) return <Gauge size={14} strokeWidth={1.5} aria-hidden="true" />
  return <Boxes size={14} strokeWidth={1.5} aria-hidden="true" />
}

function optionIcon(spec: FilterFieldSpec, value: string): ReactNode {
  if (spec.path === 'status' && isItemStatus(value)) return <StatusGlyph status={value} />
  if (spec.path === PRIORITY_FIELD_PATH && isPriorityLevel(value)) return <PriorityGlyph priority={value} />
  return undefined
}

function optionLabel(t: Translate, spec: FilterFieldSpec, option: { readonly value: string; readonly label: string }): string {
  if (spec.path === PRIORITY_FIELD_PATH && isPriorityLevel(option.value)) return priorityLabel(t, option.value)
  return option.label
}

/**
 * Render the filter condition builder.
 * @param props - filter value, field specs, change callback, and translator.
 * @returns the panel content.
 */
export function FilterPanel({ filter, fields, onChange, t }: FilterPanelProps): ReactNode {
  const first = fields[0]
  const [stage, setStage] = useState<PickerStage | null>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [pendingFocusIndex, setPendingFocusIndex] = useState<number | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const suppressOpenRef = useRef(false)
  const valueInputRefs = useRef(new Map<number, HTMLInputElement>())

  useEffect(() => {
    if (pendingFocusIndex === undefined) return
    valueInputRefs.current.get(pendingFocusIndex)?.focus()
    setPendingFocusIndex(undefined)
  }, [pendingFocusIndex, filter.conditions.length])

  const needle = query.trim().toLowerCase()
  const filteredFields = needle === ''
    ? fields
    : fields.filter(field => field.label.toLowerCase().includes(needle))
  const valueSpec = stage?.kind === 'value' ? fields.find(field => field.path === stage.path) : undefined
  const valueOptions = valueSpec?.options ?? []
  const activeFields = stage?.kind === 'value' ? valueOptions : filteredFields
  const boundedIndex = activeFields.length === 0 ? 0 : Math.min(activeIndex, activeFields.length - 1)

  const patchCondition = (index: number, patch: Partial<FieldPredicate>): void => {
    onChange({
      ...filter,
      conditions: filter.conditions.map((condition, position) =>
        position === index ? { ...condition, ...patch } : condition),
    })
  }
  const addConditionFor = (spec: FilterFieldSpec, value: unknown): void => {
    onChange({
      ...filter,
      conditions: [...filter.conditions, { path: spec.path, op: spec.defaultOp, value }],
    })
  }
  const chooseField = (spec: FilterFieldSpec): void => {
    setQuery('')
    setActiveIndex(0)
    if (spec.kind === 'select') {
      setStage({ kind: 'value', path: spec.path })
      return
    }
    addConditionFor(spec, '')
    setPendingFocusIndex(filter.conditions.length)
    setStage(null)
  }
  const focusAddInput = (): void => {
    suppressOpenRef.current = true
    inputRef.current?.focus()
    suppressOpenRef.current = false
  }
  const chooseValue = (spec: FilterFieldSpec, value: string): void => {
    addConditionFor(spec, toPredicateValue(spec, value))
    setStage(null)
    setQuery('')
    setActiveIndex(0)
    focusAddInput()
  }
  const closePicker = (): void => {
    setStage(null)
    setQuery('')
    setActiveIndex(0)
    focusAddInput()
  }
  const removeCondition = (index: number): void => {
    onChange({ ...filter, conditions: filter.conditions.filter((_condition, position) => position !== index) })
  }
  const clear = (): void => {
    onChange({ ...filter, conditions: [] })
  }

  const handlePickerKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      if (stage !== null) {
        event.preventDefault()
        event.stopPropagation()
        closePicker()
      }
      return
    }
    if (activeFields.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setStage(current => current ?? { kind: 'fields' })
      setActiveIndex(current => (boundedIndex + 1) % activeFields.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setStage(current => current ?? { kind: 'fields' })
      setActiveIndex(current => (boundedIndex - 1 + activeFields.length) % activeFields.length)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(activeFields.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (stage?.kind === 'value' && valueSpec !== undefined) {
        const option = valueOptions[boundedIndex]
        if (option !== undefined) chooseValue(valueSpec, option.value)
        return
      }
      const field = filteredFields[boundedIndex]
      if (field !== undefined) chooseField(field)
    }
  }

  const renderValuePicker = (spec: FilterFieldSpec): ReactNode => (
    <ul
      className={css.fieldList}
      role="listbox"
      aria-label={t('filter.value')}
      data-filter-value-list=""
    >
      {spec.options.map((option, index) => (
        <li key={option.value}>
          <button
            type="button"
            role="option"
            aria-selected={index === boundedIndex}
            className={css.fieldRow}
            data-filter-value={option.value}
            onMouseEnter={() => { setActiveIndex(index) }}
            onClick={() => { chooseValue(spec, option.value) }}
          >
            <span className={css.fieldIcon} aria-hidden="true">
              {optionIcon(spec, option.value) ?? <span />}
            </span>
            <span className={css.fieldLabel}>{option.label}</span>
          </button>
        </li>
      ))}
    </ul>
  )

  const renderFieldPicker = (): ReactNode => (
    <ul
      className={css.fieldList}
      role="listbox"
      aria-label={t('filter.field')}
      data-filter-field-list=""
    >
      {filteredFields.map((field, index) => (
        <li key={field.path}>
          <button
            type="button"
            role="option"
            aria-selected={index === boundedIndex}
            className={css.fieldRow}
            data-filter-field={field.path}
            onMouseEnter={() => { setActiveIndex(index) }}
            onClick={() => { chooseField(field) }}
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
  )

  return (
    <div className={css.panel} data-matter-panel="filter">
      <div className={css.section}>
        <div className={css.filterSearch}>
          <span className={css.filterSearchIcon} aria-hidden="true">
            <IconSearchOutlineRegular size={14} />
          </span>
          <input
            ref={inputRef}
            type="text"
            className={css.filterSearchInput}
            data-filter-add=""
            aria-label={t('filter.add')}
            placeholder={t('filter.add')}
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value)
              setStage({ kind: 'fields' })
              setActiveIndex(0)
            }}
            onFocus={() => {
              if (suppressOpenRef.current) return
              setStage({ kind: 'fields' })
              setActiveIndex(0)
            }}
            onClick={() => {
              if (stage === null) setStage({ kind: 'fields' })
            }}
            onKeyDown={handlePickerKeyDown}
          />
        </div>
        {stage?.kind === 'fields' && fields.length > 0 ? renderFieldPicker() : null}
        {stage?.kind === 'value' && valueSpec !== undefined ? renderValuePicker(valueSpec) : null}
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
          ? <p className={css.hint}>{t('filter.empty')}</p>
          : (
            <div className={css.conditions}>
              {filter.conditions.map((condition, index) => {
                const spec = fields.find(field => field.path === condition.path) ?? first
                if (spec === undefined) return null
                return (
                  <div className={css.filterRow} key={condition.path + '-' + String(index)} data-filter-condition={index}>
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
                              label: optionLabel(t, spec, option),
                              ...(optionIcon(spec, option.value) === undefined
                                ? {}
                                : { icon: optionIcon(spec, option.value) }),
                            })),
                          ]}
                          onChange={(value) => { patchCondition(index, { value: toPredicateValue(spec, value) }) }}
                          className={css.filterSelect}
                        />
                      )
                      : (
                        <Input
                          ref={(element) => {
                            if (element === null) valueInputRefs.current.delete(index)
                            else valueInputRefs.current.set(index, element)
                          }}
                          type="text"
                          className={css.filterInput}
                          aria-label={t('filter.value')}
                          placeholder={t('filter.value_placeholder')}
                          value={spec.path === 'id'
                            ? formatItemNumber(conditionValueDisplay(condition.value))
                            : conditionValueDisplay(condition.value)}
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
