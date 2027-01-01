import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { WorkerOutcome } from '@matter/bot'
import { defaultBotsRoot } from '../src/home.ts'
import type { SessionEventRecord } from '../src/prompt.ts'
import {
  DEFAULT_RUN_TIMEOUT_MS,
  DshBotWorker,
  TIMEOUT_CANCEL_CAUSE,
  type DshAgentHandleLike,
  type DshAgentLike,
  type DshAgentsLike,
  type DshCancelCause,
  type DshCreateAgentRequest,
  type DshDefaultModelLike,
  type DshSessionsLike,
  type DshUserMessage,
} from '../src/worker-dsh.ts'
import { makeBot, makeRequest, makeRun } from './helpers.ts'

interface FakeAgentOptions {
  readonly events?: readonly SessionEventRecord[]
  readonly idle?: () => Promise<void>
  readonly followup?: (message: DshUserMessage) => void
  readonly cancel?: (cause: DshCancelCause) => void
  readonly dispose?: () => Promise<void>
  readonly readEvents?: () => Promise<readonly SessionEventRecord[]>
}

interface FakeAgent {
  readonly handle: DshAgentHandleLike
  readonly followups: DshUserMessage[]
  readonly cancels: DshCancelCause[]
  readonly disposed: () => number
}

function successEvents(text = 'Done'): SessionEventRecord[] {
  return [
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ]
}

function fakeAgent(options: FakeAgentOptions = {}): FakeAgent {
  const followups: DshUserMessage[] = []
  const cancels: DshCancelCause[] = []
  let disposed = 0
  const agent: DshAgentLike = {
    session: {
      readEvents: () => options.readEvents?.() ?? Promise.resolve(options.events ?? []),
    },
    followup: (message) => {
      followups.push(message)
      options.followup?.(message)
    },
    whenIdle: () => options.idle?.() ?? Promise.resolve(),
    cancel: (cause) => {
      cancels.push(cause)
      options.cancel?.(cause)
    },
  }
  const handle: DshAgentHandleLike = {
    agent,
    dispose: async () => {
      disposed += 1
      await options.dispose?.()
    },
  }
  return { handle, followups, cancels, disposed: () => disposed }
}

function fakeAgents(handleFor: () => FakeAgent): {
  readonly agents: DshAgentsLike
  readonly calls: DshCreateAgentRequest[]
} {
  const calls: DshCreateAgentRequest[] = []
  const agents: DshAgentsLike = {
    create: async (options) => {
      calls.push(options)
      return handleFor().handle
    },
  }
  return { agents, calls }
}

function failedOf(outcome: WorkerOutcome): Extract<WorkerOutcome, { kind: 'failed' }> {
  if (outcome.kind !== 'failed') throw new Error('expected failed outcome')
  return outcome
}

