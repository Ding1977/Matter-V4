/**
 * Shared Item date resolution for the progress, calendar, and card
 * projections. Priority is schedule, cycle, phase, then milestone.targetDate;
 * reversed ranges normalize to the start day and flag invalidRange; Items with
 * no usable date are undated. Reads fields only, never derived values.
 */
import type { Item } from '../contract/index.ts'
import { civilDay } from './timeline-model.ts'

/** Capability whose date fields resolved the Item interval. */
export type ItemDateSource = 'schedule' | 'cycle' | 'phase' | 'milestone'

interface ItemDatesCommon {
  /** Milestone target day when a valid targetDate exists. */
  readonly milestoneDay?: number
  /** Milestone title when a valid targetDate and string title exist. */
  readonly milestoneTitle?: string
}

/** Resolved UTC civil-day facts for an undated Item. */
export interface UndatedItemDates extends ItemDatesCommon {
  /** Always true when no usable date field exists. */
  readonly undated: true
  /** Always false when no range exists. */
  readonly invalidRange: false
}

/** Resolved UTC civil-day facts for a dated Item. */
export interface DatedItemDates extends ItemDatesCommon {
  /** Always false when a usable interval exists. */
  readonly undated: false
  /** Inclusive start day number. */
  readonly startDay: number
  /** Inclusive end day number. */
  readonly endDay: number
  /** Capability that supplied the interval. */
  readonly source: ItemDateSource
  /** True when the declared range had end before start and was normalized. */
  readonly invalidRange: boolean
}

/** Resolved UTC civil-day facts for one Item. */
export type ItemDates = UndatedItemDates | DatedItemDates

interface Interval {
  readonly startDay: number
  readonly endDay: number
  readonly invalidRange: boolean
}

function dateOf(item: Item, capabilityId: string, field: string): number | undefined {
  const raw = item.fields[capabilityId]?.[field]
  return typeof raw === 'string' ? civilDay(raw) : undefined
}

function intervalOf(item: Item, capabilityId: 'schedule' | 'cycle' | 'phase'): Interval | undefined {
  const startDay = dateOf(item, capabilityId, 'start')
  const endDay = dateOf(item, capabilityId, 'end')
  if (startDay === undefined) {
    if (endDay === undefined) return undefined
    return { startDay: endDay, endDay, invalidRange: false }
  }
  if (endDay === undefined) return { startDay, endDay: startDay, invalidRange: false }
  if (endDay < startDay) return { startDay, endDay: startDay, invalidRange: true }
  return { startDay, endDay, invalidRange: false }
}

/**
 * Resolve one Item's display dates with the schedule, cycle, phase, and
 * milestone fallback chain.
 * @param item - Item whose capability fields are read.
 * @returns normalized civil-day facts for the Item.
 */
export function readItemDates(item: Item): ItemDates {
  const milestoneDay = dateOf(item, 'milestone', 'targetDate')
  const rawTitle = item.fields.milestone?.title
  const milestoneTitle = typeof rawTitle === 'string' ? rawTitle : undefined
  const milestoneFields: ItemDatesCommon = {
    ...(milestoneDay === undefined ? {} : { milestoneDay }),
    ...(milestoneDay !== undefined && milestoneTitle !== undefined ? { milestoneTitle } : {}),
  }
  for (const capabilityId of ['schedule', 'cycle', 'phase'] as const) {
    const interval = intervalOf(item, capabilityId)
    if (interval !== undefined) {
      return { ...interval, ...milestoneFields, source: capabilityId, undated: false }
    }
  }
  if (milestoneDay !== undefined) {
    return {
      startDay: milestoneDay,
      endDay: milestoneDay,
      source: 'milestone',
      ...milestoneFields,
      invalidRange: false,
      undated: false,
    }
  }
  return { ...milestoneFields, invalidRange: false, undated: true }
}
