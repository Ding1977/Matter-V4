/**
 * Remote surface for the Bot domain.
 *
 * Eight `@Remote` methods expose Bot creation, assignment, dispatch, and Run
 * queries over the `matterBots` namespace. Request DTOs never carry `actor`:
 * every write resolves the caller from `this.ctx.invocation` and maps Bot and
 * Item failures onto `RemoteError`; other failures pass through for the
 * Gateway. `dispatch` uses the Item's current `assignment.assignee` and never
 * accepts a `botId`.
 *
 * @module @matter/bot-controller/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  assignBot,
  type BotService,
  type BotStore,
  type RunEventPage as KernelRunEventPage,
  type RunService,
} from '@matter/bot'
import type { Item as KernelItem, ItemService } from '@matter/item'
import type {
  AssignRequest,
  Bot,
  CreateBotRequest,
  DispatchRequest,
  Item,
  Run,
  RunEventPage,
  RunEventQuery,
  RunPage,
  RunQuery,
  RunStoredEvent,
} from './dto.ts'
import { botRemoteErrorOf } from './errors.ts'

/** Resolves the actor for one Remote invocation. */
export type BotCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface BotRemoteDeps {
  /** Bot lifecycle service. */
  readonly bots: BotService
  /** Run dispatch and query service. */
  readonly runs: RunService
  /** Bot store used to verify assignees. */
  readonly botStore: BotStore
  /** Item kernel service used by assignment and runtime callbacks. */
  readonly items: ItemService
  /** Ensures the Bot home exists; throws `bot/home-failed` on filesystem failure. */
  readonly ensureHome: (bot: Bot) => void
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: BotCallerResolver
}

/** Remote namespace for Bots and Runs. */
export class BotRemoteService extends TypertRemoteService {
  private readonly bots: BotService
  private readonly runs: RunService
  private readonly botStore: BotStore
  private readonly items: ItemService
  private readonly ensureHome: (bot: Bot) => void
  private readonly resolveCaller: BotCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - domain services, home hook, and caller resolver.
   */
  constructor(ctx: Context, deps: BotRemoteDeps) {
    super(ctx, 'matterBots')
    this.bots = deps.bots
    this.runs = deps.runs
    this.botStore = deps.botStore
    this.items = deps.items
    this.ensureHome = deps.ensureHome
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * Create a Bot, its home directory, and the `bot/created` event.
   * @param request - Bot fields without the caller actor.
   * @returns the created Bot.
   */
  @Remote('createBot')
  async createBot(request: CreateBotRequest): Promise<Bot> {
    return translate(() => {
      const bot = this.bots.createBot({ ...request, actor: this.resolveCaller(this.ctx.invocation) })
      this.ensureHome(bot)
      return bot
    })
  }

  /**
   * Read one Bot.
   * @param botId - Bot id.
   * @returns the Bot, or `null` when it does not exist.
   */
  @Remote('getBot')
  async getBot(botId: string): Promise<Bot | null> {
    return translate(() => this.bots.getBot(botId) ?? null)
  }

  /**
   * List Bots ordered by `createdAt` then `id` ascending.
   * @returns all Bots.
   */
  @Remote('listBots')
  async listBots(): Promise<readonly Bot[]> {
    return translate(() => [...this.bots.listBots()])
  }

  /**
   * Assign an Item to a Bot through the `assignment` capability.
   * @param itemId - target Item id.
   * @param request - Bot id to assign.
   * @returns the updated Item with `assignment.assignee`.
   */
  @Remote('assign')
  async assign(itemId: string, request: AssignRequest): Promise<Item> {
    return translate(() => itemOf(assignBot(this.items, this.botStore, {
      itemId,
      botId: request.botId,
      actor: this.resolveCaller(this.ctx.invocation),
    })))
  }

  /**
   * Queue a Run for the Item's current assignee.
   * @param itemId - target Item id.
   * @param request - optional instructions and maxAttempts without the caller actor.
   * @returns the new `queued` Run.
   */
  @Remote('dispatch')
  async dispatch(itemId: string, request?: DispatchRequest): Promise<Run> {
    return translate(() => this.runs.dispatch(itemId, {
      ...(request ?? {}),
      actor: this.resolveCaller(this.ctx.invocation),
    }))
  }

  /**
   * Read one Run; malformed ids fail `bot/run-not-found`.
   * @param runId - Run id.
   * @returns the Run, or `null` when it does not exist.
   */
  @Remote('getRun')
  async getRun(runId: string): Promise<Run | null> {
    return translate(() => this.runs.getRun(runId) ?? null)
  }

  /**
   * List Runs filtered and paged by the query.
   * @param request - optional filter, limit, and cursor.
   * @returns one page of Runs, newest first.
   */
  @Remote('listRuns')
  async listRuns(request?: RunQuery): Promise<RunPage> {
    return translate(() => this.runs.listRuns(request))
  }

  /**
   * Read the shared Bot event stream in ascending `seq` order.
   * @param request - filter, `since`, and `limit`.
   * @returns one page of stored events.
   */
  @Remote('events')
  async events(request: RunEventQuery): Promise<RunEventPage> {
    return translate(() => eventPageOf(this.runs.events(request)))
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw botRemoteErrorOf(error)
  }
}

function itemOf(item: KernelItem): Item {
  return item as unknown as Item
}

function eventPageOf(page: KernelRunEventPage): RunEventPage {
  return {
    events: page.events as unknown as readonly RunStoredEvent[],
    ...(page.next === undefined ? {} : { next: page.next }),
  }
}
