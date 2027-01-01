/** In-process FIFO Run runtime: attempts, retries, timeouts, and escalation. */
import type { CreateInput, Item, ItemView, UpdatePatch } from '@matter/item'
import { BotError, WORKER_ERROR_CODES, type WorkerErrorCode } from './errors.ts'
import { buildEscalationDecision, truncateUtf8Bytes, willRetry } from './escalation.ts'
import type { BotStore, RunStore } from './stores.ts'
import type { Bot, EvidenceRef, NewBotEvent, Run, RunError } from './types.ts'
import { BOT_LIMITS, EVIDENCE_KINDS } from './types.ts'

/** Item operations the runtime needs; `ItemService` satisfies this shape. */
export interface RuntimeItems {
  /** Read one Item. */
  get(id: string): ItemView | undefined
  /** Update lifecycle status. */
  update(id: string, patch: UpdatePatch): Item
  /** Create the escalation decision Item. */
  create(input: CreateInput): Item
}

/** Worker input for one Run attempt. */
export interface WorkerRequest {
  /** Run being attempted. */
  readonly run: Run
  /** Target Item. */
  readonly item: Item
  /** Executing Bot record. */
  readonly bot: Bot
  /** One-based attempt number. */
  readonly attempt: number
  /** Session id reserved for this attempt. */
  readonly sessionId: string
  /** Aborted when the attempt exceeds `runTimeoutMs`. */
  readonly signal: AbortSignal
}

/** Result reported by a worker for one attempt. */
export type WorkerOutcome =
  | { readonly kind: 'succeeded'; readonly summary: string; readonly evidence?: readonly EvidenceRef[] }
  | { readonly kind: 'failed'; readonly error: RunError }

/** Build a successful worker outcome. */
export function succeed(input: {
  readonly summary: string
  readonly evidence?: readonly EvidenceRef[]
}): WorkerOutcome {
  return {
    kind: 'succeeded',
    summary: input.summary,
    ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
  }
}

/** Build a failed worker outcome. */
export function fail(input: { readonly code: WorkerErrorCode; readonly message: string }): WorkerOutcome {
  return { kind: 'failed', error: { code: input.code, message: input.message } }
}

/** Port implemented by an execution backend (fake worker in tests, DSH worker in the controller). */
export interface BotWorker {
  /** Run one attempt and resolve with its outcome. */
  run(request: WorkerRequest): Promise<WorkerOutcome>
}

/** Configuration for `BotRuntime`. */
export interface BotRuntimeOptions {
  /** Item operations. */
  readonly items: RuntimeItems
  /** Bot lookup for worker requests. */
  readonly bots: BotStore
  /** Run store that owns Runs and the shared event stream. */
  readonly runs: RunStore
  /** Execution backend. */
  readonly worker: BotWorker
  /** Clock used for timestamps. */
  readonly now?: () => number
  /** Maximum concurrently running attempts, default 1. */
  readonly maxConcurrentRuns?: number
  /** Per-attempt timeout in milliseconds, default 120000. */
  readonly runTimeoutMs?: number
}

const DEFAULT_MAX_CONCURRENT_RUNS = 1
const DEFAULT_RUN_TIMEOUT_MS = 120000

