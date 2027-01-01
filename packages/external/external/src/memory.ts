/** In-memory providers for external executors, tasks, token hashes, and the shared event stream. */
import { ExternalError } from './errors.ts'
import type { ExternalStore, ExternalTaskStore } from './stores.ts'
import type {
  ExternalEventPage,
  ExternalEventQuery,
  ExternalExecutor,
  ExternalStoredEvent,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
  NewExternalEvent,
} from './types.ts'
import { EXTERNAL_LIMITS, isExternalTaskStatus } from './types.ts'

type CursorKey = readonly [createdAt: number, id: string]

function validateLimit(limit: number | undefined): number {
  if (limit === undefined) return EXTERNAL_LIMITS.defaultLimit
  if (!Number.isInteger(limit) || limit < 1 || limit > EXTERNAL_LIMITS.maxLimit) {
    throw new ExternalError('external/invalid', {
      field: 'limit',
      reason: `limit must be an integer between 1 and ${EXTERNAL_LIMITS.maxLimit}`,
    })
  }
  return limit
}

function validateSince(since: number | undefined): number {
  if (since === undefined) return 0
  if (!Number.isInteger(since) || since < 0) {
    throw new ExternalError('external/invalid', {
      field: 'since',
      reason: 'since must be a non-negative integer',
    })
  }
  return since
}

function invalidCursor(reason: string): ExternalError<'external/invalid'> {
  return new ExternalError('external/invalid', { field: 'cursor', reason })
}

function decodeCursor(cursor: string): CursorKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalidCursor('cursor is not valid base64url JSON')
  }
  if (!Array.isArray(parsed)) throw invalidCursor('cursor must encode a [createdAt, id] array')
  if (parsed.length !== 2) throw invalidCursor('cursor must encode exactly two values')
  const createdAt: unknown = parsed[0]
  const id: unknown = parsed[1]
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw invalidCursor('cursor createdAt must be a finite number')
  }
  if (typeof id !== 'string') throw invalidCursor('cursor id must be a string')
  return [createdAt, id]
}

function encodeCursor(task: ExternalTask): string {
  return Buffer.from(JSON.stringify([task.createdAt, task.id]), 'utf8').toString('base64url')
}

/** Compare tasks newest first: `createdAt` descending, then `id` descending. */
function compareTasks(left: ExternalTask, right: ExternalTask): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  return right.id.localeCompare(left.id)
}

/** Positive when `task` sorts after `cursor` (older, or same time with smaller id). */
function compareTaskToCursor(task: ExternalTask, cursor: CursorKey): number {
  if (task.createdAt !== cursor[0]) return cursor[0] - task.createdAt
  return cursor[1].localeCompare(task.id)
}

/** In-memory external executor store. */
export class MemoryExternalStore implements ExternalStore {
  private readonly executors = new Map<string, ExternalExecutor>()

  /** Insert an executor record, rejecting duplicate ids. */
  insertExecutor(executor: ExternalExecutor): void {
    if (this.executors.has(executor.id)) {
      throw new Error(`ExternalExecutor ${executor.id} already exists`)
    }
    this.executors.set(executor.id, executor)
  }

  /** Read one executor by id. */
  getExecutor(id: string): ExternalExecutor | undefined {
    return this.executors.get(id)
  }

  /** List stored executors in insertion order. */
  listExecutors(): readonly ExternalExecutor[] {
    return [...this.executors.values()]
  }
}

/** In-memory task store with an append-only shared event stream and token hash index. */
export class MemoryExternalTaskStore implements ExternalTaskStore {
  private readonly tasks = new Map<string, ExternalTask>()
  private readonly events: ExternalStoredEvent[] = []
  private readonly tokenHashes = new Map<string, string>()
  private nextSeq = 1