describe('DshBotWorker success path', () => {
  it('creates a session in the bot home, runs the prompt, extracts results, and disposes', async () => {
    const fake = fakeAgent({ events: successEvents('Finished') })
    const { agents, calls } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/bots-root', runTimeoutMs: 5000 })
    const outcome = await worker.run(makeRequest({ bot: makeBot({ provider: 'p', model: 'm' }) }))

    expect(outcome).toEqual({
      kind: 'succeeded',
      summary: 'Finished',
      evidence: [{ kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' }],
    })
    expect(calls).toEqual([{
      sessionId: 'matter-RUN-1-1',
      meta: { cwd: '/bots-root/worker' },
      agentOptions: { provider: 'p', model: 'm' },
    }])
    const message = fake.followups[0]
    expect(message?.role).toBe('user')
    expect(message?.source).toEqual({ kind: 'user' })
    expect(message?.id).toMatch(/\S+/)
    const prompt = message?.content[0]?.text ?? ''
    expect(prompt).toContain('ITM-1')
    expect(prompt).toContain('Task')
    expect(prompt).toContain('BOT-1')
    expect(prompt).toContain('do it')
    expect(fake.cancels).toEqual([])
    expect(fake.disposed()).toBe(1)
  })

  it('falls back to host defaults and the agent session when optional services are absent', async () => {
    const fake = fakeAgent({ events: successEvents('Default') })
    const { agents, calls } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents })
    const request = makeRequest({ run: makeRun({ instructions: undefined }) })
    const outcome = await worker.run(request)

    expect(outcome).toMatchObject({ kind: 'succeeded', summary: 'Default' })
    expect(calls).toEqual([{
      sessionId: 'matter-RUN-1-1',
      meta: { cwd: join(defaultBotsRoot(), 'worker') },
    }])
    expect(calls[0]).not.toHaveProperty('agentOptions')
    const prompt = fake.followups[0]?.content[0]?.text ?? ''
    expect(prompt).not.toContain('补充指示')
    expect(DEFAULT_RUN_TIMEOUT_MS).toBe(120_000)
    expect(fake.disposed()).toBe(1)
  })

  it('uses the host default model when the Bot has no override', async () => {
    const fake = fakeAgent({ events: successEvents() })
    const { agents, calls } = fakeAgents(() => fake)
    const defaultModel: DshDefaultModelLike = {
      currentSelection: () => ({ provider: 'host-provider', model: 'host-model', reasoningEffort: 'high' }),
    }
    const worker = new DshBotWorker({ agents, defaultModel, botsRoot: '/root' })
    await worker.run(makeRequest())
    expect(calls[0]?.agentOptions).toEqual({
      provider: 'host-provider',
      model: 'host-model',
      reasoningEffort: 'high',
    })

    const second = fakeAgent({ events: successEvents() })
    const secondAgents = fakeAgents(() => second)
    const workerWithoutEffort = new DshBotWorker({
      agents: secondAgents.agents,
      defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      botsRoot: '/root',
    })
    await workerWithoutEffort.run(makeRequest())
    expect(secondAgents.calls[0]?.agentOptions).toEqual({ provider: 'p', model: 'm' })
  })

  it('treats a Bot with only provider as not overriding the host default', async () => {
    const fake = fakeAgent({ events: successEvents() })
    const { agents, calls } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    await worker.run(makeRequest({ bot: makeBot({ provider: 'only-provider' }) }))
    expect(calls[0]).not.toHaveProperty('agentOptions')
  })

  it('prefers the live session from ctx.sessions and falls back to the agent session', async () => {
    const fake = fakeAgent({ events: successEvents('from-agent') })
    const { agents } = fakeAgents(() => fake)
    const sessions: DshSessionsLike = {
      get: () => ({ readEvents: () => Promise.resolve(successEvents('from-sessions')) }),
    }
    const worker = new DshBotWorker({ agents, sessions, botsRoot: '/root' })
    expect(await worker.run(makeRequest())).toMatchObject({ kind: 'succeeded', summary: 'from-sessions' })

    const fake2 = fakeAgent({ events: successEvents('from-agent') })
    const { agents: agents2 } = fakeAgents(() => fake2)
    const missingSession: DshSessionsLike = { get: () => undefined }
    const worker2 = new DshBotWorker({ agents: agents2, sessions: missingSession, botsRoot: '/root' })
    expect(await worker2.run(makeRequest())).toMatchObject({ kind: 'succeeded', summary: 'from-agent' })
  })
})

