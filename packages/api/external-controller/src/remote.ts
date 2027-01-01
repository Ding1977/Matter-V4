/**
 * Remote surface for the external executor domain.
 *
 * Seven `@Remote` methods expose executor creation, dispatch, and task and
 * event queries over the `matterExternal` namespace. Request DTOs never carry
 * `actor` or `owner`: writes derive the caller from `ctx.invocation` and map
 * external and Item failures onto `RemoteError`; other failures pass through
 * for the Gateway. `dispatch` returns `{ task, receiptToken }`, the only
 * plaintext token exit.
 *
 * @module @matter/external-controller/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ExecutorService, TaskService } from '@matter/external'
import type {
  CreateExecutorRequest,
  DispatchExternalResult,
  DispatchRequest,
  ExternalEventPage,
  ExternalEventQuery,
  ExternalExecutor,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
} from './dto.ts'
import { externalRemoteErrorOf } from './errors.ts'

/** Resolves the actor for one Remote invocation. */
export type ExternalCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface ExternalRemoteDeps {
  /** External executor creation and lookup service. */
  readonly executors: ExecutorService
  /** External task dispatch and query service. */
  readonly tasks: TaskService
  /** Default deadline offset from dispatch time when the request omits `deadlineAt`. */
  readonly defaultDeadlineMs?: number
  /** Clock used to resolve the default deadline. */
  readonly now?: () => number
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: ExternalCallerResolver
}

/** Remote namespace for external executors, tasks, and events. */
export class ExternalRemoteService extends TypertRemoteService {
  private readonly executors: ExecutorService
  private readonly tasks: TaskService
  private readonly defaultDeadlineMs?: number
  private readonly now: () => number
  private readonly resolveCaller: ExternalCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - domain services, deadline defaults, clock, and caller resolver.
   */
  constructor(ctx: Context, deps: ExternalRemoteDeps) {
    super(ctx, 'matterExternal')
    this.executors = deps.executors
    this.tasks = deps.tasks
    this.defaultDeadlineMs = deps.defaultDeadlineMs
    this.now = deps.now ?? Date.now
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * Create an external executor; `owner` is fixed to `user:owner` server-side.
   * @param request - executor fields without the owner actor.
   * @returns the created executor.
   */
  @Remote('createExecutor')
  async createExecutor(request: CreateExecutorRequest): Promise<ExternalExecutor> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.executors.createExecutor(request)
    })
  }

  /**
   * Read one external executor.
   * @param executorId - executor id.
   * @returns the executor, or `null` when it does not exist.
   */
  @Remote('getExecutor')
  async getExecutor(executorId: string): Promise<ExternalExecutor | null> {
    return translate(() => this.executors.getExecutor(executorId))
  }

  /**
   * List executors ordered by `createdAt` then `id` ascending.
   * @returns all executors.
   */
  @Remote('listExecutors')
  async listExecutors(): Promise<readonly ExternalExecutor[]> {
    return translate(() => [...this.executors.listExecutors()])
  }

  /**
   * Dispatch an Item to an external executor and return the one-time receipt token.
   * @param itemId - target Item id.
   * @param request - executor id, optional instructions and deadline, without the caller actor.
   * @returns the created `dispatched` task and its plaintext receipt token.
   */
  @Remote('dispatch')
  async dispatch(itemId: string, request: DispatchRequest): Promise<DispatchExternalResult> {
    return translate(() => this.tasks.dispatch(
      itemId,
      this.withDeadline(request),
      this.resolveCaller(this.ctx.invocation),
    ))
  }

  /**
   * Read one external task; the result never carries the receipt token.
   * @param taskId - task id.
   * @returns the task, or `null` when it does not exist.
   */
  @Remote('getTask')
  async getTask(taskId: string): Promise<ExternalTask | null> {
    return translate(() => this.tasks.getTask(taskId))
  }

  /**
   * List external tasks filtered and paged by the query.
   * @param request - optional filter, limit, and cursor.
   * @returns one page of tasks, newest first.
   */
  @Remote('listTasks')
  async listTasks(request?: ExternalTaskQuery): Promise<ExternalTaskPage> {
    return translate(() => this.tasks.listTasks(request))
  }

  /**
   * Read the shared external event stream in ascending `seq` order.
   * @param request - filter, `since`, and `limit`.
   * @returns one page of stored events.
   */
  @Remote('events')
  async events(request: ExternalEventQuery): Promise<ExternalEventPage> {
    return translate(() => this.tasks.events(request))
  }

  private withDeadline(request: DispatchRequest): DispatchRequest {
    if (request.deadlineAt !== undefined || this.defaultDeadlineMs === undefined) return request
    return { ...request, deadlineAt: this.now() + this.defaultDeadlineMs }
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw externalRemoteErrorOf(error)
  }
}
