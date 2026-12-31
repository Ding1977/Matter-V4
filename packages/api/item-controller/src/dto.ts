/**
 * Wire shapes for the Item Remote surface.
 *
 * DTOs reuse the kernel's JSON-safe types instead of mirroring them; the
 * controller adds request wrappers without `actor` and the event frame emitted
 * by the SSE stream. The caller actor is derived server-side from the DSH
 * principal and never appears on the wire.
 *
 * @module @matter/item-controller/dto
 */
import type {
  AttachInput,
  CreateInput,
  DetachInput,
  ItemEventKind,
  ItemEventPayloadMap,
  SetFieldsInput,
  UpdatePatch,
} from '@matter/item'

export type {
  CapabilityDescriptor,
  FieldDef,
  FieldPredicate,
  GetOptions,
  Item,
  ItemQuery,
  ItemView,
  OrderKey,
  QueryResult,
} from '@matter/item'

/** Request body for `matterItems/create`; the caller actor is derived server-side. */
export type CreateItemRequest = Omit<CreateInput, 'actor'>

/** Request body for `matterItems/update`; the caller actor is derived server-side. */
export type UpdateItemRequest = Omit<UpdatePatch, 'actor'>

/** Request body for `matterItems/attach`; omitting the request is equivalent to `{}`. */
export type AttachRequest = Omit<AttachInput, 'actor'>

/** Request body for `matterItems/detach`; currently an empty object. */
export type DetachRequest = Omit<DetachInput, 'actor'>

/** Request body for `matterItems/setFields`. */
export type SetFieldsRequest = Omit<SetFieldsInput, 'actor'>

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
