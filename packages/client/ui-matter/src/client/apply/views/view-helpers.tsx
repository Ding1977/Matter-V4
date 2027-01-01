/**
 * Pure helpers shared by the Matter main-panel views: localized labels for
 * built-in fields, statuses, and predicate operators; status-dot mapping;
 * filter field specifications derived from capability descriptors; predicate
 * value parsing; short date formatting; and request ids.
 *
 * @module @matter/ui-matter/client/apply/views/view-helpers
 */
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  FieldDef,
  ItemStatus,
  ListPropertyId,
  MatterViewKind,
  PredicateOp,
  PriorityLevel,
} from '../../contract/index.ts'
import {
  PRIORITY_FIELD_PATH,
  PRIORITY_LEVEL_ORDER,
  STATUS_GROUP_ORDER,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'

/** Selectable value option for one filter field. */
export interface FilterSelectOption {
  /** Wire value stored in the predicate. */
  readonly value: string
  /** Localized label shown in the menu. */
  readonly label: string
}

/** Filter field description derived from built-in paths and capability descriptors. */
export interface FilterFieldSpec {
  /** Field path stored on the predicate. */
  readonly path: string
  /** Localized or descriptor-provided field label. */
  readonly label: string
  /** Input shape used for the value column. */
  readonly kind: 'text' | 'select'
  /** Operators offered for this field. */
  readonly ops: readonly PredicateOp[]
  /** Operator selected when the field is added or changed. */
  readonly defaultOp: PredicateOp
  /** Whether textual input is parsed as a number. */
  readonly numeric: boolean
  /** Selectable values for select fields; empty for text fields. */
  readonly options: readonly FilterSelectOption[]
}

/** One capability field option for sort and group menus. */
export interface CapabilityFieldOption {
  /** Dotted capability field path. */
  readonly value: string
  /** Descriptor label plus field name. */
  readonly label: string
  /** Declared field type from the descriptor. */
  readonly type: FieldDef['type']
}

/**
 * Whether a raw group key is one of the seven lifecycle statuses.
 * @param value - raw group key.
 * @returns true when the key names an Item status.
 */
export function isItemStatus(value: string): value is ItemStatus {
  return STATUS_GROUP_ORDER.includes(value as ItemStatus)
}

/**
 * Translate one Item lifecycle status.
 * @param t - Matter translator.
 * @param status - lifecycle status.
 * @returns localized status label.
 */
export function statusLabel(t: Translate, status: ItemStatus): string {
  if (status === 'backlog') return t('status.backlog')
  if (status === 'todo') return t('status.todo')
  if (status === 'in_progress') return t('status.in_progress')
  if (status === 'in_review') return t('status.in_review')
  if (status === 'done') return t('status.done')
  if (status === 'canceled') return t('status.canceled')
  return t('status.duplicate')
}

/**
 * Translate one priority level.
 * @param t - Matter translator.
 * @param level - priority level.
 * @returns localized priority label.
 */
export function priorityLabel(t: Translate, level: PriorityLevel): string {
  if (level === 'urgent') return t('priority.urgent')
  if (level === 'high') return t('priority.high')
  if (level === 'medium') return t('priority.medium')
  if (level === 'low') return t('priority.low')
  return t('priority.none')
}

/**
 * Whether a raw value is one of the five priority levels.
 * @param value - raw value.
 * @returns true when the value is a priority level.
 */
export function isPriorityLevel(value: string): value is PriorityLevel {
  return PRIORITY_LEVEL_ORDER.includes(value as PriorityLevel)
}

/**
 * Map one lifecycle status to the shared StateDot semantic state.
 * @param status - lifecycle status.
 * @returns StateDot state.
 */
export function statusDotState(status: ItemStatus): StateDotState {
  if (status === 'in_progress') return 'ongoing'
  if (status === 'in_review') return 'warning'
  if (status === 'done') return 'done'
  if (status === 'canceled') return 'error'
  return 'idle'
}

/**
 * Resolve a built-in field path to its localized label; capability paths keep
 * the descriptor-provided fallback or the raw path.
 * @param t - Matter translator.
 * @param path - field path.
 * @param fallbackLabel - label supplied by the table projection.
 * @returns display label.
 */
export function fieldLabel(t: Translate, path: string, fallbackLabel?: string): string {
  if (path === 'title') return t('field.title')
  if (path === 'status') return t('field.status')
  if (path === 'id') return t('field.id')
  if (path === 'updatedAt') return t('field.updatedAt')
  if (path === 'createdAt') return t('field.createdAt')
  if (path === 'rev') return t('field.rev')
  if (path === 'schedule.start') return t('field.schedule.start')
  if (path === 'schedule.end') return t('field.schedule.end')
  if (path === 'dependency.blockedBy') return t('field.dependency.blockedBy')
  if (path === 'geo.lat') return t('field.geo.lat')
  if (path === 'geo.lng') return t('field.geo.lng')
  if (path === 'geo.label') return t('field.geo.label')
  if (path === 'milestone.title') return t('field.milestone.title')
  if (path === 'milestone.targetDate') return t('field.milestone.targetDate')
  if (path === PRIORITY_FIELD_PATH) return t('field.priority')
  return fallbackLabel ?? path
}

/**
 * Resolve one list row metadata id to its localized label.
 * @param t - Matter translator.
 * @param id - list row metadata id.
 * @returns display label.
 */
export function listPropertyLabel(t: Translate, id: ListPropertyId): string {
  if (id === 'assignee') return t('field.assignee')
  if (id === 'schedule') return t('field.schedule')
  if (id === 'progress') return t('field.progress')
  if (id === 'updatedAt') return t('field.updatedAt')
  return t('field.createdAt')
}

/**
 * Translate one Item view kind for tabs and embedded view switchers.
 * @param t - Matter translator.
 * @param view - view kind.
 * @returns localized view label.
 */
export function viewKindLabel(t: Translate, view: MatterViewKind): string {
  if (view === 'list') return t('view.list')
  if (view === 'table') return t('view.table')
  if (view === 'board') return t('view.board')
  if (view === 'progress') return t('view.progress')
  if (view === 'calendar') return t('view.calendar')
  if (view === 'card') return t('view.card')
  return t('view.map')
}

/**
 * Translate one predicate operator.
 * @param t - Matter translator.
 * @param op - predicate operator.
 * @returns localized operator label.
 */
export function opLabel(t: Translate, op: PredicateOp): string {
  if (op === 'eq') return t('filter.op.eq')
  if (op === 'ne') return t('filter.op.ne')
  if (op === 'gt') return t('filter.op.gt')
  if (op === 'gte') return t('filter.op.gte')
  if (op === 'lt') return t('filter.op.lt')
  if (op === 'lte') return t('filter.op.lte')
  if (op === 'in') return t('filter.op.in')
  return t('filter.op.contains')
}

function opsForType(type: FieldDef['type']): readonly PredicateOp[] {
  if (type === 'enum' || type === 'boolean') return ['eq', 'ne']
  if (type === 'number' || type === 'date') return ['eq', 'ne', 'gt', 'gte', 'lt', 'lte']
  if (type === 'string[]') return ['contains']
  return ['eq', 'ne', 'contains']
}

/**
 * Build filter field specs from built-in paths and capability descriptors.
 * @param t - Matter translator.
 * @param descriptors - capability descriptors from `capabilities()`.
 * @returns ordered filter field specs.
 */
export function buildFilterFields(
  t: Translate,
  descriptors: readonly CapabilityDescriptor[],
): FilterFieldSpec[] {
  const fields: FilterFieldSpec[] = [
    {
      path: 'title',
      label: t('field.title'),
      kind: 'text',
      ops: ['eq', 'ne', 'contains'],
      defaultOp: 'contains',
      numeric: false,
      options: [],
    },
    {
      path: 'status',
      label: t('field.status'),
      kind: 'select',
      ops: ['eq', 'ne'],
      defaultOp: 'eq',
      numeric: false,
      options: STATUS_GROUP_ORDER.map(status => ({ value: status, label: statusLabel(t, status) })),
    },
    {
      path: 'id',
      label: t('field.id'),
      kind: 'text',
      ops: ['eq', 'ne', 'contains'],
      defaultOp: 'eq',
      numeric: false,
      options: [],
    },
  ]
  for (const descriptor of descriptors) {
    for (const [fieldName, definition] of Object.entries(descriptor.fields)) {
      const ops = opsForType(definition.type)
      const kind: 'text' | 'select' = definition.type === 'enum' ? 'select' : 'text'
      const path = `${descriptor.id}.${fieldName}`
      const options = kind === 'select'
        ? (definition.enum ?? []).map(value => ({
            value,
            label: path === PRIORITY_FIELD_PATH && isPriorityLevel(value)
              ? priorityLabel(t, value)
              : value,
          }))
        : []
      fields.push({
        path,
        label: path === PRIORITY_FIELD_PATH ? t('field.priority') : `${descriptor.label} · ${fieldName}`,
        kind,
        ops,
        defaultOp: ops[0] ?? 'eq',
        numeric: definition.type === 'number',
        options,
      })
    }
  }
  return fields
}

/**
 * List capability fields from descriptors for sort and group menus.
 * @param t - Matter translator.
 * @param descriptors - capability descriptors.
 * @returns capability field options in descriptor order.
 */
export function capabilityFieldOptions(
  t: Translate,
  descriptors: readonly CapabilityDescriptor[],
): CapabilityFieldOption[] {
  const options: CapabilityFieldOption[] = []
  for (const descriptor of descriptors) {
    for (const [fieldName, definition] of Object.entries(descriptor.fields)) {
      const path = `${descriptor.id}.${fieldName}`
      options.push({
        value: path,
        label: path === PRIORITY_FIELD_PATH ? t('field.priority') : `${descriptor.label} · ${fieldName}`,
        type: definition.type,
      })
    }
  }
  return options
}

/**
 * Convert raw filter input text to the predicate value stored in state.
 * @param field - filter field specification.
 * @param raw - raw input text.
 * @returns numeric value for number fields, empty string when blank, or raw text.
 */
export function toPredicateValue(field: FilterFieldSpec, raw: string): unknown {
  if (raw === '') return ''
  if (!field.numeric) return raw
  const parsed = Number(raw)
  return Number.isNaN(parsed) ? raw : parsed
}

/**
 * Format a predicate value for an input or select trigger.
 * @param value - stored predicate value.
 * @returns display text.
 */
export function conditionValueDisplay(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    return value.map(entry => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join(', ')
  }
  if (value === undefined || value === null) return ''
  return JSON.stringify(value)
}

/**
 * Format an update timestamp as a localized short date line.
 * @param timestamp - epoch milliseconds.
 * @param t - Matter translator.
 * @returns localized "updated" line, or empty text for invalid timestamps.
 */
export function formatShortDate(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${month}-${day}`
}

export function formatUpdatedDate(timestamp: number, t: Translate): string {
  const date = formatShortDate(timestamp)
  return date === '' ? '' : t('list.updated_at', { date })
}

/**
 * Generate a request id for Item creation, falling back when randomUUID is absent.
 * @returns unique request id.
 */
export function makeRequestId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `matter-${String(Date.now())}-${Math.random().toString(36).slice(2)}`
}