function reasonOf(error: unknown): string {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  return String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidEvidence(value: unknown): value is EvidenceRef[] {
  if (!Array.isArray(value)) return false
  if (value.length > BOT_LIMITS.maxEvidence) return false
  for (const entry of value) {
    if (!isRecord(entry)) return false
    if (typeof entry.kind !== 'string') return false
    if (!(EVIDENCE_KINDS as readonly string[]).includes(entry.kind)) return false
    if (typeof entry.label !== 'string') return false
    if (typeof entry.value !== 'string') return false
    if (entry.label.length > BOT_LIMITS.evidenceFieldMaxLength) return false
    if (entry.value.length > BOT_LIMITS.evidenceFieldMaxLength) return false
  }
  return true
}

function isValidRunError(value: unknown): value is RunError {
  if (!isRecord(value)) return false
  if (typeof value.code !== 'string') return false
  if (!(WORKER_ERROR_CODES as readonly string[]).includes(value.code)) return false
  return typeof value.message === 'string'
}

function normalizeOutcome(raw: WorkerOutcome): WorkerOutcome {
  if (raw.kind === 'succeeded') {
    if (typeof raw.summary !== 'string') {
      return fail({ code: 'worker/invalid-result', message: 'result summary must be a string' })
    }
    if (raw.evidence !== undefined && !isValidEvidence(raw.evidence)) {
      return fail({ code: 'worker/invalid-result', message: 'result evidence is invalid' })
    }
    const summary = truncateUtf8Bytes(raw.summary, BOT_LIMITS.summaryMaxBytes)
    return succeed({
      summary,
      ...(raw.evidence !== undefined ? { evidence: raw.evidence } : {}),
    })
  }
  if (raw.kind === 'failed') {
    if (!isValidRunError(raw.error)) {
      return fail({ code: 'worker/invalid-result', message: 'result error is invalid' })
    }
    return fail({ code: raw.error.code, message: raw.error.message })
  }
  return fail({ code: 'worker/invalid-result', message: 'result has unknown kind' })
}

/** In-process FIFO Run runtime with retry and escalation. */
export class BotRuntime {
  private readonly items: RuntimeItems
  private readonly bots: BotStore
  private readonly runs: RunStore
  private readonly worker: BotWorker
  private readonly now: () => number
  private readonly maxConcurrentRuns: number
  private readonly runTimeoutMs: number
  private readonly queue: string[] = []
  private readonly idleWaiters: (() => void)[] = []
  private active = 0
  private stopped = false

  constructor(options: BotRuntimeOptions) {
    const maxConcurrentRuns = options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT_RUNS
    if (!Number.isInteger(maxConcurrentRuns) || maxConcurrentRuns < 1) {
      throw new BotError('bot/invalid', {
        field: 'maxConcurrentRuns',
        reason: 'maxConcurrentRuns must be a positive integer',
      })
    }
    const runTimeoutMs = options.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS
    if (!Number.isFinite(runTimeoutMs) || runTimeoutMs <= 0) {
      throw new BotError('bot/invalid', {
        field: 'runTimeoutMs',
        reason: 'runTimeoutMs must be a positive number',
      })
    }
    this.items = options.items
    this.bots = options.bots
    this.runs = options.runs
    this.worker = options.worker
    this.now = options.now ?? Date.now
    this.maxConcurrentRuns = maxConcurrentRuns
    this.runTimeoutMs = runTimeoutMs
  }

  /** Add a queued Run id to the FIFO queue and start it when capacity is free. */
  enqueue(runId: string): void {
    if (this.stopped) return
    this.queue.push(runId)
    this.pump()
  }

  /** Stop accepting Runs, clear queued ids, and let active attempts finish. */
  stop(): void {
    this.stopped = true
    this.queue.length = 0
    this.settleIdle()
  }

  /** Resolve once the queue is empty and no attempt is active. */
  whenIdle(): Promise<void> {
    if (this.active === 0 && this.queue.length === 0) return Promise.resolve()
    return new Promise(resolve => {
      this.idleWaiters.push(resolve)
    })
  }

  private pump(): void {
    while (this.active < this.maxConcurrentRuns && this.queue.length > 0) {
      const runId = this.queue.shift()!
      this.active += 1
      void this.processRun(runId).finally(() => {
        this.active -= 1
        this.pump()
      })
    }
    this.settleIdle()
  }

  private settleIdle(): void {
    if (this.active === 0 && this.queue.length === 0) {
      const waiters = this.idleWaiters.splice(0, this.idleWaiters.length)
      for (const resolve of waiters) resolve()
    }
  }

  private async processRun(runId: string): Promise<void> {
    const run = this.runs.getRun(runId)
    if (run === undefined || run.status !== 'queued') return
    await this.runAttempt(run)
  }

  private async runAttempt(queued: Run): Promise<void> {
    const attempt = queued.attempts + 1
    const sessionId = `matter-${queued.id}-${attempt}`
    const actor = `bot:${queued.botId}`
    const startedAt = this.now()
    const started: Run = {
      ...queued,
      status: 'running',
      attempts: attempt,
      sessionId,
      updatedAt: startedAt,
    }
    this.runs.putRun(started, [{
      kind: 'run/started',
      itemId: started.itemId,
      runId: started.id,
      botId: started.botId,
      payload: { actor, at: startedAt, attempt, sessionId },
    }])
    let item = this.items.get(started.itemId)
    if (item === undefined) {
      this.recordFailure(started, attempt, sessionId, actor, {
        code: 'worker/unavailable',
        message: `Item ${started.itemId} not found`,
      })
      return
    }
    if (attempt === 1 && (item.status === 'todo' || item.status === 'backlog')) {
      item = this.items.update(item.id, { status: 'in_progress', actor })
    }
    const bot = this.bots.getBot(started.botId)
    if (bot === undefined) {
      this.recordFailure(started, attempt, sessionId, actor, {
        code: 'worker/unavailable',
        message: `Bot ${started.botId} not found`,
      })
      return
    }
    const outcome = normalizeOutcome(await this.executeWorker({
      run: started,
      item,
      bot,
      attempt,
      sessionId,
    }))
    if (outcome.kind === 'succeeded') {
      this.recordSuccess(started, attempt, sessionId, actor, outcome)
      return
    }
    this.recordFailure(started, attempt, sessionId, actor, outcome.error)
  }

  private async executeWorker(request: Omit<WorkerRequest, 'signal'>): Promise<WorkerOutcome> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<WorkerOutcome>(resolve => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(fail({
          code: 'worker/timeout',
          message: `run timed out after ${this.runTimeoutMs}ms`,
        }))
      }, this.runTimeoutMs)
    })
    const workPromise = Promise.resolve()
      .then(() => this.worker.run({ ...request, signal: controller.signal }))
      .catch(error => fail({ code: 'worker/failed', message: reasonOf(error) }))
    try {
      return await Promise.race([workPromise, timeoutPromise])
    } finally {
      clearTimeout(timer)
    }
  }

  private recordSuccess(
    run: Run,
    attempt: number,
    sessionId: string,
    actor: string,
    outcome: Extract<WorkerOutcome, { kind: 'succeeded' }>,
  ): void {
    const at = this.now()
    const evidence = outcome.evidence === undefined ? [] : [...outcome.evidence]
    const succeeded: Run = {
      ...run,
      status: 'succeeded',
      summary: outcome.summary,
      evidence,
      updatedAt: at,
    }
    const event: NewBotEvent<'run/succeeded'> = {
      kind: 'run/succeeded',
      itemId: run.itemId,
      runId: run.id,
      botId: run.botId,
      payload: {
        actor,
        at,
        attempt,
        sessionId,
        summary: outcome.summary,
        evidence,
      },
    }
    this.runs.putRun(succeeded, [event])
    const current = this.items.get(run.itemId)
    if (current !== undefined && current.status === 'in_progress') {
      this.items.update(current.id, { status: 'done', actor })
    }
  }

  private recordFailure(
    run: Run,
    attempt: number,
    sessionId: string,
    actor: string,
    error: RunError,
  ): void {
    if (willRetry(run.attempts, run.maxAttempts)) {
      const at = this.now()
      const requeued: Run = { ...run, status: 'queued', error, updatedAt: at }
      const failedEvent: NewBotEvent<'run/failed'> = {
        kind: 'run/failed',
        itemId: run.itemId,
        runId: run.id,
        botId: run.botId,
        payload: { actor, at, attempt, sessionId, error, willRetry: true },
      }
      const queuedEvent: NewBotEvent<'run/queued'> = {
        kind: 'run/queued',
        itemId: run.itemId,
        runId: run.id,
        botId: run.botId,
        payload: { actor, at, attempt: attempt + 1 },
      }
      this.runs.putRun(requeued, [failedEvent, queuedEvent])
      this.enqueue(run.id)
      return
    }
    const currentItem = this.items.get(run.itemId)
    let decisionItemId: string | undefined
    let escalationError: string | undefined
    if (currentItem === undefined) {
      escalationError = `Item ${run.itemId} not found`
    } else {
      try {
        const plan = buildEscalationDecision({ item: currentItem, run, error, sessionId })
        const decision = this.items.create({
          title: plan.title,
          capabilities: plan.capabilities,
          fields: { decision: { ...plan.fields } },
          actor: plan.actor,
        })
        decisionItemId = decision.id
      } catch (caught) {
        escalationError = reasonOf(caught)
      }
    }
    const failedAt = this.now()
    const failedRun: Run = { ...run, status: 'failed', error, updatedAt: failedAt }
    const failedEvent: NewBotEvent<'run/failed'> = {
      kind: 'run/failed',
      itemId: run.itemId,
      runId: run.id,
      botId: run.botId,
      payload: {
        actor,
        at: failedAt,
        attempt,
        sessionId,
        error,
        willRetry: false,
        ...(escalationError !== undefined ? { escalationError } : {}),
      },
    }
    this.runs.putRun(failedRun, [failedEvent])
    if (decisionItemId === undefined) return
    const escalatedAt = this.now()
    const escalated: Run = {
      ...failedRun,
      status: 'escalated',
      escalationItemId: decisionItemId,
      updatedAt: escalatedAt,
    }
    this.runs.putRun(escalated, [{
      kind: 'run/escalated',
      itemId: run.itemId,
      runId: run.id,
      botId: run.botId,
      payload: { actor, at: escalatedAt, decisionItemId },
    }])
  }
}
