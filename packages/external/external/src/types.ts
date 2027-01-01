/**
 * External executor domain types: executors, tasks, receipt inputs, events,
 * and query DTOs.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only.
 */
import type { CreateInput, Item, ItemView, UpdatePatch } from '@matter/item'
import type { EvidenceRef } from '@matter/bot'

export { EVIDENCE_KINDS } from '@matter/bot'
export type { EvidenceKind, EvidenceRef } from '@matter/bot'

/** Limits and defaults shared by the external executor domain. */
export const EXTERNAL_LIMITS = {
  /** Maximum executor name length in characters after trimming. */
  nameMaxLength: 64,
  /** Maximum executor description length in characters. */
  descriptionMaxLength: 500,
  /** Maximum executor endpoint length in characters. */
  endpointMaxLength: 500,
  /** Maximum `instructions` length in characters. */
  instructionsMaxLength: 2000,
  /** Maximum `summary` length in UTF-8 bytes. */
  summaryMaxBytes: 4096,
  /** Maximum evidence entries on a task. */
  maxEvidence: 20,
  /** Maximum length of one evidence label or value. */
  evidenceFieldMaxLength: 1000,
  /** Default task deadline offset from dispatch time in milliseconds. */
  defaultDeadlineMs: 86400000,
  /** Default page size for task lists and event reads. */
  defaultLimit: 100,
  /** Maximum page size for task lists and event reads. */
  maxLimit: 500,
} as const

/** Fixed owner actor recorded on every executor and owner dispatch. */
export const EXTERNAL_OWNER = 'user:owner'

/** System actor recorded on overdue marks and escalation events. */
export const EXTERNAL_SYSTEM_ACTOR = 'system'

/** Valid external executor id format. */
export const EXTERNAL_ID_PATTERN = /^EXT-[1-9]\d*$/

/** Valid external task id format. */
export const TASK_ID_PATTERN = /^TASK-[1-9]\d*$/

/** External executor kinds. */
export const EXECUTOR_TYPES = ['human', 'robot', 'system'] as const

/** One external executor kind. */
export type ExecutorType = (typeof EXECUTOR_TYPES)[number]

/** Whether `value` is a known executor type. */
export function isExecutorType(value: unknown): value is ExecutorType {
  return typeof value === 'string' && (EXECUTOR_TYPES as readonly string[]).includes(value)
}

/** Receipt statuses an external system may report. */
export const RECEIPT_STATUSES = ['accepted', 'in_progress', 'completed', 'rejected', 'failed'] as const

/** One receipt status. */
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number]

/** Whether `value` is a receipt status. */
export function isReceiptStatus(value: unknown): value is ReceiptStatus {
  return typeof value === 'string' && (RECEIPT_STATUSES as readonly string[]).includes(value)
}

/** External task lifecycle statuses. */
export const EXTERNAL_TASK_STATUSES = [
  'dispatched',
  'accepted',
  'in_progress',
  'completed',
  'rejected',
  'failed',
  'overdue',
] as const

/** One external task lifecycle status. */
export type ExternalTaskStatus = (typeof EXTERNAL_TASK_STATUSES)[number]

/** Statuses considered active for single-active-task enforcement. */
export const ACTIVE_TASK_STATUSES: readonly ExternalTaskStatus[] = ['dispatched', 'accepted', 'in_progress']

/** Terminal task statuses. */
export const TERMINAL_TASK_STATUSES: readonly ExternalTaskStatus[] = ['completed', 'rejected', 'failed', 'overdue']

/** Whether `value` is a known external task status. */
export function isExternalTaskStatus(value: unknown): value is ExternalTaskStatus {
  return typeof value === 'string' && (EXTERNAL_TASK_STATUSES as readonly string[]).includes(value)
}

/** Whether a task is active (dispatched, accepted, or in_progress). */
export function isActiveTask(status: ExternalTaskStatus): boolean {
  return ACTIVE_TASK_STATUSES.includes(status)
}

/** Whether a task is terminal (completed, rejected, failed, or overdue). */
export function isTerminalTask(status: ExternalTaskStatus): boolean {
  return TERMINAL_TASK_STATUSES.includes(status)
}

