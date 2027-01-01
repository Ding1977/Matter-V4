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
  'matterExternal/createExecutor',
  'matterExternal/dispatch',
  'matterExternal/events',
  'matterExternal/getExecutor',
  'matterExternal/getTask',
  'matterExternal/listExecutors',
  'matterExternal/listTasks',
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

const TASK = {
  id: 'TASK-1',
  itemId: 'ITM-1',
  executorId: 'EXT-1',
  status: 'dispatched',
  instructions: 'do it',
  deadlineAt: 1000000,
  lastReceiptSeq: 0,
  evidence: [],
  createdAt: 1000,
  updatedAt: 1000,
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

  it('publishes seven matterExternal endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterExternal/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
  })

  it('strips undeclared actor and owner fields from createExecutor and validates results', () => {
    const create = TYPERT_REMOTE.methods['matterExternal/createExecutor']
    expect(create).toBeDefined()
    if (create === undefined) return

    const parsed = create.input().create().parse({
      request: { name: 'Worker', type: 'robot', actor: 'user:fake', owner: 'user:fake' },
    })
    expect(parsed).toEqual({ request: { name: 'Worker', type: 'robot' } })
    expect(parsed.request).not.toHaveProperty('actor')
    expect(parsed.request).not.toHaveProperty('owner')
    expect(rejectsParse(create.input({ strict: true }).create(), {
      request: { name: 'Worker', type: 'robot' },
      actor: 'user:fake',
    })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { type: 'robot' } })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { name: 'X', type: 'alien' } })).toBe(true)

    const executor = {
      id: 'EXT-1',
      name: 'Worker',
      type: 'robot',
      description: 'Handles external tasks',
      endpoint: 'https://external.example/hook',
      owner: 'user:owner',
      createdAt: 1000,
      updatedAt: 1000,
    }
    expect(create.result.create().parse(executor)).toEqual(executor)
    expect(rejectsParse(create.result.create(), { id: 'EXT-1' })).toBe(true)
    expect(rejectsParse(create.result.create(), { ...executor, type: 'alien' })).toBe(true)
  })

  it('validates dispatch, task queries, and task results without actor injection', () => {
    const dispatch = TYPERT_REMOTE.methods['matterExternal/dispatch']
    const getExecutor = TYPERT_REMOTE.methods['matterExternal/getExecutor']
    const listExecutors = TYPERT_REMOTE.methods['matterExternal/listExecutors']
    const getTask = TYPERT_REMOTE.methods['matterExternal/getTask']
    const listTasks = TYPERT_REMOTE.methods['matterExternal/listTasks']
    expect(dispatch).toBeDefined()
    expect(getExecutor).toBeDefined()
    expect(listExecutors).toBeDefined()
    expect(getTask).toBeDefined()
    expect(listTasks).toBeDefined()
    if (dispatch === undefined || getExecutor === undefined || listExecutors === undefined
      || getTask === undefined || listTasks === undefined) return

    expect(dispatch.input().create().parse({
      itemId: 'ITM-1',
      request: { executorId: 'EXT-1', instructions: 'do it', deadlineAt: 5000, actor: 'user:fake' },
    })).toEqual({
      itemId: 'ITM-1',
      request: { executorId: 'EXT-1', instructions: 'do it', deadlineAt: 5000 },
    })
    expect(rejectsParse(dispatch.input().create(), { itemId: 'ITM-1', request: {} })).toBe(true)
    expect(rejectsParse(dispatch.input().create(), {
      itemId: 'ITM-1',
      request: { executorId: 'EXT-1', deadlineAt: 'soon' },
    })).toBe(true)
    expect(rejectsParse(dispatch.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { executorId: 'EXT-1' },
      actor: 'user:fake',
    })).toBe(true)

    const result = { task: TASK, receiptToken: 'token-value' }
    expect(dispatch.result.create().parse(result)).toEqual(result)
    expect(rejectsParse(dispatch.result.create(), { task: TASK })).toBe(true)
    expect(rejectsParse(dispatch.result.create(), { task: { ...TASK, status: 'unknown' }, receiptToken: 't' })).toBe(true)
    expect(rejectsParse(dispatch.result.create(), {
      task: { ...TASK, evidence: [{ kind: 'unknown', label: 'x', value: 'y' }] },
      receiptToken: 't',
    })).toBe(true)

    expect(getExecutor.result.create().parse(null)).toBeNull()
    expect(getExecutor.result.create().parse({
      id: 'EXT-1',
      name: 'Worker',
      type: 'human',
      owner: 'user:owner',
      createdAt: 1000,
      updatedAt: 1000,
    })).toMatchObject({ id: 'EXT-1' })
    expect(getTask.result.create().parse(null)).toBeNull()
    expect(getTask.result.create().parse(TASK)).toEqual(TASK)
    expect(listExecutors.result.create().parse([])).toEqual([])

    expect(listTasks.input().create().parse({ request: { itemId: 'ITM-1', status: 'completed', limit: 10, cursor: 'c1' } }))
      .toEqual({ request: { itemId: 'ITM-1', status: 'completed', limit: 10, cursor: 'c1' } })
    expect(listTasks.input().create().parse({})).toEqual({})
    expect(rejectsParse(listTasks.input().create(), { request: { limit: 'ten' } })).toBe(true)
    expect(rejectsParse(listTasks.input().create(), { request: { status: 'stuck' } })).toBe(true)

    const page = { tasks: [TASK], next: 'cursor-1' }
    expect(listTasks.result.create().parse(page)).toEqual(page)
    expect(rejectsParse(listTasks.result.create(), { tasks: [{ ...TASK, id: undefined }] })).toBe(true)
  })

  it('validates event queries and discriminated event pages', () => {
    const events = TYPERT_REMOTE.methods['matterExternal/events']
    expect(events).toBeDefined()
    if (events === undefined) return

    expect(events.input().create().parse({
      request: { itemId: 'ITM-1', taskId: 'TASK-1', executorId: 'EXT-1', since: 2, limit: 10 },
    })).toEqual({
      request: { itemId: 'ITM-1', taskId: 'TASK-1', executorId: 'EXT-1', since: 2, limit: 10 },
    })
    expect(rejectsParse(events.input().create(), { request: { since: 'two' } })).toBe(true)
    expect(rejectsParse(events.input().create(), { request: { limit: 'ten' } })).toBe(true)

    const storedEvent = {
      seq: 1,
      kind: 'external/completed',
      taskId: 'TASK-1',
      itemId: 'ITM-1',
      executorId: 'EXT-1',
      payload: {
        actor: 'external:EXT-1',
        at: 2000,
        receiptSeq: 3,
        summary: 'ready',
        evidence: [{ kind: 'deliverable', label: 'Contract', value: 'https://external.example/contract.pdf' }],
      },
    }
    const eventPage = { events: [storedEvent], next: 1 }
    expect(events.result.create().parse(eventPage)).toEqual(eventPage)
    expect(rejectsParse(events.result.create(), {
      events: [{ ...storedEvent, kind: 'external/unknown' }],
      next: 1,
    })).toBe(true)
    expect(rejectsParse(events.result.create(), {
      events: [{ ...storedEvent, payload: { actor: 'external:EXT-1', at: 2000, receiptSeq: 3 } }],
      next: 1,
    })).toBe(true)
  })
})
