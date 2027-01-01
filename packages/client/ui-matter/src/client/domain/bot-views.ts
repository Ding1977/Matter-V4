/**
 * Pure Bot/Run projections for the Bots panel and the Item detail execution
 * timeline. Zero React or DOM dependency; malformed wire data is defaulted or
 * skipped instead of throwing.
 *
 * @module @matter/ui-matter/client/domain/bot-views
 */
import type {
  Bot,
  EvidenceRef,
  ExternalStoredEvent,
  Item,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../contract/index.ts'
import {
  orderTimelineEntries,
  toEvidenceViewModel,
  type DshSessionEventLike,
  type EvidenceViewModel,
  type PresentedFile,
} from './decision-views.ts'

/** One Bot with its recent Runs, newest first. */
export interface BotViewModel extends Bot {
  /** Runs executed by this Bot, newest first. */
  readonly runs: readonly Run[]
  /** Most recent Run for this Bot, when it has run at least once. */
  readonly latestRun?: Run
  /** Number of active (queued or running) Runs for this Bot. */
  readonly runningCount: number
}

/** Projected Bots panel model. */
export interface BotsViewModel {
  /** Bots in input order with their Runs attached. */
  readonly bots: readonly BotViewModel[]
  /** Total number of Bots. */
  readonly totalBots: number
  /** Active Runs across all Bots. */
  readonly runningCount: number
}

/** Projected execution state for one Item. */
export interface ExecutionViewModel {
  /** Bot id stored in `assignment.assignee`, when assigned. */
  readonly assignee?: string
  /** Display name for the assignee, falling back to the raw id. */
  readonly assigneeName?: string
  /** Most recent Run for the Item, when present in the supplied list. */
  readonly latestRun?: Run
  /** Active Run for the Item, when one is queued or running. */
  readonly activeRun?: Run
  /** True when the Item is assigned and has no active Run. */
  readonly canDispatch: boolean
  /** True when any Run for the Item is queued or running. */
  readonly hasActiveRun: boolean
}

/** Evidence references merged from Runs and DSH session events. */
export interface RunEvidenceViewModel extends EvidenceViewModel {
  /** Every evidence reference copied from the supplied Runs in order. */
  readonly references: readonly EvidenceRef[]
}

/** Origin of one Item timeline entry. */
export type ItemTimelineSource = 'item' | 'run' | 'external' | 'session'

/** One merged Item, Run, external task, or DSH session timeline entry. */
export interface ItemTimelineEntry {
  /** Event source. */
  readonly source: ItemTimelineSource
  /** Event kind or DSH event type. */
  readonly kind: string
  /** Monotonic sequence number within the source log. */
  readonly seq: number
  /** Event time, epoch milliseconds. */
  readonly time: number
  /** Actor recorded on the payload, when present. */
  readonly actor?: string
  /** Run id attached to a Run event. */
  readonly runId?: string
  /** Bot id attached to a Run event. */
  readonly botId?: string
  /** Task id attached to an external event. */
  readonly taskId?: string
  /** Executor id attached to an external event. */
  readonly executorId?: string
  /** Receipt sequence number carried by an external receipt event. */
  readonly receiptSeq?: number
  /** Escalation reason carried by external/escalated. */
  readonly reason?: string
  /** Item id attached to an Item, Run, or external event. */
  readonly itemId?: string
  /** Attempt number carried by a Run event. */
  readonly attempt?: number
  /** DSH session id carried by a Run event. */
  readonly sessionId?: string
  /** Failure code from a run/failed event. */
  readonly errorCode?: string
  /** Failure message from a run/failed event. */
  readonly errorMessage?: string
  /** Whether a failed attempt will retry. */
  readonly willRetry?: boolean
  /** Escalation failure reason recorded on a terminal run/failed event. */
  readonly escalationError?: string
  /** Decision Item id carried by run/escalated. */
  readonly decisionItemId?: string
  /** Success summary carried by run/succeeded. */
  readonly summary?: string
  /** Evidence references carried by run/succeeded. */
  readonly evidence?: readonly EvidenceRef[]
  /** Changed field paths carried by item/updated. */
  readonly changed?: readonly string[]
  /** Item lifecycle status carried by item/created or item/updated. */
  readonly itemStatus?: string
  /** Item title carried by item/created. */
  readonly itemTitle?: string
  /** Assignee id carried by an assignment update. */
  readonly assignee?: string
  /** Capability id carried by capability/attached. */
  readonly capabilityId?: string
  /** Bot display name carried by bot/created. */
  readonly botName?: string
  /** Raw event payload or DSH event data. */
  readonly data?: unknown
}

const ITEM_TIMELINE_ORDER: Readonly<Record<ItemTimelineSource, number>> = { item: 0, run: 1, external: 2, session: 3 }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function finiteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function isActiveRun(run: Pick<Run, 'status'>): boolean {
  return run.status === 'queued' || run.status === 'running'
}

function compareRunsNewestFirst(left: Run, right: Run): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  return right.id.localeCompare(left.id, undefined, { numeric: true })
}