/** Allowed external task transitions, including overdue marks by the host. */
export const EXTERNAL_TASK_TRANSITIONS: Readonly<Record<ExternalTaskStatus, readonly ExternalTaskStatus[]>> = {
  dispatched: ['accepted', 'in_progress', 'completed', 'rejected', 'failed', 'overdue'],
  accepted: ['in_progress', 'completed', 'rejected', 'failed', 'overdue'],
  in_progress: ['in_progress', 'completed', 'rejected', 'failed', 'overdue'],
  completed: [],
  rejected: [],
  failed: [],
  overdue: [],
}

/** Whether a task may move from `from` to `to`. */
export function canTransitionTask(from: ExternalTaskStatus, to: ExternalTaskStatus): boolean {
  return EXTERNAL_TASK_TRANSITIONS[from].includes(to)
}

/** An external executor identity: a human, robot, or third-party system. */
export interface ExternalExecutor {
  /** Identifier assigned by the domain, `EXT-<n>`. */
  readonly id: string
  /** Display name, 1–64 characters after trimming. */
  readonly name: string
  /** Executor kind, fixed at creation. */
  readonly type: ExecutorType
  /** Optional responsibility description, at most 500 characters. */
  readonly description?: string
  /** Optional external callback address recorded for reference, at most 500 characters. */
  readonly endpoint?: string
  /** Owner actor; fixed to `user:owner` by the service. */
  readonly owner: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last write time, epoch milliseconds. */
  readonly updatedAt: number
}

/** Input to `ExecutorService.createExecutor`; the owner is written by the service. */
export interface CreateExecutorInput {
  /** Display name. */
  readonly name: string
  /** Executor kind. */
  readonly type: ExecutorType
  /** Optional description. */
  readonly description?: string
  /** Optional callback address record. */
  readonly endpoint?: string
}

/** One external dispatch task for an Item. */
export interface ExternalTask {
  /** Identifier assigned by the domain, `TASK-<n>`. */
  readonly id: string
  /** Dispatched Item. */
  readonly itemId: string
  /** Executing external executor, fixed at dispatch. */
  readonly executorId: string
  /** Current lifecycle status. */
  readonly status: ExternalTaskStatus
  /** Optional caller instructions, at most 2000 characters. */
  readonly instructions?: string
  /** Deadline, epoch milliseconds; active tasks at or past it are overdue. */
  readonly deadlineAt: number
  /** Highest applied receipt sequence number; starts at 0. */
  readonly lastReceiptSeq: number
  /** Summary from the latest receipt that carried one, at most 4096 UTF-8 bytes. */
  readonly summary?: string
  /** Evidence references reported on completion, at most 20 entries. */
  readonly evidence: readonly EvidenceRef[]
  /** Decision Item created when the task escalated. */
  readonly escalationItemId?: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last write time, epoch milliseconds. */
  readonly updatedAt: number
}

/** Input to `TaskService.dispatch`. */
export interface DispatchInput {
  /** External executor to dispatch to. */
  readonly executorId: string
  /** Optional instructions, at most 2000 characters. */
  readonly instructions?: string
  /** Optional deadline epoch milliseconds greater than the current time. */
  readonly deadlineAt?: number
}

/** Result of `TaskService.dispatch`; the receipt token is returned only here. */
export interface DispatchExternalResult {
  /** Created task in `dispatched` status. */
  readonly task: ExternalTask
  /** One-time plaintext receipt token for this task. */
  readonly receiptToken: string
}

/** Strict receipt body accepted from an external system. */
export interface ReceiptInput {
  /** Task the receipt targets; must match the token binding. */
  readonly taskId: string
  /** Positive receipt sequence number within the task. */
  readonly seq: number
  /** Reported task status. */
  readonly status: ReceiptStatus
  /** Optional summary, truncated to 4096 UTF-8 bytes. */
  readonly summary?: string
  /** Optional evidence references; allowed only on `completed` receipts. */
  readonly evidence?: readonly EvidenceRef[]
}

/** Query for task listing. */
export interface ExternalTaskQuery {
  /** Restrict to one Item. */
  readonly itemId?: string
  /** Restrict to one executor. */
  readonly executorId?: string
  /** Restrict to one status. */
  readonly status?: ExternalTaskStatus
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Opaque cursor from the previous page. */
  readonly cursor?: string
}

