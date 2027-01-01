/**
 * DSH-backed Bot worker.
 *
 * Each attempt creates one top-level DSH agent session
 * (`matter-<runId>-<attempt>`) with the Bot home as cwd, sends the dispatch
 * prompt via `followup`, waits for idle under `runTimeoutMs`, reads the
 * session log, disposes the handle, and returns the extracted outcome. The
 * worker talks to DSH through structural interfaces read from `ctx.get()`
 * rather than importing host implementation packages.
 *
 * @module @matter/bot-controller/worker-dsh
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fail, type Bot, type BotWorker, type WorkerOutcome, type WorkerRequest } from '@matter/bot'
import { defaultBotsRoot } from './home.ts'
import { buildDispatchPrompt, runOutcomeOf, type SessionEventRecord } from './prompt.ts'

/** Default per-attempt timeout in milliseconds. */
export const DEFAULT_RUN_TIMEOUT_MS = 120_000

/** Cancellation cause sent to DSH when an attempt times out. */
export const TIMEOUT_CANCEL_CAUSE: DshCancelCause = {
  kind: 'hook',
  reason: 'matter-bot-controller: run timeout',
}

/** Text content block accepted by DSH user messages. */
export interface DshContentBlock {
  /** Block discriminator. */
  readonly type: 'text'
  /** Model-facing text. */
  readonly text: string
}

/** Identified user message accepted by `agent.followup`. */
export interface DshUserMessage {
  /** Stable message identity. */
  readonly id: string
  /** Message role fixed to `user`. */
  readonly role: 'user'
  /** Message content blocks. */
  readonly content: readonly DshContentBlock[]
  /** Producer source fixed to the direct user. */
  readonly source: { readonly kind: 'user' }
}

/** Live DSH session read face used to extract the final assistant text and deliverables. */
export interface DshSessionLike {
  /** Read the committed session event log. */
  readEvents(): Promise<readonly SessionEventRecord[]>
}

/** DSH cancellation cause accepted by `agent.cancel`. */
export type DshCancelCause = { readonly kind: 'hook'; readonly reason: string }

/** Live DSH agent face driven by the worker. */
export interface DshAgentLike {
  /** Live session whose log holds assistant and deliverable events. */
  readonly session: DshSessionLike
  /** Queue the dispatch prompt as the next turn and wake the driver. */
  followup(message: DshUserMessage): void
  /** Resolve once the agent reaches quiescence. */
  whenIdle(): Promise<void>
  /** Abort active work with the timeout cause. */
  cancel(cause: DshCancelCause): void
}

/** Caller-owned DSH agent handle returned by `ctx.agents.create`. */
export interface DshAgentHandleLike {
  /** Live agent. */
  readonly agent: DshAgentLike
  /** Tear down this agent without deleting persisted session records. */
  dispose(): Promise<void>
}

/** Model options passed to `ctx.agents.create`. */
export interface DshAgentOptions {
  /** Provider route. */
  readonly provider: string
  /** Provider-owned model id. */
  readonly model: string
  /** Optional adapter-owned reasoning effort. */
  readonly reasoningEffort?: string
}

/** Options passed to `ctx.agents.create`. */
export interface DshCreateAgentRequest {
  /** Session id reserved for this attempt. */
  readonly sessionId: string
  /** Session header metadata; `cwd` is the Bot home. */
  readonly meta: { readonly cwd: string }
  /** Model route; omitted when neither the Bot nor the host names one. */
  readonly agentOptions?: DshAgentOptions
}

/** Minimal `ctx.agents` face used by the worker. */
export interface DshAgentsLike {
  /** Create one top-level agent and return its owned handle. */
  create(options: DshCreateAgentRequest): Promise<DshAgentHandleLike>
}

/** Minimal `ctx.sessions` face used to find the live session. */
export interface DshSessionsLike {
  /** Look up one live session. */
  get(sessionId: string): DshSessionLike | undefined
}

/** Host default model selection read by the worker. */
export interface DshModelSelection {
  /** Default provider route. */
  readonly provider: string
  /** Default model id. */
  readonly model: string
  /** Optional default reasoning effort. */
  readonly reasoningEffort?: string
}

/** Minimal `ctx.agentDefaultModel` face used when a Bot has no model override. */
export interface DshDefaultModelLike {
  /** Read the current host default route. */
  currentSelection(): DshModelSelection
}

/** Configuration for `DshBotWorker`. */
export interface DshBotWorkerOptions {
  /** DSH agents registry. */
  readonly agents: DshAgentsLike
  /** DSH live session store; falls back to `agent.session` when absent. */
  readonly sessions?: DshSessionsLike
  /** Host default model source used when the Bot has no override. */
  readonly defaultModel?: DshDefaultModelLike
  /** Root holding Bot homes; defaults to `defaultBotsRoot()`. */
  readonly botsRoot?: string
  /** Per-attempt timeout in milliseconds; defaults to 120000. */
  readonly runTimeoutMs?: number
}

