/**
 * Pure view-model projections for the decision queue, merged timeline, and
 * session evidence. These helpers contain no React or DOM dependency so they
 * can run in tests and feed slot components later. Malformed wire data is
 * skipped or defaulted instead of throwing.
 */
import type { Item, StoredEvent } from '../contract/index.ts'

/** Decision kind accepted by the `decision` capability enum. */
export type DecisionKind = 'decision' | 'question' | 'approval'

/** Business state of a decision capability. */
export type DecisionState = 'open' | 'answered'

/** One card in the Needs-you or history decision queue. */
export interface DecisionCard {
  /** Decision Item id; the capability has no independent id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Decision kind; defaults to `decision` when missing or invalid. */
  readonly kind: DecisionKind
  /** Business state; defaults to `open` when missing or invalid. */
  readonly state: DecisionState
  /** Question or prompt presented to the human. */
  readonly prompt?: string
  /** Selectable answers; omitted when the field is not a string array. */
  readonly options?: readonly string[]
  /** Bot-recommended option. */
  readonly recommended?: string
  /** Recorded answer once the decision is answered. */
  readonly answer?: string
  /** DSH session tied to the decision for Timeline and Evidence lookups. */
  readonly sessionId?: string
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last update time, epoch milliseconds. */
  readonly updatedAt: number
}

/** One DSH session event on the wire; local shape independent of DSH packages. */
export interface DshSessionEventLike {
  /** Event type, for example `deliverables/presented`. */
  readonly type: string
  /** Monotonic session sequence number. */
  readonly seq: number
  /** Event time, epoch milliseconds. */
  readonly time: number
  /** Event payload; its shape depends on `type`. */
  readonly data?: unknown
}

/** Origin of a timeline entry. */
export type TimelineSource = 'matter' | 'dsh'

/** One entry in the merged Matter and DSH session timeline. */
export interface TimelineEntry {
  /** Whether the entry comes from the Item event log or a DSH session. */
  readonly source: TimelineSource
  /** Matter event kind or DSH event type. */
  readonly kind: string
  /** Monotonic sequence number within the source log. */
  readonly seq: number
  /** Event time, epoch milliseconds. */
  readonly time: number
  /** Actor recorded on the Matter event payload, when present. */
  readonly actor?: string
  /** Underlying Matter payload or DSH event data. */
  readonly data?: unknown
}

/** One file declared by a `deliverables/presented` session event. */
export interface PresentedFile {
  /** Original file path as declared by the session. */
  readonly path: string
  /** Optional description supplied with the file. */
  readonly description?: string
}

/** One file from a `workspace/changes` session event summary. */
export interface WorkspaceChangedFile {
  /** Path relative to the session working directory, or an absolute path. */
  readonly path: string
  /** Slash-separated display label; defaults to `path` when missing. */
  readonly display: string
  /** Lines added; `0` when missing, non-numeric, or not finite. */
  readonly added: number
  /** Lines deleted; `0` when missing, non-numeric, or not finite. */
  readonly deleted: number
  /** True when the file is binary. */
  readonly binary?: boolean
  /** True when the file exceeded the capture size limit. */
  readonly oversized?: boolean
}

/** Evidence projected from DSH session events. */
export interface EvidenceViewModel {
  /** Files declared by `deliverables/presented` events in event order. */
  readonly presented: PresentedFile[]
  /** Files listed by `workspace/changes` events in event order. */
  readonly changes: WorkspaceChangedFile[]
}

const DECISION_KINDS: readonly DecisionKind[] = ['decision', 'question', 'approval']
const DECISION_STATES: readonly DecisionState[] = ['open', 'answered']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function decisionKindOf(value: unknown): DecisionKind {
  if (typeof value === 'string' && (DECISION_KINDS as readonly string[]).includes(value)) {
    return value as DecisionKind
  }
  return 'decision'
}

function decisionStateOf(value: unknown): DecisionState {
  if (typeof value === 'string' && (DECISION_STATES as readonly string[]).includes(value)) {
    return value as DecisionState
  }
  return 'open'
}

function stringArrayOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/**
 * Project decision Items to queue cards using `fields.decision`.
 * Missing or invalid `kind` / `state` fall back to the capability defaults;
 * missing optional fields are omitted. No filtering is performed.
 */
export function toDecisionQueueViewModel(items: readonly Item[]): { cards: DecisionCard[] } {
  const cards = items.map((item): DecisionCard => {
    const fields: Readonly<Record<string, unknown>> = item.fields.decision ?? {}
    const prompt = optionalString(fields.prompt)
    const options = stringArrayOf(fields.options)
    const recommended = optionalString(fields.recommended)
    const answer = optionalString(fields.answer)
    const sessionId = optionalString(fields.sessionId)
    return {
      id: item.id,
      title: item.title,
      kind: decisionKindOf(fields.kind),
      state: decisionStateOf(fields.state),
      ...(prompt === undefined ? {} : { prompt }),
      ...(options === undefined ? {} : { options }),
      ...(recommended === undefined ? {} : { recommended }),
      ...(answer === undefined ? {} : { answer }),
      ...(sessionId === undefined ? {} : { sessionId }),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    }
  })
  return { cards }
}

