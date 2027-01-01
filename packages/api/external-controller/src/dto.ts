/**
 * Wire shapes for the external executor Remote and callback surfaces.
 *
 * Domain shapes (`ExternalExecutor`, `ExternalTask`, event pages, queries)
 * are JSON-safe aliases of the `@matter/external` types. Request wrappers never
 * carry `actor`: owner writes derive `user:owner` server-side and the callback
 * route derives `external:<executorId>` from the receipt token. The plaintext
 * receipt token appears only in the `dispatch` response.
 *
 * @module @matter/external-controller/dto
 */
import type {
  CreateExecutorInput,
  DispatchExternalResult as KernelDispatchExternalResult,
  DispatchInput,
  EvidenceKind as KernelEvidenceKind,
  EvidenceRef as KernelEvidenceRef,
  ExecutorType as KernelExecutorType,
  ExternalEventKind as KernelExternalEventKind,
  ExternalEventPage as KernelExternalEventPage,
  ExternalEventPayloadMap as KernelExternalEventPayloadMap,
  ExternalEventQuery as KernelExternalEventQuery,
  ExternalExecutor as KernelExternalExecutor,
  ExternalStoredEvent as KernelExternalStoredEvent,
  ExternalTask as KernelExternalTask,
  ExternalTaskPage as KernelExternalTaskPage,
  ExternalTaskQuery as KernelExternalTaskQuery,
  ExternalTaskStatus as KernelExternalTaskStatus,
  ReceiptInput,
  ReceiptStatus as KernelReceiptStatus,
} from '@matter/external'

/** Wire external executor record. */
export type ExternalExecutor = KernelExternalExecutor

/** Wire external executor kind. */
export type ExecutorType = KernelExecutorType

/** Wire external task record. */
export type ExternalTask = KernelExternalTask

/** Wire external task lifecycle status. */
export type ExternalTaskStatus = KernelExternalTaskStatus

/** Wire external task listing query. */
export type ExternalTaskQuery = KernelExternalTaskQuery

/** Wire external task listing page, newest first. */
export type ExternalTaskPage = KernelExternalTaskPage

/** Wire external event kind. */
export type ExternalEventKind = KernelExternalEventKind

/** Wire payload per external event kind. */
export type ExternalEventPayloadMap = KernelExternalEventPayloadMap

/**
 * Wire stored external event: a discriminated union over `kind` so each
 * payload shape validates with its own kind.
 */
export type ExternalStoredEvent = KernelExternalStoredEvent

/** Wire external event query. */
export type ExternalEventQuery = KernelExternalEventQuery

/** Wire external event page, ascending `seq`. */
export type ExternalEventPage = KernelExternalEventPage

/** Wire evidence kind. */
export type EvidenceKind = KernelEvidenceKind

/** Wire evidence reference. */
export type EvidenceRef = KernelEvidenceRef

/** Wire receipt status reported by an external system. */
export type ReceiptStatus = KernelReceiptStatus

/** Wire strict receipt body accepted by the callback route. */
export type ReceiptRequest = ReceiptInput

/** Wire result of `matterExternal/dispatch`; the only place the token appears. */
export type DispatchExternalResult = KernelDispatchExternalResult

/** Request body for `matterExternal/createExecutor`; the owner is written server-side. */
export type CreateExecutorRequest = Omit<CreateExecutorInput, 'actor'>

/** Request body for `matterExternal/dispatch`; the caller actor is derived server-side. */
export type DispatchRequest = Omit<DispatchInput, 'actor'>

/** Alias for `DispatchRequest` matching the M5 specification name. */
export type DispatchExternalRequest = DispatchRequest