  /** Insert a task and append its events atomically; reject duplicate task ids. */
  insertTask(task: ExternalTask, events: readonly NewExternalEvent[]): void {
    if (this.tasks.has(task.id)) throw new Error(`ExternalTask ${task.id} already exists`)
    this.validateTaskEvents(task, events)
    for (const event of events) this.appendEvent(event)
    this.tasks.set(task.id, task)
  }

  /** Replace an existing task and append its events atomically. */
  putTask(task: ExternalTask, events: readonly NewExternalEvent[]): void {
    const existing = this.tasks.get(task.id)
    if (existing === undefined) throw new Error(`ExternalTask ${task.id} not found`)
    if (task.updatedAt < existing.updatedAt) {
      throw new Error(`ExternalTask ${task.id} updatedAt moved backwards`)
    }
    this.validateTaskEvents(task, events)
    for (const event of events) this.appendEvent(event)
    this.tasks.set(task.id, task)
  }

  /** Read one task by id. */
  getTask(id: string): ExternalTask | undefined {
    return this.tasks.get(id)
  }

  /** Filter, sort newest first, and page tasks; invalid inputs throw `external/invalid`. */
  listTasks(query: ExternalTaskQuery = {}): ExternalTaskPage {
    const limit = validateLimit(query.limit)
    if (query.status !== undefined && !isExternalTaskStatus(query.status)) {
      throw new ExternalError('external/invalid', {
        field: 'status',
        reason: `unknown status ${String(query.status)}`,
      })
    }
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const matching: ExternalTask[] = []
    for (const task of this.tasks.values()) {
      if (query.itemId !== undefined && task.itemId !== query.itemId) continue
      if (query.executorId !== undefined && task.executorId !== query.executorId) continue
      if (query.status !== undefined && task.status !== query.status) continue
      matching.push(task)
    }
    matching.sort(compareTasks)
    const remaining = cursor === undefined
      ? matching
      : matching.filter(task => compareTaskToCursor(task, cursor) > 0)
    const page = remaining.slice(0, limit)
    if (remaining.length > limit) {
      const last = page[page.length - 1]
      return { tasks: page, next: encodeCursor(last) }
    }
    return { tasks: page }
  }

  /** Append one event to the shared stream and assign the next monotonic `seq`. */
  appendEvent(event: NewExternalEvent): ExternalStoredEvent {
    const stored = { ...event, seq: this.nextSeq } as ExternalStoredEvent
    this.nextSeq += 1
    this.events.push(stored)
    return stored
  }

  /** Read events in ascending `seq` order, filtered and paged. */
  readEvents(query: ExternalEventQuery = {}): ExternalEventPage {
    const limit = validateLimit(query.limit)
    const since = validateSince(query.since)
    const matching = this.events.filter(event => {
      if (event.seq <= since) return false
      if (query.itemId !== undefined && event.itemId !== query.itemId) return false
      if (query.executorId !== undefined && event.executorId !== query.executorId) return false
      if (query.taskId !== undefined && event.taskId !== query.taskId) return false
      return true
    })
    const page = matching.slice(0, limit)
    if (matching.length > limit) {
      return { events: page, next: page[page.length - 1].seq }
    }
    return { events: page }
  }

  /** Register a token hash to task id binding; reject duplicate hashes. */
  putTokenHash(hash: string, taskId: string): void {
    if (this.tokenHashes.has(hash)) throw new Error('token hash already registered')
    this.tokenHashes.set(hash, taskId)
  }

  /** Resolve a token hash to its task id. */
  getTaskIdByTokenHash(hash: string): string | undefined {
    return this.tokenHashes.get(hash)
  }

  private validateTaskEvents(task: ExternalTask, events: readonly NewExternalEvent[]): void {
    for (const event of events) {
      if (event.taskId !== task.id) throw new Error(`event ${event.kind} does not target Task ${task.id}`)
      if (event.itemId !== task.itemId) throw new Error(`event ${event.kind} does not match Item ${task.itemId}`)
      if (event.executorId !== task.executorId) {
        throw new Error(`event ${event.kind} does not match executor ${task.executorId}`)
      }
    }
  }
}