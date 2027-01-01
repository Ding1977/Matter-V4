/** Storage ports for external executors, tasks, token hashes, and the shared external event stream. */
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

/** Append-only writer for the shared external event stream. */
export interface ExternalEventWriter {
  /** Append one event and return it with its assigned sequence number. */
  appendEvent(event: NewExternalEvent): ExternalStoredEvent
}

/** Storage port for external executor records. */
export interface ExternalStore {
  /** Insert an executor record; reject duplicate ids. */
  insertExecutor(executor: ExternalExecutor): void
  /** Read one executor by id. */
  getExecutor(id: string): ExternalExecutor | undefined
  /** List all executors. */
  listExecutors(): readonly ExternalExecutor[]
}

/** Storage port for tasks, the shared external event stream, and receipt token hashes. */
export interface ExternalTaskStore extends ExternalEventWriter {
  /** Insert a task and append its events atomically; reject duplicate task ids. */
  insertTask(task: ExternalTask, events: readonly NewExternalEvent[]): void
  /** Replace an existing task and append its events atomically. */
  putTask(task: ExternalTask, events: readonly NewExternalEvent[]): void
  /** Read one task by id. */
  getTask(id: string): ExternalTask | undefined
  /** Filter, sort newest first, and page tasks. */
  listTasks(query?: ExternalTaskQuery): ExternalTaskPage
  /** Read events in ascending `seq` order, filtered and paged. */
  readEvents(query?: ExternalEventQuery): ExternalEventPage
  /** Register a token hash to task id binding; reject duplicate hashes. */
  putTokenHash(hash: string, taskId: string): void
  /** Resolve a token hash to its task id. */
  getTaskIdByTokenHash(hash: string): string | undefined
}
