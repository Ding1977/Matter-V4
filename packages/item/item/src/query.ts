/** Query expression and view types for `get` and `list`. */
import type { Item, ItemStatus } from './types.ts'

/** Comparison operator of a field predicate. */
export type PredicateOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains'

/** One field predicate; `path` is `<capabilityId>.<field>` or a built-in path. */
export interface FieldPredicate {
  /** Field path, for example `cycle.start`. */
  readonly path: string
  /** Comparison operator. */
  readonly op: PredicateOp
  /** Value to compare against; JSON-safe. */
  readonly value: unknown
}

/** One sort key; `path` is a built-in path or `<capabilityId>.<field>`. */
export interface OrderKey {
  /** Field path, for example `createdAt` or `cycle.start`. */
  readonly path: string
  /** Sort direction. */
  readonly dir: 'asc' | 'desc'
}

/** Item with derived values attached when `include` was requested. */
export interface ItemView extends Item {
  /** Derived values keyed by capability id; present only when requested. */
  readonly derived?: Readonly<Record<string, unknown>>
}

/** Query expression for `list`. */
export interface ItemQuery {
  /** `null` restricts to root Items; omitted means any parent. */
  readonly parentId?: string | null
  /** Lifecycle status filter. */
  readonly status?: ItemStatus | readonly ItemStatus[]
  /** Attached capability filter; an array means all must be attached. */
  readonly capability?: string | readonly string[]
  /** Field predicates combined with AND. */
  readonly where?: readonly FieldPredicate[]
  /** Sort keys; defaults to `createdAt` + `id` ascending. */
  readonly orderBy?: readonly OrderKey[]
  /** Capability ids whose derived values are attached to each ItemView. */
  readonly include?: readonly string[]
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Opaque cursor from the previous page's `next`. */
  readonly cursor?: string
}

/** One page of query results. */
export interface QueryResult {
  readonly items: readonly ItemView[]
  readonly next?: string
}

/** Options for `get`. */
export interface GetOptions {
  /** Capability ids whose derived values are attached to the ItemView. */
  readonly include?: readonly string[]
}