/** Executes Bot attempts against real DSH agents. */
export class DshBotWorker implements BotWorker {
  private readonly agents: DshAgentsLike
  private readonly sessions: DshSessionsLike | undefined
  private readonly defaultModel: DshDefaultModelLike | undefined
  private readonly botsRoot: string
  private readonly runTimeoutMs: number

  /** @param options - DSH services, Bot home root, and timeout. */
  constructor(options: DshBotWorkerOptions) {
    this.agents = options.agents
    this.sessions = options.sessions
    this.defaultModel = options.defaultModel
    this.botsRoot = options.botsRoot ?? defaultBotsRoot()
    this.runTimeoutMs = options.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS
  }

  /**
   * Run one attempt through a fresh DSH agent session.
   * @param request - Run, Item, Bot, attempt number, session id, and signal.
   * @returns the extracted outcome; failures never reject.
   */
  async run(request: WorkerRequest): Promise<WorkerOutcome> {
    let handle: DshAgentHandleLike
    try {
      handle = await this.agents.create(this.agentRequestOf(request))
    } catch (error) {
      return fail({ code: 'worker/failed', message: `agent create failed: ${String(error)}` })
    }
    let outcome: WorkerOutcome
    try {
      outcome = await this.attempt(handle.agent, request)
    } catch (error) {
      outcome = fail({ code: 'worker/failed', message: `agent run failed: ${String(error)}` })
    }
    await this.disposeOf(handle)
    return outcome
  }

  private agentRequestOf(request: WorkerRequest): DshCreateAgentRequest {
    const agentOptions = this.agentOptionsOf(request.bot)
    return {
      sessionId: request.sessionId,
      meta: { cwd: join(this.botsRoot, request.bot.folder) },
      ...(agentOptions === undefined ? {} : { agentOptions }),
    }
  }

  private agentOptionsOf(bot: Bot): DshAgentOptions | undefined {
    if (bot.provider !== undefined && bot.model !== undefined) {
      return { provider: bot.provider, model: bot.model }
    }
    const selection = this.defaultModel?.currentSelection()
    if (selection === undefined) return undefined
    return {
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
    }
  }

  private async attempt(agent: DshAgentLike, request: WorkerRequest): Promise<WorkerOutcome> {
    const prompt = buildDispatchPrompt({
      itemId: request.item.id,
      title: request.item.title,
      botId: request.bot.id,
      ...(request.run.instructions === undefined ? {} : { instructions: request.run.instructions }),
    })
    try {
      agent.followup(userMessageOf(prompt))
    } catch (error) {
      return fail({ code: 'worker/failed', message: `agent followup failed: ${String(error)}` })
    }
    const interruption = this.interruptionOf(agent, request.signal)
    try {
      const idle = agent.whenIdle().then(
        () => ({ kind: 'idle' as const }),
        (error: unknown) => ({ kind: 'error' as const, error }),
      )
      const winner = await Promise.race([idle, interruption.promise])
      if (winner.kind === 'error') {
        return fail({ code: 'worker/failed', message: `agent idle failed: ${String(winner.error)}` })
      }
      if (winner.kind === 'interrupted') {
        return fail({ code: 'worker/timeout', message: `run timed out after ${String(this.runTimeoutMs)}ms` })
      }
    } finally {
      interruption.stop()
    }
    let events: readonly SessionEventRecord[]
    try {
      events = await this.eventsOf(agent, request.sessionId)
    } catch (error) {
      return fail({ code: 'worker/failed', message: `session read failed: ${String(error)}` })
    }
    return runOutcomeOf({ sessionId: request.sessionId, events })
  }

  private interruptionOf(agent: DshAgentLike, signal: AbortSignal): {
    readonly promise: Promise<{ readonly kind: 'interrupted' }>
    readonly stop: () => void
  } {
    let timer: ReturnType<typeof setTimeout> | undefined
    let listener: (() => void) | undefined
    const promise = new Promise<{ readonly kind: 'interrupted' }>((resolve) => {
      const interrupt = (): void => {
        this.cancelAgent(agent)
        resolve({ kind: 'interrupted' })
      }
      if (signal.aborted) {
        interrupt()
        return
      }
      listener = interrupt
      signal.addEventListener('abort', listener, { once: true })
      timer = setTimeout(interrupt, this.runTimeoutMs)
    })
    return {
      promise,
      stop: () => {
        if (timer !== undefined) clearTimeout(timer)
        if (listener !== undefined) signal.removeEventListener('abort', listener)
      },
    }
  }

  private cancelAgent(agent: DshAgentLike): void {
    try {
      agent.cancel(TIMEOUT_CANCEL_CAUSE)
    } catch (error) {
      void error
    }
  }

  private eventsOf(agent: DshAgentLike, sessionId: string): Promise<readonly SessionEventRecord[]> {
    const session = this.sessions?.get(sessionId)
    return (session ?? agent.session).readEvents()
  }

  private async disposeOf(handle: DshAgentHandleLike): Promise<void> {
    try {
      await handle.dispose()
    } catch (error) {
      void error
    }
  }
}

function userMessageOf(text: string): DshUserMessage {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}
