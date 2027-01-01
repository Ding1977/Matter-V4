/**
 * Pure external executor and task projections for the Item detail execution
 * and timeline panels. Zero React or DOM dependency.
 *
 * @module @matter/ui-matter/client/domain/external-views
 */
import type {
  EvidenceRef,
  ExecutorType,
  ExternalExecutor,
  ExternalTask,
  ExternalTaskStatus,
} from '../contract/index.ts'

const ACTIVE_TASK_STATUSES: readonly ExternalTaskStatus[] = ['dispatched', 'accepted', 'in_progress']

/** Projected external task with its resolved executor display metadata. */
export interface ExternalTaskViewModel {
  /** Task id assigned by the external domain. */
  readonly taskId: string
  /** Item the task was dispatched for. */
  readonly itemId: string
  /** Executor id recorded on the task. */
  readonly executorId: string
  /** Executor display name, falling back to the raw id. */
  readonly executorName: string
  /** Executor kind when the executor list contains the recorded id. */
  readonly executorType?: ExecutorType
  /** Task lifecycle status. */
  readonly status: ExternalTaskStatus
  /** Whether the task is still active (dispatched, accepted, or in_progress). */
  readonly active: boolean
  /** Deadline, epoch milliseconds. */
  readonly deadlineAt: number
  /** Highest applied receipt sequence number. */
  readonly lastReceiptSeq: number
  /** Latest receipt summary, when present. */
  readonly summary?: string
  /** Evidence references reported on completion. */
  readonly evidence: readonly EvidenceRef[]
  /** Escalation decision Item id, when the task escalated. */
  readonly escalationItemId?: string
}

/** Projected external execution state for one Item. */
export interface ExternalExecutionViewModel {
  /** Newest active task for the Item, when one exists. */
  readonly activeTask?: ExternalTaskViewModel
  /** Newest task for the Item regardless of status, when any exists. */
  readonly latestTask?: ExternalTaskViewModel
  /** True when the Item has an active external task. */
  readonly hasActiveTask: boolean
}

function isActiveStatus(status: ExternalTaskStatus): boolean {
  return ACTIVE_TASK_STATUSES.includes(status)
}

function compareTasksNewestFirst(left: ExternalTask, right: ExternalTask): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  return right.id.localeCompare(left.id, undefined, { numeric: true })
}

/**
 * Project one external task and resolve its executor display name and kind.
 * @param task - task record from the external domain.
 * @param executors - executor records used to resolve the executor name.
 * @returns the projected task view model.
 */
export function toExternalTaskViewModel(
  task: ExternalTask,
  executors: readonly ExternalExecutor[],
): ExternalTaskViewModel {
  const executor = executors.find(entry => entry.id === task.executorId)
  return {
    taskId: task.id,
    itemId: task.itemId,
    executorId: task.executorId,
    executorName: executor?.name ?? task.executorId,
    executorType: executor?.type,
    status: task.status,
    active: isActiveStatus(task.status),
    deadlineAt: task.deadlineAt,
    lastReceiptSeq: task.lastReceiptSeq,
    summary: task.summary,
    evidence: task.evidence,
    escalationItemId: task.escalationItemId,
  }
}

/**
 * Project one Item's external execution state: newest active task and newest
 * task overall, with tasks filtered to the Item and sorted newest first.
 * @param itemId - Item whose tasks are projected.
 * @param tasks - task records, possibly spanning multiple Items.
 * @param executors - executor records used to resolve executor names.
 * @returns active and latest task view models for the Item.
 */
export function toExternalExecutionViewModel(
  itemId: string,
  tasks: readonly ExternalTask[],
  executors: readonly ExternalExecutor[],
): ExternalExecutionViewModel {
  const own = tasks.filter(task => task.itemId === itemId).sort(compareTasksNewestFirst)
  const activeTask = own.find(task => isActiveStatus(task.status))
  const latestTask = own[0]
  const activeViewModel = activeTask === undefined
    ? undefined
    : toExternalTaskViewModel(activeTask, executors)
  const latestViewModel = latestTask === undefined
    ? undefined
    : toExternalTaskViewModel(latestTask, executors)
  return {
    activeTask: activeViewModel,
    latestTask: latestViewModel,
    hasActiveTask: activeViewModel !== undefined,
  }
}
