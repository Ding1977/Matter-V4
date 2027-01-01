/**
 * Cordis host entry for the Bot Remote surface.
 *
 * The plugin depends on the Item kernel service (`inject = ['item']`), builds
 * in-memory Bot and Run stores with the Bot service, Run service, and runtime,
 * and registers the `matterBots` Remote service. When DSH's `agents` service
 * is present the runtime executes attempts through `DshBotWorker`; otherwise it
 * uses `UnavailableBotWorker` so attempts fail `worker/unavailable`. Plugin
 * disposal stops the runtime queue.
 *
 * @module @matter/bot-controller/host
 */
import type { Context } from '@deepseek-ai/cordis'
import {
  BotRuntime,
  BotService,
  MemoryBotStore,
  MemoryRunStore,
  RunService,
  type BotWorker,
} from '@matter/bot'
import type { ItemService } from '@matter/item'
import { resolveCaller } from './actor.ts'
import { defaultBotsRoot, ensureBotHome } from './home.ts'
import { BotRemoteService } from './remote.ts'
import {
  DEFAULT_RUN_TIMEOUT_MS,
  DshBotWorker,
  type DshAgentsLike,
  type DshDefaultModelLike,
  type DshSessionsLike,
} from './worker-dsh.ts'
import { UnavailableBotWorker } from './worker-unavailable.ts'

/** Loader label. */
export const name = 'matter-bot-controller'

/** Services required before this plugin may mount. */
export const inject = ['item'] as const

/** Plugin configuration. */
export interface Config {
  /** Root directory for Bot homes; defaults to `<os.homedir()>/.dsh/matter/bots`. */
  readonly botsRoot?: string
  /** Maximum concurrently running attempts, default 1. */
  readonly maxConcurrentRuns?: number
  /** Per-attempt timeout in milliseconds, default 120000. */
  readonly runTimeoutMs?: number
  /** Reserved retry backoff in milliseconds; M4 has no backoff and defaults to 0. */
  readonly retryDelayMs?: number
}

/**
 * Mount the Bot domain services, runtime, and `matterBots` Remote service.
 * @param ctx - owning context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const botsRoot = config.botsRoot ?? defaultBotsRoot()
  const runTimeoutMs = config.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS
  const maxConcurrentRuns = config.maxConcurrentRuns
  // `retryDelayMs` is accepted for forward compatibility; M4 retries have no backoff.
  void (config.retryDelayMs ?? 0)
  const items = ctx.get('item') as ItemService
  const runs = new MemoryRunStore()
  const bots = new MemoryBotStore(runs)
  const botService = new BotService({ store: bots })
  const agents = ctx.get('agents') as DshAgentsLike | undefined
  const worker: BotWorker = agents === undefined
    ? new UnavailableBotWorker()
    : new DshBotWorker({
        agents,
        sessions: ctx.get('sessions') as DshSessionsLike | undefined,
        defaultModel: ctx.get('agentDefaultModel') as DshDefaultModelLike | undefined,
        botsRoot,
        runTimeoutMs,
      })
  const runtime = new BotRuntime({
    items,
    bots,
    runs,
    worker,
    runTimeoutMs,
    ...(maxConcurrentRuns === undefined ? {} : { maxConcurrentRuns }),
  })
  const runService = new RunService({
    items,
    bots,
    runs,
    onQueued: (run) => {
      runtime.enqueue(run.id)
    },
  })
  void new BotRemoteService(ctx, {
    bots: botService,
    runs: runService,
    botStore: bots,
    items,
    ensureHome: (bot) => {
      ensureBotHome({ botsRoot, folder: bot.folder })
    },
    resolveCaller,
  })
  ctx.effect(() => () => {
    runtime.stop()
  }, 'matter-bot-controller: runtime queue')
}
