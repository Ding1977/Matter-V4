import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { isBotError } from '@matter/bot'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject, name } from '../src/host.ts'
import { BotRemoteService } from '../src/remote.ts'
import type { SessionEventRecord } from '../src/prompt.ts'
import type {
  DshAgentLike,
  DshAgentsLike,
  DshCreateAgentRequest,
  DshDefaultModelLike,
  DshSessionsLike,
  DshUserMessage,
} from '../src/worker-dsh.ts'
import { createDomain } from './helpers.ts'

const roots: string[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'matter-bot-host-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function createCtxWithItem(): { ctx: Context; domain: ReturnType<typeof createDomain> } {
  const ctx = new Context()
  const domain = createDomain()
  ctx.provide('item', domain.items)
  return { ctx, domain }
}

function completedEvents(text: string, files: readonly { path: string; description: string }[] = []): SessionEventRecord[] {
  return [
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } },
    ...(files.length === 0
      ? []
      : [{
          type: 'deliverables/presented',
          data: { files: files.map(file => ({ path: file.path, description: file.description })) },
        }]),
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ]
}

describe('matter-bot-controller host plugin', () => {
  it('mounts the matterBots Remote service with default configuration', async () => {
    const { ctx } = createCtxWithItem()
    expect(name).toBe('matter-bot-controller')
    expect(inject).toEqual(['item'])

    apply(ctx)

    const remote = ctx.reflect.get('matterBots') as BotRemoteService | undefined
    expect(remote).toBeInstanceOf(BotRemoteService)
    expect(await remote?.listBots()).toEqual([])
    await ctx.fiber.dispose()
  })

  it('rejects invalid runtime configuration on mount', () => {
    const { ctx } = createCtxWithItem()
    let caught: unknown
    try {
      apply(ctx, { maxConcurrentRuns: 0 })
    } catch (error) {
      caught = error
    }
    expect(isBotError(caught)).toBe(true)
    if (!isBotError(caught)) return
    expect(caught.code).toBe('bot/invalid')
    expect(caught.details).toMatchObject({ field: 'maxConcurrentRuns' })
  })

  it('creates the bot home and escalates unavailable-worker runs to a decision', async () => {
    const botsRoot = join(tempRoot(), 'bots')
    const { ctx, domain } = createCtxWithItem()
    apply(ctx, { botsRoot, maxConcurrentRuns: 2, runTimeoutMs: 1000, retryDelayMs: 25 })
    const remote = ctx.reflect.get('matterBots') as BotRemoteService

    const bot = await remote.createBot({ name: 'Worker' })
    expect(existsSync(join(botsRoot, 'worker', 'AGENTS.md'))).toBe(true)
    expect(existsSync(join(botsRoot, 'worker', 'skills'))).toBe(true)

    const item = domain.items.create({ title: 'Task', actor: 'user:owner' })
    await remote.assign(item.id, { botId: bot.id })
    const run = await remote.dispatch(item.id)
    await vi.waitFor(async () => {
      expect((await remote.getRun(run.id))?.status).toBe('escalated')
    }, { timeout: 3000 })

    const stored = await remote.getRun(run.id)
    expect(stored).toMatchObject({
      attempts: 2,
      sessionId: 'matter-RUN-1-2',
      error: { code: 'worker/unavailable' },
    })
    expect(stored?.escalationItemId).toBeDefined()
    const events = (await remote.events({ runId: run.id })).events
    expect(events.map(event => event.kind)).toEqual([
      'run/queued',
      'run/started',
      'run/failed',
      'run/queued',
      'run/started',
      'run/failed',
      'run/escalated',
    ])
    expect(events[1]).toMatchObject({ payload: { actor: 'bot:BOT-1', attempt: 1, sessionId: 'matter-RUN-1-1' } })
    expect(events[5]).toMatchObject({ payload: { error: { code: 'worker/unavailable' }, willRetry: false } })
    expect(domain.items.get(item.id)?.status).toBe('in_progress')
    const decision = domain.items.get(stored?.escalationItemId ?? '')
    expect(decision?.capabilities).toContain('decision')
    expect(decision?.fields.decision).toMatchObject({
      kind: 'decision',
      options: ['retry', 'cancel'],
      recommended: 'retry',
      sessionId: 'matter-RUN-1-2',
    })
    await ctx.fiber.dispose()
  })

  it('drives attempts through DshBotWorker when agents is present', async () => {
    const botsRoot = join(tempRoot(), 'bots')
    const { ctx, domain } = createCtxWithItem()
    const created: DshCreateAgentRequest[] = []
    const followups: DshUserMessage[] = []
    let disposed = 0
    const agent: DshAgentLike = {
      session: {
        readEvents: async () => completedEvents('Host summary', [{ path: 'out/report.md', description: '报告' }]),
      },
      followup: (message) => { followups.push(message) },
      whenIdle: async () => {},
      cancel: () => {},
    }
    const agents: DshAgentsLike = {
      create: async (options) => {
        created.push(options)
        return {
          agent,
          dispose: async () => { disposed += 1 },
        }
      },
    }
    const sessions: DshSessionsLike = { get: () => undefined }
    const defaultModel: DshDefaultModelLike = {
      currentSelection: () => ({ provider: 'host-provider', model: 'host-model' }),
    }
    ctx.provide('agents', agents)
    ctx.provide('sessions', sessions)
    ctx.provide('agentDefaultModel', defaultModel)
    apply(ctx, { botsRoot })
    const remote = ctx.reflect.get('matterBots') as BotRemoteService

    const bot = await remote.createBot({ name: 'Worker' })
    const item = domain.items.create({ title: 'Task', actor: 'user:owner' })
    await remote.assign(item.id, { botId: bot.id })
    const run = await remote.dispatch(item.id)
    await vi.waitFor(async () => {
      expect((await remote.getRun(run.id))?.status).toBe('succeeded')
    }, { timeout: 3000 })

    const finished = await remote.getRun(run.id)
    expect(finished).toMatchObject({
      attempts: 1,
      sessionId: 'matter-RUN-1-1',
      summary: 'Host summary',
      evidence: [
        { kind: 'deliverable', label: '报告', value: 'out/report.md' },
        { kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' },
      ],
    })
    expect(created).toEqual([{
      sessionId: 'matter-RUN-1-1',
      meta: { cwd: join(botsRoot, 'worker') },
      agentOptions: { provider: 'host-provider', model: 'host-model' },
    }])
    expect(followups).toHaveLength(1)
    expect(disposed).toBe(1)
    expect(domain.items.get(item.id)?.status).toBe('done')
    await ctx.fiber.dispose()
  })

  it('stops the runtime queue when the plugin is disposed', async () => {
    const botsRoot = join(tempRoot(), 'bots')
    const { ctx, domain } = createCtxWithItem()
    const created: DshCreateAgentRequest[] = []
    let resolveFirstIdle: (() => void) | undefined
    let idleCalls = 0
    const agent: DshAgentLike = {
      session: {
        readEvents: async () => completedEvents('finished'),
      },
      followup: () => {},
      whenIdle: () => {
        idleCalls += 1
        if (idleCalls === 1) {
          return new Promise<void>((resolve) => { resolveFirstIdle = resolve })
        }
        return Promise.resolve()
      },
      cancel: () => {},
    }
    const agents: DshAgentsLike = {
      create: async (options) => {
        created.push(options)
        return { agent, dispose: async () => {} }
      },
    }
    ctx.provide('agents', agents)
    apply(ctx, { botsRoot })
    const remote = ctx.reflect.get('matterBots') as BotRemoteService

    const bot = await remote.createBot({ name: 'Worker' })
    const itemA = domain.items.create({ title: 'A', actor: 'user:owner' })
    const itemB = domain.items.create({ title: 'B', actor: 'user:owner' })
    await remote.assign(itemA.id, { botId: bot.id })
    await remote.assign(itemB.id, { botId: bot.id })
    const runA = await remote.dispatch(itemA.id)
    const runB = await remote.dispatch(itemB.id)
    await vi.waitFor(() => {
      expect(created).toHaveLength(1)
      expect(idleCalls).toBe(1)
    }, { timeout: 3000 })
    expect(created[0]?.sessionId).toBe('matter-RUN-1-1')

    await ctx.fiber.dispose()
    resolveFirstIdle?.()
    await vi.waitFor(async () => {
      expect((await remote.getRun(runA.id))?.status).toBe('succeeded')
    }, { timeout: 3000 })
    expect((await remote.getRun(runB.id))?.status).toBe('queued')
    expect(created).toHaveLength(1)
  })
})
