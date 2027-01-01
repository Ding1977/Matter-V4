/** External task dispatch, lookup, listing, and shared event replay. */
import { ItemError } from '@matter/item'
import { ExternalError } from './errors.ts'
import { generateReceiptToken, hashReceiptToken } from './token.ts'
import type { ExternalStore, ExternalTaskStore } from './stores.ts'
import type {
  DispatchExternalResult,
  DispatchInput,
  ExternalEventPage,
  ExternalEventQuery,
  ExternalItems,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
  NewExternalEvent,
} from './types.ts'
import {
  ACTIVE_TASK_STATUSES,
  EXTERNAL_LIMITS,
  TASK_ID_PATTERN,
} from './types.ts'

/** Dependencies for `TaskService`. */
export interface TaskServiceOptions {
  /** Item operations used to verify and advance the target Item. */
  readonly items: ExternalItems
  /** Executor store used to verify the target executor exists. */
  readonly executors: ExternalStore
  /** Task store that persists tasks, token hashes, and events atomically. */
  readonly tasks: ExternalTaskStore
  /** Clock used for timestamps and deadline validation. */
  readonly now?: () => number
}

function invalid(field: string, reason: string): ExternalError<'external/invalid'> {
  return new ExternalError('external/invalid', { field, reason })
}

function validateInstructions(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw invalid('instructions', 'instructions must be a string')
  if (value.length > EXTERNAL_LIMITS.instructionsMaxLength) {
    throw invalid('instructions', `instructions must be at most ${EXTERNAL_LIMITS.instructionsMaxLength} characters`)
  }
  return value
}

function validateDeadline(value: unknown, now: number): number {
  if (value === undefined) return now + EXTERNAL_LIMITS.defaultDeadlineMs
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw invalid('deadlineAt', 'deadlineAt must be a finite integer')
  }
  if (value <= now) throw invalid('deadlineAt', 'deadlineAt must be greater than the current time')
  return value
}

/** Creates dispatched Tasks for Items and serves task queries and the shared event stream. */
export class TaskService {
  private readonly items: ExternalItems
  private readonly executors: ExternalStore
  private readonly tasks: ExternalTaskStore
  private readonly now: () => number

  constructor(options: TaskServiceOptions) {
    this.items = options.items
    this.executors = options.executors
    this.tasks = options.tasks
    this.now = options.now ?? Date.now
  }

  /** Validate, create a `dispatched` Task with a one-time token, emit `external/dispatched`, and advance the Item. */
  dispatch(itemId: string, input: DispatchInput, actor: string): DispatchExternalResult {
    const item = this.items.get(itemId)
    if (item === undefined) throw new ItemError('item/not-found', { itemId })
    if (typeof input.executorId !== 'string' || input.executorId.length === 0) {
      throw invalid('executorId', 'executorId must be a non-empty string')
    }
    if (this.executors.getExecutor(input.executorId) === undefined) {
      throw new ExternalError('external/executor-not-found', { executorId: input.executorId })
    }
    const active = this.findActiveTask(itemId)
    if (active !== undefined) {
      throw new ExternalError('external/task-active', { itemId, taskId: active.id })
    }
    const instructions = validateInstructions(input.instructions)
    const at = this.now()
    const deadlineAt = validateDeadline(input.deadlineAt, at)
    const id = this.nextTaskId()
    const task: ExternalTask = {
      id,
      itemId,
      executorId: input.executorId,
      status: 'dispatched',
      ...(instructions !== undefined ? { instructions } : {}),
      deadlineAt,
      lastReceiptSeq: 0,
      evidence: [],
      createdAt: at,
      updatedAt: at,
    }
    const receiptToken = generateReceiptToken()
    const event: NewExternalEvent<'external/dispatched'> = {
      kind: 'external/dispatched',
      taskId: id,
      itemId,
      executorId: task.executorId,
      payload: {
        actor,
        at,
        executorId: task.executorId,
        deadlineAt,
        ...(instructions !== undefined ? { instructions } : {}),
      },
    }
    this.tasks.insertTask(task, [event])
    this.tasks.putTokenHash(hashReceiptToken(receiptToken), id)
    if (item.status === 'todo' || item.status === 'backlog') this.items.update(item.id, { status: 'in_progress', actor })
    return { task, receiptToken }
  }

  /** Read one Task; malformed ids and missing records return `null`. */
  getTask(taskId: string): ExternalTask | null {
    if (!TASK_ID_PATTERN.test(taskId)) return null
    return this.tasks.getTask(taskId) ?? null
  }

  /** List Tasks filtered by `itemId`, `executorId`, or `status`, newest first. */
  listTasks(query?: ExternalTaskQuery): ExternalTaskPage {
    return this.tasks.listTasks(query)
  }

  /** Read the shared external event stream in ascending `seq` order. */
  events(query?: ExternalEventQuery): ExternalEventPage {
    return this.tasks.readEvents(query)
  }

  private findActiveTask(itemId: string): ExternalTask | undefined {
    for (const status of ACTIVE_TASK_STATUSES) {
      const task = this.tasks.listTasks({ itemId, status, limit: 1 }).tasks[0]
      if (task !== undefined) return task
    }
    return undefined
  }

  private nextTaskId(): string {
    let max = 0
    let cursor: string | undefined
    for (;;) {
      const page = cursor === undefined
        ? this.tasks.listTasks({ limit: EXTERNAL_LIMITS.maxLimit })
        : this.tasks.listTasks({ limit: EXTERNAL_LIMITS.maxLimit, cursor })
      for (const task of page.tasks) {
        const match = /^TASK-(\d+)$/.exec(task.id)
        if (match === null) continue
        const value = Number(match[1])
        if (value > max) max = value
      }
      if (page.next === undefined) return `TASK-${max + 1}`
      cursor = page.next
    }
  }
}