describe('DshBotWorker failure and timeout paths', () => {
  it('maps agent creation failures to worker/failed without a handle', async () => {
    const agents: DshAgentsLike = {
      create: () => Promise.reject(new Error('no factory')),
    }
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(failedOf(outcome).error).toEqual({
      code: 'worker/failed',
      message: 'agent create failed: Error: no factory',
    })
  })

  it('maps followup failures to worker/failed and still disposes', async () => {
    const fake = fakeAgent({
      followup: () => { throw new Error('queue closed') },
    })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(failedOf(outcome).error.message).toContain('agent followup failed: Error: queue closed')
    expect(fake.disposed()).toBe(1)
    expect(fake.cancels).toEqual([])
  })

  it('maps whenIdle rejections to worker/failed', async () => {
    const fake = fakeAgent({ idle: () => Promise.reject(new Error('loop failed')) })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(failedOf(outcome).error.message).toBe('agent idle failed: Error: loop failed')
    expect(fake.disposed()).toBe(1)
  })

  it('maps synchronous whenIdle throws through the run guard', async () => {
    const fake = fakeAgent({
      idle: () => { throw new Error('sync boom') },
    })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(failedOf(outcome).error.message).toBe('agent run failed: Error: sync boom')
    expect(fake.disposed()).toBe(1)
  })

  it('maps session read failures to worker/failed', async () => {
    const fake = fakeAgent({ readEvents: () => Promise.reject(new Error('disk gone')) })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(failedOf(outcome).error.message).toContain('session read failed: Error: disk gone')
    expect(fake.disposed()).toBe(1)
  })

  it('returns worker/invalid-result when the session has no assistant message', async () => {
    const fake = fakeAgent({
      events: [{ type: 'turn/end', data: { reason: { kind: 'completed' } } }],
    })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(failedOf(outcome).error.code).toBe('worker/invalid-result')
    expect(fake.disposed()).toBe(1)
  })

  it('cancels the agent and fails worker/timeout when the attempt exceeds runTimeoutMs', async () => {
    vi.useFakeTimers()
    try {
      const fake = fakeAgent({ idle: () => new Promise<void>(() => {}) })
      const { agents } = fakeAgents(() => fake)
      const worker = new DshBotWorker({ agents, botsRoot: '/root', runTimeoutMs: 50 })
      const pending = worker.run(makeRequest())
      await vi.advanceTimersByTimeAsync(50)
      const outcome = await pending
      expect(failedOf(outcome).error).toEqual({
        code: 'worker/timeout',
        message: 'run timed out after 50ms',
      })
      expect(fake.cancels).toEqual([TIMEOUT_CANCEL_CAUSE])
      expect(fake.disposed()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails worker/timeout immediately when the signal is already aborted', async () => {
    const fake = fakeAgent({ idle: () => new Promise<void>(() => {}) })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest({ signal: AbortSignal.abort() }))
    expect(failedOf(outcome).error.code).toBe('worker/timeout')
    expect(fake.cancels).toEqual([TIMEOUT_CANCEL_CAUSE])
    expect(fake.disposed()).toBe(1)
  })

  it('cancels the agent when the attempt signal aborts mid-run', async () => {
    const controller = new AbortController()
    const fake = fakeAgent({ idle: () => new Promise<void>(() => {}) })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root', runTimeoutMs: 10_000 })
    const pending = worker.run(makeRequest({ signal: controller.signal }))
    await vi.waitFor(() => { expect(fake.followups).toHaveLength(1) })
    controller.abort()
    const outcome = await pending
    expect(failedOf(outcome).error.code).toBe('worker/timeout')
    expect(fake.cancels).toEqual([TIMEOUT_CANCEL_CAUSE])
    expect(fake.disposed()).toBe(1)
  })

  it('still fails worker/timeout when agent.cancel throws', async () => {
    const fake = fakeAgent({
      idle: () => new Promise<void>(() => {}),
      cancel: () => { throw new Error('cancel failed') },
    })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest({ signal: AbortSignal.abort() }))
    expect(failedOf(outcome).error.code).toBe('worker/timeout')
    expect(fake.disposed()).toBe(1)
  })

  it('keeps the outcome when dispose rejects', async () => {
    const fake = fakeAgent({
      events: successEvents('kept'),
      dispose: () => Promise.reject(new Error('dispose failed')),
    })
    const { agents } = fakeAgents(() => fake)
    const worker = new DshBotWorker({ agents, botsRoot: '/root' })
    const outcome = await worker.run(makeRequest())
    expect(outcome).toMatchObject({ kind: 'succeeded', summary: 'kept' })
    expect(fake.disposed()).toBe(1)
  })
})
