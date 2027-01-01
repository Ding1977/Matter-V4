/**
 * Wire shapes for the Bot Remote surface.
 *
 * Domain shapes (`Bot`, `Run`, event pages, queries) are JSON-safe aliases of
 * the `@matter/bot` types. Request wrappers never carry `actor`: every write
 * derives the caller server-side from the invocation principal. The returned
 * Item is narrowed to JSON-safe field values, matching the item controller's
 * wire Item.
 *
 * @module @matter/bot-controller/dto
 */
import type {
  Bot as KernelBot,
  BotEvent as KernelBotEvent,
  CreateBotInput,
  DispatchInput,
  EvidenceKind as KernelEvidenceKind,
  EvidenceRef as KernelEvidenceRef,
  Run as KernelRun,
  RunError as KernelRunError,
  RunEventKind as KernelRunEventKind,
  RunEventPayloadMap as KernelRunEventPayloadMap,
  RunEventQuery as KernelRunEventQuery,
  RunPage as KernelRunPage,
  RunQuery as KernelRunQuery,
  RunStatus as KernelRunStatus,
} from '@matter/bot'
import type { Item as KernelItem } from '@matter/item'

/** JSON-safe value carried on the wire. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/** Wire Bot record. */
export type Bot = KernelBot

/** Wire Run record. */
export type Run = KernelRun

/** Wire Run lifecycle status. */
export type RunStatus = KernelRunStatus

/** Wire Run failure. */
export type RunError = KernelRunError

/** Wire evidence kind. */
export type EvidenceKind = KernelEvidenceKind

/** Wire evidence reference. */
export type EvidenceRef = KernelEvidenceRef

/** Wire Run listing query. */
export type RunQuery = KernelRunQuery

/** Wire Run listing page. */
export type RunPage = KernelRunPage

/** Wire Bot event kind. */
export type RunEventKind = KernelRunEventKind

/** Wire payload per Bot event kind. */
export type RunEventPayloadMap = KernelRunEventPayloadMap

/**
 * Wire stored Bot event: a discriminated union over `kind` so each payload
 * shape validates with its own kind instead of oblivious union stripping.
 */
export type RunStoredEvent = KernelBotEvent

/** Wire Bot event query. */
export type RunEventQuery = KernelRunEventQuery

/** Wire Bot event page. */
export interface RunEventPage {
  /** Events in this page, ascending `seq`. */
  readonly events: readonly RunStoredEvent[]
  /** `seq` to pass as the next `since` when more events exist. */
  readonly next?: number
}

/** Wire Item: the kernel shape with JSON-safe field values. */
export type Item = Omit<KernelItem, 'fields'> & {
  /** Field values keyed by capability id. */
  readonly fields: Readonly<Record<string, Readonly<Record<string, JsonValue>>>>
}

/** Request body for `matterBots/createBot`; the caller actor is derived server-side. */
export type CreateBotRequest = Omit<CreateBotInput, 'actor'>

/** Request body for `matterBots/assign`. */
export interface AssignRequest {
  /** Bot id to store in `assignment.assignee`. */
  readonly botId: string
}

/** Request body for `matterBots/dispatch`; the caller actor is derived server-side. */
export type DispatchRequest = Omit<DispatchInput, 'actor'>