/**
 * Initial option selection for a decision card: the bot recommendation when it
 * is one of the offered options, otherwise undefined.
 */
export function initialDecisionAnswer(card: DecisionCard): string | undefined {
  if (card.recommended === undefined || card.options === undefined) return undefined
  return card.options.includes(card.recommended) ? card.recommended : undefined
}

function matterTimelineEntry(event: StoredEvent): TimelineEntry {
  const payload: unknown = event.payload
  const record = isRecord(payload) ? payload : {}
  const time = finiteNumber(record.at, 0)
  const actor = optionalString(record.actor)
  return {
    source: 'matter',
    kind: event.kind,
    seq: event.seq,
    time,
    ...(actor === undefined ? {} : { actor }),
    data: payload,
  }
}

function dshTimelineEntry(event: DshSessionEventLike): TimelineEntry {
  return {
    source: 'dsh',
    kind: event.type,
    seq: event.seq,
    time: finiteNumber(event.time, 0),
    ...(event.data === undefined ? {} : { data: event.data }),
  }
}

const TIMELINE_SOURCE_ORDER: Readonly<Record<TimelineSource, number>> = { matter: 0, dsh: 1 }

/** One event shape accepted by {@link orderTimelineEntries}. */
export interface OrderableTimelineEntry {
  /** Source rank key looked up in the order map. */
  readonly source: string
  /** Event time, epoch milliseconds. */
  readonly time: number
  /** Monotonic sequence number within the source log. */
  readonly seq: number
}

/**
 * Sort entries by time ascending, then source rank, then ascending `seq`.
 * Shared by the Matter/DSH merge and the Item/Run/Session timeline merge so
 * tie ordering is defined once.
 */
export function orderTimelineEntries<T extends OrderableTimelineEntry>(
  entries: readonly T[],
  order: Readonly<Record<string, number>>,
): T[] {
  return [...entries].sort((left, right) => {
    if (left.time !== right.time) return left.time - right.time
    if (left.source !== right.source) return order[left.source] - order[right.source]
    return left.seq - right.seq
  })
}

/**
 * Merge Matter Item events and DSH session events into one ascending timeline.
 * Matter entries take `payload.at` and optional `payload.actor`; DSH entries
 * take `time`. Ties sort with Matter before DSH, then ascending `seq`.
 */
export function toTimelineViewModel(
  itemEvents: readonly StoredEvent[],
  sessionEvents: readonly DshSessionEventLike[],
): TimelineEntry[] {
  return orderTimelineEntries([
    ...itemEvents.map(matterTimelineEntry),
    ...sessionEvents.map(dshTimelineEntry),
  ], TIMELINE_SOURCE_ORDER)
}

function presentedFilesOf(data: unknown): PresentedFile[] {
  if (!isRecord(data) || !Array.isArray(data.files)) return []
  const files: PresentedFile[] = []
  for (const entry of data.files) {
    if (!isRecord(entry) || typeof entry.path !== 'string' || entry.path.length === 0) continue
    const description = optionalString(entry.description)
    files.push({
      path: entry.path,
      ...(description === undefined ? {} : { description }),
    })
  }
  return files
}

function changedFileOf(entry: unknown): WorkspaceChangedFile | undefined {
  if (!isRecord(entry) || typeof entry.path !== 'string' || entry.path.length === 0) return undefined
  const display = typeof entry.display === 'string' ? entry.display : entry.path
  return {
    path: entry.path,
    display,
    added: finiteNumber(entry.added, 0),
    deleted: finiteNumber(entry.deleted, 0),
    ...(entry.binary === true ? { binary: true } : {}),
    ...(entry.oversized === true ? { oversized: true } : {}),
  }
}

function changedFilesOf(data: unknown): WorkspaceChangedFile[] {
  if (!isRecord(data) || !Array.isArray(data.files)) return []
  const files: WorkspaceChangedFile[] = []
  for (const entry of data.files) {
    const file = changedFileOf(entry)
    if (file !== undefined) files.push(file)
  }
  return files
}

/**
 * Project DSH session events to evidence lists, keeping only
 * `deliverables/presented` and `workspace/changes` events and skipping
 * malformed entries.
 */
export function toEvidenceViewModel(sessionEvents: readonly DshSessionEventLike[]): EvidenceViewModel {
  const presented: PresentedFile[] = []
  const changes: WorkspaceChangedFile[] = []
  for (const event of sessionEvents) {
    if (event.type === 'deliverables/presented') {
      presented.push(...presentedFilesOf(event.data))
    } else if (event.type === 'workspace/changes') {
      changes.push(...changedFilesOf(event.data))
    }
  }
  return { presented, changes }
}
