/** Receipt application: token lookup, validation, idempotency, state machine, overdue, and escalation. */
import { EVIDENCE_KINDS, truncateUtf8Bytes, type EvidenceRef } from '@matter/bot'
import { ExternalError } from './errors.ts'
import { buildExternalEscalationDecision } from './escalation.ts'
import { hashReceiptToken } from './token.ts'
import type { ExternalTaskStore } from './stores.ts'
import type {
  EscalationReason,
  ExternalItems,
  ExternalTask,
  NewExternalEvent,
  ReceiptInput,
  ReceiptStatus,
} from './types.ts'
import {
  EXTERNAL_LIMITS,
  EXTERNAL_SYSTEM_ACTOR,
  canTransitionTask,
  isActiveTask,
  isReceiptStatus,
  isTerminalTask,
} from './types.ts'

/** Dependencies for `ReceiptService`. */
export interface ReceiptServiceOptions {
  /** Item operations used for completed-task status advancement and escalation decisions. */
  readonly items: ExternalItems
  /** Task store that persists tasks, token hashes, and events atomically. */
  readonly tasks: ExternalTaskStore
  /** Clock used for timestamps and overdue checks. */
  readonly now?: () => number
}

/** Per-call overrides for `ReceiptService.applyReceipt`. */
export interface ApplyReceiptOptions {
  /** Clock value used for this receipt instead of the service clock. */
  readonly now?: number
}