/** One page of tasks, newest first by `createdAt` then `id` descending. */
export interface ExternalTaskPage {
  readonly tasks: readonly ExternalTask[]
  /** Cursor for the next page when more tasks exist. */
  readonly next?: string
}

/** Event kinds stored in the shared external event stream. */
export const EXTERNAL_EVENT_KINDS = [
  'external/dispatched',
  'external/accepted',
  'external/progress',
  'external/completed',
  'external/rejected',
  'external/failed',
  'external/overdue',
  'external/escalated',
] as const

/** One external event kind. */
export type ExternalEventKind = (typeof EXTERNAL_EVENT_KINDS)[number]

/** Payload of `external/dispatched`. */
export interface ExternalDispatchedPayload {
  readonly actor: string
  readonly at: number
  readonly executorId: string
  readonly deadlineAt: number
  readonly instructions?: string
}

/** Payload of `external/accepted`. */
export interface ExternalAcceptedPayload {
  readonly actor: string
  readonly at: number
  readonly receiptSeq: number
}

/** Payload of `external/progress`. */
export interface ExternalProgressPayload {
  readonly actor: string
  readonly at: number
  readonly receiptSeq: number
  readonly summary?: string
}

/** Payload of `external/completed`. */
export interface ExternalCompletedPayload {
  readonly actor: string
  readonly at: number
  readonly receiptSeq: number
  readonly summary?: string
  readonly evidence: readonly EvidenceRef[]
}

/** Payload of `external/rejected`. */
export interface ExternalRejectedPayload {
  readonly actor: string
  readonly at: number
  readonly receiptSeq: number
  readonly summary?: string
  readonly escalationError?: string
}

/** Payload of `external/failed`. */
export interface ExternalFailedPayload {
  readonly actor: string
  readonly at: number
  readonly receiptSeq: number
  readonly summary?: string
  readonly escalationError?: string
}

/** Payload of `external/overdue`. */
export interface ExternalOverduePayload {
  readonly actor: string
  readonly at: number
  readonly deadlineAt: number
  readonly escalationError?: string
}

/** Escalation reason recorded on `external/escalated`. */
export type EscalationReason = 'rejected' | 'failed' | 'overdue'

/** Payload of `external/escalated`. */
export interface ExternalEscalatedPayload {
  readonly actor: string
  readonly at: number
  readonly decisionItemId: string
  readonly reason: EscalationReason
}

/** Payload type per external event kind. */
export interface ExternalEventPayloadMap {
  'external/dispatched': ExternalDispatchedPayload
  'external/accepted': ExternalAcceptedPayload
  'external/progress': ExternalProgressPayload
  'external/completed': ExternalCompletedPayload
  'external/rejected': ExternalRejectedPayload
  'external/failed': ExternalFailedPayload
  'external/overdue': ExternalOverduePayload
  'external/escalated': ExternalEscalatedPayload
}

/** One event waiting to be appended; the store assigns `seq`. */
export interface NewExternalEvent<K extends ExternalEventKind = ExternalEventKind> {
  readonly kind: K
  readonly taskId: string
  readonly itemId: string
  readonly executorId: string
  readonly payload: ExternalEventPayloadMap[K]
}

/** Discriminated union of every persisted external event. */
export type ExternalStoredEvent = {
  [K in ExternalEventKind]: NewExternalEvent<K> & { readonly seq: number }
}[ExternalEventKind]

/** Alias for the persisted external event union. */
export type ExternalEvent = ExternalStoredEvent

/** Query for external event replay. */
export interface ExternalEventQuery {
  /** Return events with `seq > since`; defaults to 0. */
  readonly since?: number
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Restrict to one Item. */
  readonly itemId?: string
  /** Restrict to one executor. */
  readonly executorId?: string
  /** Restrict to one task. */
  readonly taskId?: string
}

/** One page of external events. */
export interface ExternalEventPage {
  readonly events: readonly ExternalStoredEvent[]
  /** `seq` to pass as the next `since` when more events exist. */
  readonly next?: number
}

/** Item operations the external services need; `ItemService` satisfies this shape. */
export interface ExternalItems {
  /** Read one Item. */
  get(id: string): ItemView | undefined
  /** Update lifecycle status. */
  update(id: string, patch: UpdatePatch): Item
  /** Create an escalation decision Item. */
  create(input: CreateInput): Item
}
