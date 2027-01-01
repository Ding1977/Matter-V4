/**
 * Bot domain types: Bot and Run records, run state, events, and query DTOs.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only.
 */
import type { WorkerErrorCode } from './errors.ts'

/** Limits and defaults shared by the Bot domain. */
export const BOT_LIMITS = {
  /** Maximum Bot name length in characters after trimming. */
  nameMaxLength: 64,
  /** Maximum Bot description length in characters. */
  descriptionMaxLength: 500,
  /** Maximum Bot folder length in characters. */
  folderMaxLength: 64,
  /** Maximum `instructions` length in characters. */
  instructionsMaxLength: 2000,
  /** Maximum `summary` length in UTF-8 bytes. */
  summaryMaxBytes: 4096,
  /** Maximum evidence entries on a Run. */
  maxEvidence: 20,
  /** Maximum length of one evidence label or value. */
  evidenceFieldMaxLength: 1000,
  /** Default `maxAttempts` for a dispatched Run. */
  defaultMaxAttempts: 2,
  /** Minimum `maxAttempts`. */
  minMaxAttempts: 1,
  /** Maximum `maxAttempts`. */
  maxMaxAttempts: 5,
  /** Default page size for Run lists and event reads. */
  defaultLimit: 100,
  /** Maximum page size for Run lists and event reads. */
  maxLimit: 500,
} as const

/** Default DSH agent preset id recorded on a Bot. */
export const DEFAULT_BOT_PRESET = 'default'

/** Fixed owner actor recorded on every Bot. */
export const BOT_OWNER = 'user:owner'

/** Valid Bot home folder slug pattern. */
export const BOT_FOLDER_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Valid Bot id format. */
export const BOT_ID_PATTERN = /^BOT-[1-9]\d*$/

/** Valid Run id format. */
export const RUN_ID_PATTERN = /^RUN-[1-9]\d*$/

/** A Bot executor identity: who owns the home folder and optional model routing. */
export interface Bot {
  /** Identifier assigned by the domain, `BOT-<n>`. */
  readonly id: string
  /** Display name, 1–64 characters after trimming. */
  readonly name: string
  /** Optional responsibility description, at most 500 characters. */
  readonly description?: string
  /** Owner actor; fixed to `user:owner` by the service. */
  readonly owner: string
  /** Unique home folder slug. */
  readonly folder: string
  /** DSH agent preset id; defaults to `default`. */
  readonly preset: string
  /** Optional model provider override, paired with `model`. */
  readonly provider?: string
  /** Optional model id override, paired with `provider`. */
  readonly model?: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last write time, epoch milliseconds. */
  readonly updatedAt: number
}

/** Input to `BotService.createBot`; the owner is written by the service. */
export interface CreateBotInput {
  /** Display name. */
  readonly name: string
  /** Optional description. */
  readonly description?: string
  /** Optional folder slug; derived from `name` when omitted. */
  readonly folder?: string
  /** Optional preset id; defaults to `default`. */
  readonly preset?: string
  /** Optional model provider override. */
  readonly provider?: string
  /** Optional model id override. */
  readonly model?: string
  /** Calling actor recorded on `bot/created`. */
  readonly actor: string
}

/** Run lifecycle statuses. */
export const RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'escalated'] as const

/** One Run lifecycle status. */
export type RunStatus = (typeof RUN_STATUSES)[number]

/** Statuses considered active for single-active-run enforcement. */
export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ['queued', 'running']

/** Allowed Run lifecycle transitions. */
export const RUN_TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  queued: ['running'],
  running: ['succeeded', 'queued', 'failed'],
  failed: ['escalated'],
  succeeded: [],
  escalated: [],
}

/** Whether `value` is a known Run status. */
export function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === 'string' && (RUN_STATUSES as readonly string[]).includes(value)
}

/** Whether a Run may move from `from` to `to`. */
export function canTransitionRun(from: RunStatus, to: RunStatus): boolean {
  return RUN_TRANSITIONS[from].includes(to)
}

/** Whether a Run is active (queued or running). */
export function isActiveRun(run: Pick<Run, 'status'>): boolean {
  return ACTIVE_RUN_STATUSES.includes(run.status)
}

/** Failure reported for an attempt. */
export interface RunError {
  /** Worker failure code. */
  readonly code: WorkerErrorCode
  /** Human-readable failure message. */
  readonly message: string
}

/** Evidence reference kinds written back on success. */
export const EVIDENCE_KINDS = ['deliverable', 'session', 'text'] as const

/** One evidence reference kind. */
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]

/** One success evidence reference. */
export interface EvidenceRef {
  /** Evidence kind. */
  readonly kind: EvidenceKind
  /** Short display label. */
  readonly label: string
  /** Evidence value (path, session id, or text). */
  readonly value: string
}

