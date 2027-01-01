/**
 * Core domain types for the Item kernel.
 *
 * Every public shape here is JSON-safe: plain objects, arrays, strings,
 * numbers, booleans, and null only. `derive` is the one server-side function
 * and never crosses the remote boundary.
 */
import type { ItemQuery } from './query.ts'

/** Lifecycle status of an Item, in canonical display order. Business states live in capability fields. */
export const ITEM_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
  'duplicate',
] as const

/** One lifecycle status value. */
export type ItemStatus = (typeof ITEM_STATUSES)[number]

/** Allowed lifecycle transitions; same-status updates are no-ops and unlisted targets are rejected. */
export const ALLOWED_TRANSITIONS: Readonly<Record<ItemStatus, readonly ItemStatus[]>> = {
  backlog: ['todo', 'in_progress', 'canceled', 'duplicate'],
  todo: ['backlog', 'in_progress', 'canceled', 'duplicate'],
  in_progress: ['todo', 'in_review', 'done', 'canceled', 'duplicate'],
  in_review: ['todo', 'in_progress', 'done', 'canceled', 'duplicate'],
  done: ['todo', 'in_progress'],
  canceled: ['backlog', 'todo'],
  duplicate: ['todo'],
}

/** Who performed a write: `bot:<id>`, `user:<id>`, or `system`. */
export type Actor = string

/** The single entity: an agent-handoffable unit of work. */
export interface Item {
  /** Identifier assigned by the kernel, `ITM-<n>`. */
  readonly id: string
  /** Title, 1–500 characters. */
  readonly title: string
  /** Lifecycle status. */
  readonly status: ItemStatus
  /** Revision number, incremented on every write, starting at 1. */
  readonly rev: number
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last write time, epoch milliseconds. */
  readonly updatedAt: number
  /** Parent Item, or null for a root Item. */
  readonly parentId: string | null
  /** Attached capability ids, de-duplicated and ordered. */
  readonly capabilities: readonly string[]
  /** Field values keyed by capability id. */
  readonly fields: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

/** Field types a capability may declare. */
export type FieldType = 'string' | 'number' | 'boolean' | 'date' | 'enum' | 'string[]' | 'ref' | 'object'

/** Definition of one capability field. */
export interface FieldDef {
  /** Value type. */
  readonly type: FieldType
  /** Whether the field must carry a value after attach. */
  readonly required?: boolean
  /** Allowed values for `enum` fields. */
  readonly enum?: readonly string[]
  /** Target entity for `ref` fields. */
  readonly ref?: 'item' | 'member'
  /** Inclusive lower bound for `number` fields. */
  readonly min?: number
  /** Inclusive upper bound for `number` fields. */
  readonly max?: number
  /** Default value applied when the field is omitted. */
  readonly default?: unknown
}

/** Serializable capability description shared with clients. */
export interface CapabilityDescriptor {
  /** Capability id: bare for built-ins, `<plugin>:<name>` for plugins. */
  readonly id: string
  /** Display name. */
  readonly label: string
  /** Optional description. */
  readonly description?: string
  /** Field definitions keyed by field name. */
  readonly fields: Readonly<Record<string, FieldDef>>
  /** Capability ids that must be attached first. */
  readonly dependsOn?: readonly string[]
  /** Contract version; bump when field semantics change. */
  readonly version: number
}

/** Read-only view of the kernel handed to a capability's derive function. */
export interface DeriveContext {
  /** Read one Item by id. */
  get(id: string): Item | undefined
  /** Query Items without `include`, so derives stay non-recursive. */
  list(query?: Omit<ItemQuery, 'include'>): { readonly items: readonly Item[]; readonly next?: string }
}

/** Server-side capability implementation: descriptor plus optional derive. */
export interface Capability extends CapabilityDescriptor {
  /** Derived value computed on read; never stored in `fields`. */
  readonly derive?: (item: Item, ctx: DeriveContext) => unknown
}
