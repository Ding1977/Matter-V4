/**
 * Wire shapes for the Item Remote surface.
 *
 * DTOs reuse the kernel's types where they are already JSON-safe. Fields the
 * kernel leaves as `unknown` (`fields`, `derived`, predicate values, field
 * defaults, and derived results) are narrowed to {@link JsonValue} because
 * Typert rejects unconstrained boundary data. The caller actor is derived
 * server-side from the DSH principal and never appears on the wire.
 *
 * @module @matter/item-controller/dto
 */
import type {
  AttachInput,
  CapabilityDescriptor as KernelCapabilityDescriptor,
  CreateInput,
  DetachInput,
  EventQuery as KernelEventQuery,
  FieldDef as KernelFieldDef,
  FieldPredicate as KernelFieldPredicate,
  GetOptions as KernelGetOptions,
  Item as KernelItem,
  ItemEventKind,
  ItemEventPayloadMap,
  ItemQuery as KernelItemQuery,
  ItemView as KernelItemView,
  OrderKey as KernelOrderKey,
  SetFieldsInput,
  UpdatePatch,
} from '@matter/item'

/** Options for `get`: capability ids whose derived values are attached. */
export type GetOptions = KernelGetOptions

/** Sort key for `list`; `path` is a built-in path or `<capabilityId>.<field>`. */
export type OrderKey = KernelOrderKey

/** JSON-safe value carried on the Item wire. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/** Capability field values keyed by capability id. */
export type FieldsMap = Readonly<Record<string, Readonly<Record<string, JsonValue>>>>

/** Wire Item: the kernel shape with JSON-safe field values. */
export type Item = Omit<KernelItem, 'fields'> & {
  /** Field values keyed by capability id. */
  readonly fields: FieldsMap
}

/** Wire Item with requested derived values keyed by capability id. */
export type ItemView = Omit<KernelItemView, 'fields' | 'derived'> & {
  /** Field values keyed by capability id. */
  readonly fields: FieldsMap
  /** Derived values keyed by capability id; present only when requested. */
  readonly derived?: Readonly<Record<string, JsonValue>>
}

/** Wire capability field definition with a JSON-safe default. */
export type FieldDef = Omit<KernelFieldDef, 'default'> & {
  /** Default value applied when the field is omitted. */
  readonly default?: JsonValue
}

/** Wire capability descriptor; never carries the server-side `derive` function. */
export type CapabilityDescriptor = Omit<KernelCapabilityDescriptor, 'fields'> & {
  /** Field definitions keyed by field name. */
  readonly fields: Readonly<Record<string, FieldDef>>
}

/** Wire field predicate with a JSON-safe comparison value. */
export type FieldPredicate = Omit<KernelFieldPredicate, 'value'> & {
  /** Value to compare against. */
  readonly value: JsonValue
}

/** Wire query with the JSON-safe predicate projection. */
export type ItemQuery = Omit<KernelItemQuery, 'where'> & {
  /** Field predicates combined with AND. */
  readonly where?: readonly FieldPredicate[]
}

/** One page of query results. */
export type QueryResult = {
  /** Items in this page. */
  readonly items: readonly ItemView[]
  /** Opaque cursor for the next page when more items exist. */
  readonly next?: string
}

/** Request body for `matterItems/create`; the caller actor is derived server-side. */
export type CreateItemRequest = Omit<CreateInput, 'actor' | 'fields'> & {
  /** Initial field values keyed by capability id. */
  readonly fields?: FieldsMap
}

/** Request body for `matterItems/update`; the caller actor is derived server-side. */
export type UpdateItemRequest = Omit<UpdatePatch, 'actor'>

/** Request body for `matterItems/attach`; omitting the request is equivalent to `{}`. */
export type AttachRequest = Omit<AttachInput, 'actor' | 'values'> & {
  /** Initial field values for the attached capability. */
  readonly values?: Readonly<Record<string, JsonValue>>
}

/** Request body for `matterItems/detach`; currently an empty object. */
export type DetachRequest = Omit<DetachInput, 'actor'>

/** Request body for `matterItems/setFields`. */
export type SetFieldsRequest = Omit<SetFieldsInput, 'actor' | 'values'> & {
  /** Merged field values for one attached capability. */
  readonly values: Readonly<Record<string, JsonValue>>
}

/** Request body for `matterItems/answer`; the caller actor is derived server-side. */
export type AnswerRequest = {
  /** Answer text: an `options` member for decision/approval, free text for question. */
  readonly answer: string
}

/** Event replay query for `matterItems/events`; the kernel `EventQuery` shape is JSON-safe. */
export type EventQuery = KernelEventQuery

/** Wire payload per stored event kind, with Item field values narrowed to JSON-safe values. */
export interface StoredEventPayloadMap {
  /** Payload of `item/created` with the created Item on the wire. */
  readonly 'item/created': Omit<ItemEventPayloadMap['item/created'], 'item'> & {
    /** Created Item with JSON-safe field values. */
    readonly item: Item
  }
  /** Payload of `item/updated` with the updated Item on the wire. */
  readonly 'item/updated': Omit<ItemEventPayloadMap['item/updated'], 'item'> & {
    /** Updated Item with JSON-safe field values. */
    readonly item: Item
  }
  /** Payload of `capability/attached`. */
  readonly 'capability/attached': ItemEventPayloadMap['capability/attached']
  /** Payload of `capability/detached`. */
  readonly 'capability/detached': ItemEventPayloadMap['capability/detached']
}

/** One persisted kernel event on the wire. */
export type StoredEvent = {
  readonly [K in ItemEventKind]: {
    /** Monotonic event sequence number. */
    readonly seq: number
    /** Event kind, for example `item/created`. */
    readonly kind: K
    /** Item the event belongs to. */
    readonly itemId: string
    /** Event payload including `actor`, `at`, and optional `requestId`. */
    readonly payload: StoredEventPayloadMap[K]
  }
}[ItemEventKind]

/** One page of stored events in ascending `seq` order. */
export type EventPage = {
  /** Events in this page. */
  readonly events: readonly StoredEvent[]
  /** seq to pass as the next `since` when more events exist. */
  readonly next?: number
}

/**
 * One frame of the SSE event stream, projected from the stored kernel event
 * with the event kind carried as `type`.
 */
export type ItemEventFrame = {
  readonly [K in ItemEventKind]: {
    /** Monotonic event sequence number. */
    readonly seq: number
    /** Event kind, for example `item/created`. */
    readonly type: K
    /** Item the event belongs to. */
    readonly itemId: string
    /** Event payload including `actor`, `at`, and optional `requestId`. */
    readonly payload: ItemEventPayloadMap[K]
  }
}[ItemEventKind]