/** One execution attempt record for an Item. */
export interface Run {
  /** Identifier assigned by the domain, `RUN-<n>`. */
  readonly id: string
  /** Executed Item. */
  readonly itemId: string
  /** Executing Bot, fixed from `assignment.assignee` at dispatch. */
  readonly botId: string
  /** Current lifecycle status. */
  readonly status: RunStatus
  /** Number of attempts started; starts at 0. */
  readonly attempts: number
  /** Maximum attempts allowed, 1–5. */
  readonly maxAttempts: number
  /** Optional caller instructions, at most 2000 characters. */
  readonly instructions?: string
  /** DSH session id of the most recently started attempt. */
  readonly sessionId?: string
  /** Terminal success summary, at most 4096 UTF-8 bytes. */
  readonly summary?: string
  /** Most recent failed attempt error. */
  readonly error?: RunError
  /** Success evidence references, at most 20 entries. */
  readonly evidence: readonly EvidenceRef[]
  /** Decision Item created when the Run escalated. */
  readonly escalationItemId?: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last write time, epoch milliseconds. */
  readonly updatedAt: number
}

/** Input to `RunService.dispatch`. */
export interface DispatchInput {
  /** Optional instructions, at most 2000 characters. */
  readonly instructions?: string
  /** Optional maximum attempts, 1–5, default 2. */
  readonly maxAttempts?: number
  /** Calling actor recorded on `run/queued`. */
  readonly actor: string
}

/** Query for Run listing. */
export interface RunQuery {
  /** Restrict to one Item. */
  readonly itemId?: string
  /** Restrict to one Bot. */
  readonly botId?: string
  /** Restrict to one status. */
  readonly status?: RunStatus
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Opaque cursor from the previous page. */
  readonly cursor?: string
}

/** One page of Runs, newest first by `createdAt` then `id`. */
export interface RunPage {
  readonly runs: readonly Run[]
  /** Cursor for the next page when more Runs exist. */
  readonly next?: string
}

/** Event kinds stored in the shared Bot event stream. */
export const RUN_EVENT_KINDS = [
  'bot/created',
  'run/queued',
  'run/started',
  'run/failed',
  'run/succeeded',
  'run/escalated',
] as const

/** One Bot event kind. */
export type RunEventKind = (typeof RUN_EVENT_KINDS)[number]

/** Payload of `bot/created`. */
export interface BotCreatedPayload {
  readonly actor: string
  readonly at: number
  readonly name: string
  readonly folder: string
  readonly preset: string
}

/** Payload of `run/queued` (initial dispatch or retry). */
export interface RunQueuedPayload {
  readonly actor: string
  readonly at: number
  readonly attempt: number
}

/** Payload of `run/started`. */
export interface RunStartedPayload {
  readonly actor: string
  readonly at: number
  readonly attempt: number
  readonly sessionId: string
}

/** Payload of `run/failed`. */
export interface RunFailedPayload {
  readonly actor: string
  readonly at: number
  readonly attempt: number
  readonly sessionId: string
  readonly error: RunError
  readonly willRetry: boolean
  readonly escalationError?: string
}

/** Payload of `run/succeeded`. */
export interface RunSucceededPayload {
  readonly actor: string
  readonly at: number
  readonly attempt: number
  readonly sessionId: string
  readonly summary: string
  readonly evidence: readonly EvidenceRef[]
}

/** Payload of `run/escalated`. */
export interface RunEscalatedPayload {
  readonly actor: string
  readonly at: number
  readonly decisionItemId: string
}

/** Payload type per Bot event kind. */
export interface RunEventPayloadMap {
  'bot/created': BotCreatedPayload
  'run/queued': RunQueuedPayload
  'run/started': RunStartedPayload
  'run/failed': RunFailedPayload
  'run/succeeded': RunSucceededPayload
  'run/escalated': RunEscalatedPayload
}

/** One event waiting to be appended; the store assigns `seq`. */
export interface NewBotEvent<K extends RunEventKind = RunEventKind> {
  readonly kind: K
  readonly itemId?: string
  readonly runId?: string
  readonly botId: string
  readonly payload: RunEventPayloadMap[K]
}

/** One persisted event with its sequence number. */
export interface RunStoredEvent<K extends RunEventKind = RunEventKind> extends NewBotEvent<K> {
  readonly seq: number
}

/** Discriminated union of every persisted Bot event. */
export type BotEvent = { [K in RunEventKind]: RunStoredEvent<K> }[RunEventKind]

/** Query for Bot event replay. */
export interface RunEventQuery {
  /** Return events with `seq > since`; defaults to 0. */
  readonly since?: number
  /** Page size, 1–500, default 100. */
  readonly limit?: number
  /** Restrict to one Item. */
  readonly itemId?: string
  /** Restrict to one Bot. */
  readonly botId?: string
  /** Restrict to one Run. */
  readonly runId?: string
}

/** One page of Bot events. */
export interface RunEventPage {
  readonly events: readonly RunStoredEvent[]
  /** `seq` to pass as the next `since` when more events exist. */
  readonly next?: number
}
