/**
 * Client contract layer: DTO types re-exported from `@matter/item` and the
 * `ItemClient` port implemented by remote and mock clients.
 */
import type {
  AttachInput,
  CapabilityDescriptor,
  CreateInput,
  DetachInput,
  GetOptions,
  Item,
  ItemQuery,
  ItemView,
  QueryResult,
  SetFieldsInput,
  UpdatePatch,
} from '@matter/item'

export type {
  Item,
  ItemStatus,
  ItemView,
  ItemQuery,
  QueryResult,
  GetOptions,
  CreateInput,
  UpdatePatch,
  AttachInput,
  SetFieldsInput,
  DetachInput,
  CapabilityDescriptor,
  FieldDef,
  EventPage,
  EventQuery,
  StoredEvent,
  ItemEventKind,
  ItemEventPayloadMap,
} from '@matter/item'

/** Request body for `matterItems/answer`; the caller actor is derived server-side. */
export interface AnswerRequest {
  /** Answer text: an `options` member for decision/approval, free text for question. */
  readonly answer: string
}

/** Client-side port for Item kernel operations shared by remote and mock clients. */
export interface ItemClient {
  /** Read one Item, optionally attaching derived values. */
  get(id: string, options?: GetOptions): Promise<ItemView | undefined>
  /** Query Items with optional derived values. */
  list(query?: ItemQuery): Promise<QueryResult>
  /** Create an Item. */
  create(input: CreateInput): Promise<Item>
  /** Update an Item's title, status, or parent. */
  update(id: string, patch: UpdatePatch): Promise<Item>
  /** Attach a capability to an Item. */
  attach(id: string, capabilityId: string, input: AttachInput): Promise<Item>
  /** Detach a capability from an Item. */
  detach(id: string, capabilityId: string, input: DetachInput): Promise<Item>
  /** Merge field values for one attached capability. */
  setFields(id: string, capabilityId: string, input: SetFieldsInput): Promise<Item>
  /** Compute one capability's derived value. */
  derive(id: string, capabilityId: string): Promise<unknown>
  /** List available capability descriptors. */
  capabilities(): Promise<readonly CapabilityDescriptor[]>
}

/** One parsed SSE frame from `GET /api/v1/events?since=<seq>`. */
export interface RemoteEventFrame {
  /** Monotonic event sequence number carried by `data.seq`, `id`, and `since`. */
  readonly seq: number
  /** Event kind carried by `data.type` and the SSE `event` line. */
  readonly type: string
  /** Item the event belongs to. */
  readonly itemId: string
  /** Event payload; its shape depends on `type`. */
  readonly payload: unknown
}