function evidenceListOf(value: unknown): EvidenceRef[] | undefined {
  if (!Array.isArray(value)) return undefined
  const refs: EvidenceRef[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.kind !== 'string' || typeof entry.label !== 'string' || typeof entry.value !== 'string') {
      continue
    }
    if (entry.kind !== 'deliverable' && entry.kind !== 'session' && entry.kind !== 'text') continue
    refs.push({ kind: entry.kind, label: entry.label, value: entry.value })
  }
  return refs
}

function stringListOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string')
}

function itemTimelineEntry(event: StoredEvent): ItemTimelineEntry {
  const payload: unknown = event.payload
  const record = isRecord(payload) ? payload : {}
  const item = isRecord(record.item) ? record.item : {}
  const fields = isRecord(item.fields) ? item.fields : {}
  const assignment = isRecord(fields.assignment) ? fields.assignment : {}
  const changed = stringListOf(record.changed)
  const itemStatus = optionalString(item.status)
  const itemTitle = optionalString(item.title)
  const assignee = optionalString(assignment.assignee)
  return {
    source: 'item',
    kind: event.kind,
    seq: event.seq,
    time: finiteNumber(record.at),
    actor: optionalString(record.actor),
    itemId: event.itemId,
    changed,
    itemStatus,
    itemTitle,
    assignee,
    capabilityId: optionalString(record.capabilityId),
    data: payload,
  }
}

function runTimelineEntry(event: RunStoredEvent): ItemTimelineEntry {
  const payload: unknown = event.payload
  const record = isRecord(payload) ? payload : {}
  const error = isRecord(record.error) ? record.error : {}
  return {
    source: 'run',
    kind: event.kind,
    seq: event.seq,
    time: finiteNumber(record.at),
    actor: optionalString(record.actor),
    runId: optionalString(event.runId),
    botId: optionalString(event.botId),
    itemId: optionalString(event.itemId),
    attempt: optionalNumber(record.attempt),
    sessionId: optionalString(record.sessionId),
    errorCode: optionalString(error.code),
    errorMessage: optionalString(error.message),
    willRetry: typeof record.willRetry === 'boolean' ? record.willRetry : undefined,
    escalationError: optionalString(record.escalationError),
    decisionItemId: optionalString(record.decisionItemId),
    summary: optionalString(record.summary),
    evidence: evidenceListOf(record.evidence),
    botName: optionalString(record.name),
    data: payload,
  }
}

function externalTimelineEntry(event: ExternalStoredEvent): ItemTimelineEntry {
  const payload: unknown = event.payload
  const record = isRecord(payload) ? payload : {}
  return {
    source: 'external',
    kind: event.kind,
    seq: event.seq,
    time: finiteNumber(record.at),
    actor: optionalString(record.actor),
    itemId: optionalString(event.itemId),
    taskId: optionalString(event.taskId),
    executorId: optionalString(event.executorId),
    receiptSeq: optionalNumber(record.receiptSeq),
    summary: optionalString(record.summary),
    evidence: evidenceListOf(record.evidence),
    decisionItemId: optionalString(record.decisionItemId),
    escalationError: optionalString(record.escalationError),
    reason: optionalString(record.reason),
    data: payload,
  }
}