const RECEIPT_FIELDS = new Set(['taskId', 'seq', 'status', 'summary', 'evidence'])
const EVIDENCE_FIELDS = new Set(['kind', 'label', 'value'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(field: string, reason: string): ExternalError<'external/invalid'> {
  return new ExternalError('external/invalid', { field, reason })
}

function reasonOf(error: unknown): string {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  return String(error)
}

function parseReceiptInput(raw: unknown): ReceiptInput {
  if (!isRecord(raw)) throw invalid('body', 'receipt body must be a JSON object')
  for (const key of Object.keys(raw)) {
    if (!RECEIPT_FIELDS.has(key)) throw invalid(key, `unknown field ${key}`)
  }
  if (typeof raw.taskId !== 'string' || raw.taskId.length === 0) {
    throw invalid('taskId', 'taskId must be a non-empty string')
  }
  if (typeof raw.seq !== 'number' || !Number.isInteger(raw.seq) || raw.seq < 1) {
    throw invalid('seq', 'seq must be a positive integer')
  }
  if (typeof raw.status !== 'string' || !isReceiptStatus(raw.status)) {
    throw invalid('status', 'status must be accepted, in_progress, completed, rejected, or failed')
  }
  if (raw.summary !== undefined && typeof raw.summary !== 'string') {
    throw invalid('summary', 'summary must be a string')
  }
  let evidence: EvidenceRef[] | undefined
  if (raw.evidence !== undefined) {
    evidence = parseReceiptEvidence(raw.status, raw.evidence)
  }
  const summary = raw.summary === undefined
    ? undefined
    : truncateUtf8Bytes(raw.summary, EXTERNAL_LIMITS.summaryMaxBytes)
  return {
    taskId: raw.taskId,
    seq: raw.seq,
    status: raw.status,
    ...(summary !== undefined ? { summary } : {}),
    ...(evidence !== undefined ? { evidence } : {}),
  }
}

function parseReceiptEvidence(status: ReceiptStatus, value: unknown): EvidenceRef[] {
  if (status !== 'completed') {
    throw invalid('evidence', 'evidence is only allowed on completed receipts')
  }
  if (!Array.isArray(value)) {
    throw invalid('evidence', 'evidence must be an array')
  }
  if (value.length > EXTERNAL_LIMITS.maxEvidence) {
    throw invalid('evidence', `evidence must have at most ${EXTERNAL_LIMITS.maxEvidence} entries`)
  }
  const entries: EvidenceRef[] = []
  for (const entry of value) {
    if (!isRecord(entry)) throw invalid('evidence', 'evidence entry must be an object')
    for (const key of Object.keys(entry)) {
      if (!EVIDENCE_FIELDS.has(key)) throw invalid('evidence', `unknown evidence field ${key}`)
    }
    if (typeof entry.kind !== 'string' || !(EVIDENCE_KINDS as readonly string[]).includes(entry.kind)) {
      throw invalid('evidence', 'evidence kind must be deliverable, session, or text')
    }
    if (typeof entry.label !== 'string' || entry.label.length > EXTERNAL_LIMITS.evidenceFieldMaxLength) {
      throw invalid('evidence', `evidence label must be a string of at most ${EXTERNAL_LIMITS.evidenceFieldMaxLength} characters`)
    }
    if (typeof entry.value !== 'string' || entry.value.length > EXTERNAL_LIMITS.evidenceFieldMaxLength) {
      throw invalid('evidence', `evidence value must be a string of at most ${EXTERNAL_LIMITS.evidenceFieldMaxLength} characters`)
    }
    entries.push({ kind: entry.kind as EvidenceRef['kind'], label: entry.label, value: entry.value })
  }
  return entries
}

/** Applies external receipts and sweeps active tasks past their deadline. */
export class ReceiptService {
  private readonly items: ExternalItems
  private readonly tasks: ExternalTaskStore
  private readonly now: () => number

  constructor(options: ReceiptServiceOptions) {
    this.items = options.items
    this.tasks = options.tasks
    this.now = options.now ?? Date.now
  }

  /**
   * Validate the token and receipt body, enforce sequence idempotency and
   * transition rules, mark overdue tasks, and apply the receipt atomically.
   */
  applyReceipt(token: unknown, input: unknown, options?: ApplyReceiptOptions): ExternalTask {
    const task = this.resolveTaskByToken(token)
    const receipt = parseReceiptInput(input)
    if (receipt.taskId !== task.id) {
      throw new ExternalError('external/token-mismatch', { taskId: receipt.taskId })
    }
    if (receipt.seq <= task.lastReceiptSeq) return task
    const at = options?.now ?? this.now()
    if (isTerminalTask(task.status)) {
      throw new ExternalError('external/task-closed', { taskId: task.id, status: task.status })
    }
    if (task.deadlineAt <= at) {
      this.markOverdueTask(task, at)
      throw new ExternalError('external/task-closed', { taskId: task.id, status: 'overdue' })
    }
    if (!canTransitionTask(task.status, receipt.status)) {
      throw new ExternalError('external/transition-invalid', {
        taskId: task.id,
        from: task.status,
        to: receipt.status,
      })
    }
    return this.applyValidReceipt(task, receipt, at)
  }

  /** Mark active tasks at or past their deadline as overdue and escalate each one. */
  sweepOverdue(now?: number): readonly ExternalTask[] {
    const at = now ?? this.now()
    const due: ExternalTask[] = []
    let cursor: string | undefined
    for (;;) {
      const page = cursor === undefined
        ? this.tasks.listTasks({ limit: EXTERNAL_LIMITS.maxLimit })
        : this.tasks.listTasks({ limit: EXTERNAL_LIMITS.maxLimit, cursor })
      for (const task of page.tasks) {
        if (isActiveTask(task.status) && task.deadlineAt <= at) due.push(task)
      }
      if (page.next === undefined) break
      cursor = page.next
    }
    return due.map(task => this.markOverdueTask(task, at))
  }

  private resolveTaskByToken(token: unknown): ExternalTask {
    if (token === undefined || token === null || token === '') {
      throw new ExternalError('external/unauthorized', { reason: 'missing-token' })
    }
    if (typeof token !== 'string') {
      throw new ExternalError('external/unauthorized', { reason: 'invalid-token' })
    }
    const taskId = this.tasks.getTaskIdByTokenHash(hashReceiptToken(token))
    if (taskId === undefined) {
      throw new ExternalError('external/unauthorized', { reason: 'invalid-token' })
    }
    const task = this.tasks.getTask(taskId)
    if (task === undefined) throw new ExternalError('external/task-not-found', { taskId })
    return task
  }

  private applyValidReceipt(task: ExternalTask, receipt: ReceiptInput, at: number): ExternalTask {
    const actor = `external:${task.executorId}`
    const base: ExternalTask = {
      ...task,
      status: receipt.status,
      lastReceiptSeq: receipt.seq,
      ...(receipt.summary !== undefined ? { summary: receipt.summary } : {}),
      updatedAt: at,
    }
    if (receipt.status === 'accepted') {
      const event: NewExternalEvent = {
        kind: 'external/accepted',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: { actor, at, receiptSeq: receipt.seq },
      }
      this.tasks.putTask(base, [event])
      return base
    }
    if (receipt.status === 'in_progress') {
      const event: NewExternalEvent = {
        kind: 'external/progress',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: {
          actor,
          at,
          receiptSeq: receipt.seq,
          ...(receipt.summary !== undefined ? { summary: receipt.summary } : {}),
        },
      }
      this.tasks.putTask(base, [event])
      return base
    }
    if (receipt.status === 'completed') {
      const evidence = receipt.evidence === undefined ? [] : [...receipt.evidence]
      const next: ExternalTask = { ...base, evidence }
      const event: NewExternalEvent = {
        kind: 'external/completed',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: {
          actor,
          at,
          receiptSeq: receipt.seq,
          ...(receipt.summary !== undefined ? { summary: receipt.summary } : {}),
          evidence,
        },
      }
      this.tasks.putTask(next, [event])
      const item = this.items.get(task.itemId)
      if (item !== undefined && item.status === 'in_progress') {
        this.items.update(item.id, { status: 'done', actor })
      }
      return next
    }
    return this.applyTerminalReceipt(base, task, receipt, at, actor)
  }

  private applyTerminalReceipt(
    base: ExternalTask,
    task: ExternalTask,
    receipt: ReceiptInput,
    at: number,
    actor: string,
  ): ExternalTask {
    const reason: EscalationReason = receipt.status === 'rejected' ? 'rejected' : 'failed'
    const escalation = this.tryEscalate(base, reason)
    const next: ExternalTask = {
      ...base,
      ...(escalation.decisionItemId !== undefined ? { escalationItemId: escalation.decisionItemId } : {}),
    }
    const summary = receipt.summary !== undefined ? { summary: receipt.summary } : {}
    const escalationError = escalation.escalationError !== undefined
      ? { escalationError: escalation.escalationError }
      : {}
    const event: NewExternalEvent = reason === 'rejected'
      ? {
          kind: 'external/rejected',
          taskId: task.id,
          itemId: task.itemId,
          executorId: task.executorId,
          payload: { actor, at, receiptSeq: receipt.seq, ...summary, ...escalationError },
        }
      : {
          kind: 'external/failed',
          taskId: task.id,
          itemId: task.itemId,
          executorId: task.executorId,
          payload: { actor, at, receiptSeq: receipt.seq, ...summary, ...escalationError },
        }
    const events: NewExternalEvent[] = [event]
    const decisionItemId = escalation.decisionItemId
    if (decisionItemId !== undefined) {
      events.push({
        kind: 'external/escalated',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: { actor: EXTERNAL_SYSTEM_ACTOR, at, decisionItemId, reason },
      })
    }
    this.tasks.putTask(next, events)
    return next
  }

  private markOverdueTask(task: ExternalTask, at: number): ExternalTask {
    const escalation = this.tryEscalate(task, 'overdue')
    const next: ExternalTask = {
      ...task,
      status: 'overdue',
      updatedAt: at,
      ...(escalation.decisionItemId !== undefined ? { escalationItemId: escalation.decisionItemId } : {}),
    }
    const events: NewExternalEvent[] = [{
      kind: 'external/overdue',
      taskId: task.id,
      itemId: task.itemId,
      executorId: task.executorId,
      payload: {
        actor: EXTERNAL_SYSTEM_ACTOR,
        at,
        deadlineAt: task.deadlineAt,
        ...(escalation.escalationError !== undefined ? { escalationError: escalation.escalationError } : {}),
      },
    }]
    const decisionItemId = escalation.decisionItemId
    if (decisionItemId !== undefined) {
      events.push({
        kind: 'external/escalated',
        taskId: task.id,
        itemId: task.itemId,
        executorId: task.executorId,
        payload: { actor: EXTERNAL_SYSTEM_ACTOR, at, decisionItemId, reason: 'overdue' },
      })
    }
    this.tasks.putTask(next, events)
    return next
  }

  private tryEscalate(
    task: ExternalTask,
    reason: EscalationReason,
  ): { decisionItemId?: string; escalationError?: string } {
    if (task.escalationItemId !== undefined) return {}
    const item = this.items.get(task.itemId)
    if (item === undefined) return { escalationError: `Item ${task.itemId} not found` }
    try {
      const plan = buildExternalEscalationDecision(item, task, reason)
      const decision = this.items.create({
        title: plan.title,
        capabilities: plan.capabilities,
        fields: { decision: { ...plan.fields } },
        actor: plan.actor,
      })
      return { decisionItemId: decision.id }
    } catch (error) {
      return { escalationError: reasonOf(error) }
    }
  }
}