/**
 * Client contract layer: DTO types re-exported from `@matter/item`, the
 * `ItemClient` port implemented by remote and mock clients, and the JSON-safe
 * view-state and document-block shapes shared by the domain projections.
 */
import type {
  Bot,
  Run,
  RunEventPage,
  RunEventQuery,
  RunPage,
  RunQuery,
} from '@matter/bot'
import { ALLOWED_TRANSITIONS, ITEM_STATUSES } from '@matter/item'
import type {
  AttachInput,
  CapabilityDescriptor,
  CreateInput,
  DetachInput,
  EventPage,
  EventQuery,
  FieldPredicate,
  GetOptions,
  Item,
  ItemQuery,
  ItemView,
  OrderKey,
  QueryResult,
  SetFieldsInput,
  UpdatePatch,
} from '@matter/item'

export type {
  CreateExecutorInput,
  DispatchExternalResult,
  EscalationReason,
  ExecutorType,
  ExternalAcceptedPayload,
  ExternalCompletedPayload,
  ExternalDispatchedPayload,
  ExternalEscalatedPayload,
  ExternalEvent,
  ExternalEventKind,
  ExternalEventPage,
  ExternalEventPayloadMap,
  ExternalEventQuery,
  ExternalExecutor,
  ExternalFailedPayload,
  ExternalOverduePayload,
  ExternalProgressPayload,
  ExternalRejectedPayload,
  ExternalStoredEvent,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
  ExternalTaskStatus,
  ReceiptInput,
  ReceiptStatus,
} from '@matter/external'

export type {
  Bot,
  CreateBotInput,
  DispatchInput,
  EvidenceKind,
  EvidenceRef,
  Run,
  RunError,
  RunEventKind,
  RunEventPage,
  RunEventPayloadMap,
  RunEventQuery,
  RunPage,
  RunQuery,
  RunStatus,
  RunStoredEvent,
  BotCreatedPayload,
  RunQueuedPayload,
  RunStartedPayload,
  RunFailedPayload,
  RunSucceededPayload,
  RunEscalatedPayload,
} from '@matter/bot'

export { ALLOWED_TRANSITIONS, ITEM_STATUSES }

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
  FieldPredicate,
  OrderKey,
  PredicateOp,
  EventPage,
  EventQuery,
  StoredEvent,
  ItemEventKind,
  ItemEventPayloadMap,
} from '@matter/item'

/** Any JSON-safe value; document blocks cross the wire as serialized JSON text. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject

/** JSON-safe object map stored in block properties. */
export interface JsonObject {
  /** JSON-safe member keyed by name. */
  readonly [key: string]: JsonValue
}

/** Which Item view projection is active, in display order. */
export type MatterViewKind = 'list' | 'table' | 'board' | 'progress' | 'calendar' | 'card' | 'map'

/** Filter combinator used by the FilterPanel. */
export type ViewFilterLogic = 'and' | 'or'

/** Dotted `<capabilityId>.<field>` path. */
export type CapabilityFieldPath = `${string}.${string}`

/** Grouping key for list and embedded Item views. */
export type ViewGroupBy = 'none' | 'status' | CapabilityFieldPath

/** FilterPanel state: condition rows plus how they combine. */
export interface ViewFilter {
  /** Combine condition rows with AND or OR. */
  readonly logic: ViewFilterLogic
  /** Condition rows in display order. */
  readonly conditions: readonly FieldPredicate[]
}

/** Row metadata ids shown in the list view, in fixed display order. */
export type ListPropertyId = 'assignee' | 'schedule' | 'progress' | 'updatedAt' | 'createdAt'

/** Priority levels in vocabulary order; mirrors the built-in `priority` capability enum. */
export type PriorityLevel = 'none' | 'low' | 'medium' | 'high' | 'urgent'

/** One view's configuration persisted inside a saved view. */
export interface MatterViewState {
  /** Active view; switching does not refetch the same Items. */
  readonly view: MatterViewKind
  /** Grouping key for list and embedded views. */
  readonly groupBy: ViewGroupBy
  /** Primary sort key pushed down as `orderBy`. */
  readonly sort: OrderKey
  /** FilterPanel state. */
  readonly filter: ViewFilter
  /** Search text matched against Item title and id. */
  readonly query: string
  /** Visible field paths, for example `title` or `acceptance.criteria`. */
  readonly properties: readonly string[]
  /** Visible trailing metadata ids for list rows. */
  readonly listProperties: readonly ListPropertyId[]
  /** Include empty status and enum groups in grouped lists. */
  readonly showEmptyGroups: boolean
  /** Collapsed group keys formatted as `<groupBy>:<key>`. */
  readonly collapsedGroups: readonly string[]
  /** Compact row density. */
  readonly compact: boolean
}

