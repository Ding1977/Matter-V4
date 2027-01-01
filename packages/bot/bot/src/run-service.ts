/** Run dispatch, lookup, listing, and shared event replay. */
import { ItemError, type ItemService } from '@matter/item'
import { BotError } from './errors.ts'
import type { BotStore, RunStore } from './stores.ts'
import type { DispatchInput, Run, RunEventPage, RunEventQuery, RunPage, RunQuery } from './types.ts'
import { BOT_LIMITS, RUN_ID_PATTERN } from './types.ts'

/** Dependencies for `RunService`. */
export interface RunServiceOptions {
  /** Item service used to read assignment and verify the target Item. */
  readonly items: ItemService
  /** Bot store used to verify the assignee exists. */
  readonly bots: BotStore
  /** Run store that persists Runs and events atomically. */
  readonly runs: RunStore
  /** Clock used for timestamps. */
  readonly now?: () => number
  /** Called after a Run is created in `queued`; the runtime enqueues its id. */
  readonly onQueued?: (run: Run) => void
}

/** Creates queued Runs for assigned Items and serves Run queries and events. */
export class RunService {
  private readonly items: ItemService
  private readonly bots: BotStore
  private readonly runs: RunStore
  private readonly now: () => number
  private readonly onQueued: ((run: Run) => void) | undefined

  constructor(options: RunServiceOptions) {
    this.items = options.items
    this.bots = options.bots
    this.runs = options.runs
    this.now = options.now ?? Date.now
    this.onQueued = options.onQueued
  }

  /** Create a `queued` Run for the Item's current assignee and emit `run/queued`. */
  dispatch(itemId: string, input: DispatchInput): Run {
    const item = this.items.get(itemId)
    if (item === undefined) throw new ItemError('item/not-found', { itemId })
    const assignee = item.fields.assignment?.assignee
    if (typeof assignee !== 'string' || assignee.length === 0) {
      throw new BotError('bot/not-assigned', { itemId })
    }
    const bot = this.bots.getBot(assignee)
    if (bot === undefined) throw new BotError('bot/not-found', { botId: assignee })
    const instructions = this.validateInstructions(input.instructions)
    const maxAttempts = this.validateMaxAttempts(input.maxAttempts)
    const active = this.findActiveRun(itemId)
    if (active !== undefined) throw new BotError('bot/run-active', { itemId, runId: active.id })

    const at = this.now()
    const id = this.nextRunId()
    const run: Run = {
      id,
      itemId,
      botId: assignee,
      status: 'queued',
      attempts: 0,
      maxAttempts,
      ...(instructions !== undefined ? { instructions } : {}),
      evidence: [],
      createdAt: at,
      updatedAt: at,
    }
    this.runs.insertRun(run, [{
      kind: 'run/queued',
      itemId,
      runId: id,
      botId: assignee,
      payload: { actor: input.actor, at, attempt: 1 },
    }])
    this.onQueued?.(run)
    return run
  }

  /** Read one Run; malformed ids throw `bot/run-not-found`, missing Runs return undefined. */
  getRun(runId: string): Run | undefined {
    if (!RUN_ID_PATTERN.test(runId)) throw new BotError('bot/run-not-found', { runId })
    return this.runs.getRun(runId)
  }

  /** List Runs filtered by `itemId`, `botId`, or `status`, newest first. */
  listRuns(query?: RunQuery): RunPage {
    return this.runs.listRuns(query)
  }

  /** Read the shared Bot event stream in ascending `seq` order. */
  events(query?: RunEventQuery): RunEventPage {
    return this.runs.readEvents(query)
  }

  private validateInstructions(value: unknown): string | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string') {
      throw new BotError('bot/invalid', { field: 'instructions', reason: 'instructions must be a string' })
    }
    if (value.length > BOT_LIMITS.instructionsMaxLength) {
      throw new BotError('bot/invalid', {
        field: 'instructions',
        reason: `instructions must be at most ${BOT_LIMITS.instructionsMaxLength} characters`,
      })
    }
    return value
  }

  private validateMaxAttempts(value: unknown): number {
    if (value === undefined) return BOT_LIMITS.defaultMaxAttempts
    if (typeof value !== 'number' || !Number.isInteger(value)
      || value < BOT_LIMITS.minMaxAttempts || value > BOT_LIMITS.maxMaxAttempts) {
      throw new BotError('bot/invalid', {
        field: 'maxAttempts',
        reason: `maxAttempts must be an integer between ${BOT_LIMITS.minMaxAttempts} and ${BOT_LIMITS.maxMaxAttempts}`,
      })
    }
    return value
  }

  private findActiveRun(itemId: string): Run | undefined {
    const queued = this.runs.listRuns({ itemId, status: 'queued', limit: 1 }).runs[0]
    if (queued !== undefined) return queued
    return this.runs.listRuns({ itemId, status: 'running', limit: 1 }).runs[0]
  }

  private nextRunId(): string {
    let max = 0
    let cursor: string | undefined
    for (;;) {
      const page = cursor === undefined
        ? this.runs.listRuns({ limit: BOT_LIMITS.maxLimit })
        : this.runs.listRuns({ limit: BOT_LIMITS.maxLimit, cursor })
      for (const run of page.runs) {
        const match = /^RUN-(\d+)$/.exec(run.id)
        if (match === null) continue
        const value = Number(match[1])
        if (value > max) max = value
      }
      if (page.next === undefined) return `RUN-${max + 1}`
      cursor = page.next
    }
  }
}
