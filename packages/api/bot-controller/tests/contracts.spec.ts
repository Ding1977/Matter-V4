import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import TYPERT_REMOTE from '../lib/typert.remote-client.js'
import { TYPERT } from '../lib/typert.host.js'

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const GENERATED_FILES = [
  'lib/typert.host.js',
  'lib/typert.host.d.ts',
  'lib/typert.remote-client.js',
  'lib/typert.remote-client.d.ts',
  'lib/typert.remote-client.d.ts.map',
] as const

const ENDPOINTS = [
  'matterBots/assign',
  'matterBots/createBot',
  'matterBots/dispatch',
  'matterBots/events',
  'matterBots/getBot',
  'matterBots/getRun',
  'matterBots/listBots',
  'matterBots/listRuns',
] as const

interface Manifest {
  readonly exports: Record<string, { readonly types?: string; readonly default?: string }>
  readonly files: readonly string[]
}

function manifestOf(): Manifest {
  return JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as Manifest
}

function rejectsParse(schema: { parse(value: unknown): unknown }, value: unknown): boolean {
  try {
    schema.parse(value)
    return false
  } catch {
    return true
  }
}

describe('generated Typert contracts', () => {
  it('emits the five generated files and lists them in package files', () => {
    for (const file of GENERATED_FILES) {
      expect(existsSync(join(PACKAGE_DIR, file)), file).toBe(true)
    }
    const manifest = manifestOf()
    for (const file of GENERATED_FILES) expect(manifest.files).toContain(file)
  })

  it('resolves every export target to an existing package file', () => {
    const manifest = manifestOf()
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './host', './remote', './typert', './types'])
    for (const [subpath, condition] of Object.entries(manifest.exports)) {
      for (const target of [condition.types, condition.default]) {
        expect(target, subpath).toBeDefined()
        expect(existsSync(join(PACKAGE_DIR, target ?? '')), `${subpath} -> ${String(target)}`).toBe(true)
      }
    }
  })

  it('publishes eight matterBots endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterBots/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
  })

  it('strips undeclared actor fields from CreateBotRequest and validates Bot results', () => {
    const create = TYPERT_REMOTE.methods['matterBots/createBot']
    expect(create).toBeDefined()
    if (create === undefined) return

    const parsed = create.input().create().parse({
      request: { name: '店员 Bot', folder: 'clerk', actor: 'user:fake' },
    })
    expect(parsed).toEqual({ request: { name: '店员 Bot', folder: 'clerk' } })
    expect(parsed.request).not.toHaveProperty('actor')
    expect(rejectsParse(create.input({ strict: true }).create(), {
      request: { name: 'x' },
      actor: 'user:fake',
    })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { actor: 'user:fake' } })).toBe(true)

    const bot = {
      id: 'BOT-1',
      name: '店员 Bot',
      description: '负责拆解与跟进',
      owner: 'user:owner',
      folder: 'clerk',
      preset: 'default',
      provider: 'deepseek',
      model: 'deepseek-chat',
      createdAt: 1000,
      updatedAt: 1000,
    }
    expect(create.result.create().parse(bot)).toEqual(bot)
    expect(rejectsParse(create.result.create(), { id: 'BOT-1' })).toBe(true)
  })

  it('validates assign and dispatch inputs without actor or botId injection', () => {
    const assign = TYPERT_REMOTE.methods['matterBots/assign']
    const dispatch = TYPERT_REMOTE.methods['matterBots/dispatch']
    expect(assign).toBeDefined()
    expect(dispatch).toBeDefined()
    if (assign === undefined || dispatch === undefined) return

    expect(assign.input().create().parse({
      itemId: 'ITM-1',
      request: { botId: 'BOT-1', actor: 'user:fake' },
    })).toEqual({ itemId: 'ITM-1', request: { botId: 'BOT-1' } })
    expect(rejectsParse(assign.input().create(), { itemId: 'ITM-1', request: {} })).toBe(true)
    expect(rejectsParse(assign.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { botId: 'BOT-1' },
      actor: 'user:fake',
    })).toBe(true)

    expect(dispatch.input().create().parse({
      itemId: 'ITM-1',
      request: { instructions: 'do it', maxAttempts: 2, actor: 'user:fake' },
    })).toEqual({ itemId: 'ITM-1', request: { instructions: 'do it', maxAttempts: 2 } })
    expect(dispatch.input().create().parse({ itemId: 'ITM-1' })).toEqual({ itemId: 'ITM-1' })
    expect(rejectsParse(dispatch.input().create(), {
      itemId: 'ITM-1',
      request: { maxAttempts: 'two' },
    })).toBe(true)
    expect(rejectsParse(dispatch.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { instructions: 'do it' },
      botId: 'BOT-1',
    })).toBe(true)
  })

  it('validates null and page results for getBot, getRun, listRuns, and events', () => {
    const getBot = TYPERT_REMOTE.methods['matterBots/getBot']
    const getRun = TYPERT_REMOTE.methods['matterBots/getRun']
    const listBots = TYPERT_REMOTE.methods['matterBots/listBots']
    const listRuns = TYPERT_REMOTE.methods['matterBots/listRuns']
    const events = TYPERT_REMOTE.methods['matterBots/events']
    expect(getBot).toBeDefined()
    expect(getRun).toBeDefined()
    expect(listBots).toBeDefined()
    expect(listRuns).toBeDefined()
    expect(events).toBeDefined()
    if (getBot === undefined || getRun === undefined || listBots === undefined
      || listRuns === undefined || events === undefined) return

    expect(getBot.result.create().parse(null)).toBeNull()
    expect(getRun.result.create().parse(null)).toBeNull()
    expect(listBots.result.create().parse([])).toEqual([])

    const run = {
      id: 'RUN-1',
      itemId: 'ITM-1',
      botId: 'BOT-1',
      status: 'succeeded',
      attempts: 1,
      maxAttempts: 2,
      instructions: 'do it',
      sessionId: 'matter-RUN-1-1',
      summary: 'done',
      error: { code: 'worker/timeout', message: 'slow' },
      evidence: [{ kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' }],
      escalationItemId: 'ITM-2',
      createdAt: 1000,
      updatedAt: 2000,
    }
    expect(getRun.result.create().parse(run)).toEqual(run)
    expect(rejectsParse(getRun.result.create(), { ...run, status: 'unknown' })).toBe(true)
    expect(rejectsParse(getRun.result.create(), {
      ...run,
      error: { code: 'worker/unknown', message: 'bad' },
    })).toBe(true)

    expect(listRuns.input().create().parse({ request: { limit: 10, status: 'queued' } }))
      .toEqual({ request: { limit: 10, status: 'queued' } })
    expect(rejectsParse(listRuns.input().create(), { request: { limit: 'ten' } })).toBe(true)
    expect(rejectsParse(listRuns.input().create(), { request: { status: 'stuck' } })).toBe(true)

    const page = { runs: [run], next: 'cursor-1' }
    expect(listRuns.result.create().parse(page)).toEqual(page)
    expect(rejectsParse(listRuns.result.create(), { runs: [{ ...run, id: undefined }] })).toBe(true)

    const storedEvent = {
      seq: 1,
      kind: 'run/succeeded',
      itemId: 'ITM-1',
      runId: 'RUN-1',
      botId: 'BOT-1',
      payload: {
        actor: 'bot:BOT-1',
        at: 1000,
        attempt: 1,
        sessionId: 'matter-RUN-1-1',
        summary: 'done',
        evidence: [{ kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' }],
      },
    }
    const eventPage = { events: [storedEvent], next: 1 }
    expect(events.input().create().parse({ request: { itemId: 'ITM-1', since: 2, limit: 10 } }))
      .toEqual({ request: { itemId: 'ITM-1', since: 2, limit: 10 } })
    expect(rejectsParse(events.input().create(), { request: { since: 'two' } })).toBe(true)
    expect(events.result.create().parse(eventPage)).toEqual(eventPage)
    expect(rejectsParse(events.result.create(), {
      events: [{ seq: 1, kind: 'run/unknown', itemId: 'ITM-1', payload: {} }],
    })).toBe(true)
  })
})