/** One named saved view: its identity plus a complete view configuration. */
export interface MatterSavedView extends MatterViewState {
  /** Stable view id; `all` for the built-in view. */
  readonly id: string
  /** Display name shown on the view tab. */
  readonly name: string
  /** Present and true only on the built-in view, which cannot be deleted. */
  readonly builtin?: boolean
}

/** Saved views, the active tab, and the optional personal default opened on mount. */
export interface MatterViewsState {
  /** Saved views in tab order; the built-in view is always present. */
  readonly views: readonly MatterSavedView[]
  /** Currently active view id. */
  readonly activeId: string
  /** View opened on mount; absent keeps the last active view. */
  readonly defaultViewId?: string
}

/** Tabs available in the document detail aside. */
export type DocumentAsideTab = 'acceptance' | 'evidence' | 'decision' | 'timeline'

/** Request body for `matterBots/assign`; the caller actor is derived server-side. */
export interface AssignRequest {
  /** Bot id to store in `assignment.assignee`. */
  readonly botId: string
}

/** Request body for `matterBots/dispatch`; the caller actor is derived server-side. */
export interface DispatchRequest {
  /** Optional caller instructions appended to the bot prompt. */
  readonly instructions?: string
  /** Optional maximum attempts, 1–5; defaults to the server value 2. */
  readonly maxAttempts?: number
}

/** Properties of the built-in `matterItemView` embedded block. */
export interface MatterItemViewProps {
  /** View projection rendered inside the block. */
  readonly view: MatterViewKind
  /** Optional capability filter for the embedded Item query. */
  readonly capability?: string
  /** Optional parent Item id filter. */
  readonly parentId?: string
  /** Grouping applied by the embedded projection. */
  readonly groupBy: ViewGroupBy
  /** Sort key applied by the embedded query. */
  readonly sort: OrderKey
  /** Page size passed to `list`, 1–500. */
  readonly limit: number
}

/** Block properties: plain JSON for editor blocks, typed for embedded views. */
export type DocumentBlockProps = JsonObject | MatterItemViewProps

/** One block node in a serialized BlockNote block tree. */
export interface DocumentBlock {
  /** Editor-assigned block id. */
  readonly id?: string
  /** Block type, for example `paragraph`, `heading`, or `matterItemView`. */
  readonly type: string
  /** Block properties; plain JSON only unless typed by a known block. */
  readonly props?: DocumentBlockProps
  /** Inline content or table rows, depending on block type. */
  readonly content?: JsonValue
  /** Nested child blocks. */
  readonly children?: readonly DocumentBlock[]
}

/** A `matterItemView` block referencing a live read-only Item query. */
export interface MatterItemViewBlock extends DocumentBlock {
  /** Always `matterItemView`. */
  readonly type: 'matterItemView'
  /** Embedded view query parameters. */
  readonly props: MatterItemViewProps
}

/** Request body for `matterItems/answer`; the caller actor is derived server-side. */
export interface AnswerRequest {
  /** Answer text: an `options` member for decision/approval, free text for question. */
  readonly answer: string
}

/** Client port for Bot and Run operations shared by remote and mock clients. */
export interface MatterBotsClient {
  /** List Bots ordered by creation time then id. */
  listBots(): Promise<readonly Bot[]>
  /** Assign an Item to one Bot through the `assignment` capability. */
  assign(itemId: string, request: AssignRequest): Promise<Item>
  /** Queue a Run for the Item's current assignee. */
  dispatch(itemId: string, request?: DispatchRequest): Promise<Run>
  /** Read one Run; `null` when it does not exist. */
  getRun(runId: string): Promise<Run | null>
  /** List Runs filtered by the query, newest first. */
  listRuns(request?: RunQuery): Promise<RunPage>
  /** Read the shared Bot event stream via `matterBots/events`. */
  events(request?: RunEventQuery): Promise<RunEventPage>
}

/** Document detail client surface: the Item client plus optional M2b decision methods. */
export interface DocumentDetailClient extends ItemClient {
  /** Answer an open decision Item via the remote M2b `answer` method. */
  answer?(itemId: string, request: AnswerRequest): Promise<Item>
  /** Read stored Item events via the remote M2b `events` method. */
  events?(request?: EventQuery): Promise<EventPage>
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