function sessionTimelineEntry(event: DshSessionEventLike): ItemTimelineEntry {
  const data = isRecord(event.data) ? event.data : {}
  return {
    source: 'session',
    kind: event.type,
    seq: event.seq,
    time: finiteNumber(event.time),
    sessionId: optionalString(data.sessionId),
    data: event.data,
  }
}

/**
 * Project Bots with their Runs sorted newest first, plus per-Bot and total
 * active Run counts. Runs whose `botId` matches no supplied Bot are ignored in
 * the Bot projections.
 */
export function toBotsViewModel(bots: readonly Bot[], runs: readonly Run[]): BotsViewModel {
  const projected = bots.map((bot): BotViewModel => {
    const own = runs.filter(run => run.botId === bot.id).sort(compareRunsNewestFirst)
    const runningCount = own.filter(isActiveRun).length
    return {
      ...bot,
      runs: own,
      latestRun: own[0],
      runningCount,
    }
  })
  return {
    bots: projected,
    totalBots: projected.length,
    runningCount: projected.reduce((sum, bot) => sum + bot.runningCount, 0),
  }
}

/**
 * Project one Item's assignment state and latest Run. Runs are filtered to the
 * Item and sorted newest first; `canDispatch` requires an assignee and no
 * active Run.
 */
export function toExecutionViewModel(
  item: Item,
  bots: readonly Bot[],
  runs: readonly Run[],
): ExecutionViewModel {
  const rawAssignee = item.fields.assignment?.assignee
  const assignee = typeof rawAssignee === 'string' && rawAssignee.length > 0 ? rawAssignee : undefined
  const bot = bots.find(entry => entry.id === assignee)
  const assigneeName = assignee === undefined ? undefined : (bot?.name ?? assignee)
  const own = runs.filter(run => run.itemId === item.id).sort(compareRunsNewestFirst)
  const latestRun = own[0]
  const activeRun = own.find(isActiveRun)
  return {
    assignee,
    assigneeName,
    latestRun,
    activeRun,
    canDispatch: assignee !== undefined && activeRun === undefined,
    hasActiveRun: activeRun !== undefined,
  }
}

/**
 * Merge Item events, Run events, optional DSH session events, and optional
 * external task events into one ascending timeline. Ties sort
 * `item → run → external → session`, then ascending `seq`.
 */
export function toItemTimelineViewModel(
  itemEvents: readonly StoredEvent[],
  runEvents: readonly RunStoredEvent[],
  sessionEvents: readonly DshSessionEventLike[] = [],
  externalEvents: readonly ExternalStoredEvent[] = [],
): ItemTimelineEntry[] {
  return orderTimelineEntries([
    ...itemEvents.map(itemTimelineEntry),
    ...runEvents.map(runTimelineEntry),
    ...externalEvents.map(externalTimelineEntry),
    ...sessionEvents.map(sessionTimelineEntry),
  ], ITEM_TIMELINE_ORDER)
}

/**
 * Merge Run evidence references with DSH session evidence. Run
 * `deliverable` refs are added to `presented` when no session event already
 * declared the same path; all Run references are returned in `references`.
 */
export function toRunEvidenceViewModel(
  runs: readonly Run[],
  sessionEvents: readonly DshSessionEventLike[],
): RunEvidenceViewModel {
  const base = toEvidenceViewModel(sessionEvents)
  const presented: PresentedFile[] = [...base.presented]
  const references: EvidenceRef[] = []
  for (const run of runs) {
    for (const ref of run.evidence) {
      references.push(ref)
      if (ref.kind !== 'deliverable') continue
      if (presented.some(file => file.path === ref.value)) continue
      presented.push({ path: ref.value, description: ref.label })
    }
  }
  return { presented, changes: base.changes, references }
}
