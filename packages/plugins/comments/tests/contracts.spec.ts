import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import TYPERT_REMOTE from '../lib/typert.remote-client.js'
import { TYPERT } from '../lib/typert.host.js'

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(PACKAGE_DIR, '..', '..', '..')

const GENERATED_FILES = [
  'lib/typert.host.js',
  'lib/typert.host.d.ts',
  'lib/typert.remote-client.js',
  'lib/typert.remote-client.d.ts',
  'lib/typert.remote-client.d.ts.map',
] as const

const ENDPOINTS = [
  'matterComments/add',
  'matterComments/events',
  'matterComments/list',
] as const

interface Manifest {
  readonly name: string
  readonly private: boolean
  readonly type: string
  readonly engines: { readonly node: string }
  readonly dsh: { readonly manifestVersion: number; readonly bundle: { readonly patch: string } }
  readonly exports: Record<string, unknown>
  readonly files: readonly string[]
}

function manifestOf(): Manifest {
  return JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as Manifest
}

function exportTargets(entry: unknown): string[] {
  if (typeof entry === 'string') return [entry]
  if (entry !== null && typeof entry === 'object') {
    return Object.values(entry as Record<string, unknown>).filter((value): value is string => typeof value === 'string')
  }
  return []
}

function rejectsParse(schema: { parse(value: unknown): unknown }, value: unknown): boolean {
  try {
    schema.parse(value)
    return false
  } catch {
    return true
  }
}

describe('plugin manifest and bundle patch', () => {
  it('declares the DSH bundle manifest, engines, and exports', () => {
    const manifest = manifestOf()
    expect(manifest.name).toBe('@matter/plugin-comments')
    expect(manifest.private).toBe(true)
    expect(manifest.type).toBe('module')
    expect(manifest.engines.node).toBe('>=24')
    expect(manifest.dsh).toEqual({
      manifestVersion: 1,
      bundle: { patch: './cordis.patch.yml' },
    })
    expect(Object.keys(manifest.exports).sort()).toEqual([
      '.',
      './cordis.patch.yml',
      './host',
      './package.json',
      './remote',
      './typert',
      './types',
    ])
  })

  it('keeps the bundle patch insert row aligned with the manifest', () => {
    const patch = readFileSync(join(PACKAGE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('- insert:')
    expect(patch).toContain('- id: matter-plugin-comments')
    expect(patch).toContain("name: '@matter/plugin-comments/host'")
    expect(patch).toContain('config: {}')
    const manifest = manifestOf()
    expect(existsSync(join(PACKAGE_DIR, manifest.dsh.bundle.patch.slice(2)))).toBe(true)
  })

  it('wires the root tsconfig.host.json paths and references to this package', () => {
    const hostConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.host.json'), 'utf8')) as {
      compilerOptions: { paths: Record<string, string[]> }
      references: { path: string }[]
    }
    expect(hostConfig.compilerOptions.paths['@matter/plugin-comments']).toEqual([
      './packages/plugins/comments/src/index.ts',
    ])
    expect(hostConfig.references.map(reference => reference.path)).toContain('./packages/plugins/comments')
  })
})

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
    for (const [subpath, entry] of Object.entries(manifest.exports)) {
      const targets = exportTargets(entry)
      expect(targets.length, subpath).toBeGreaterThan(0)
      for (const target of targets) {
        expect(existsSync(join(PACKAGE_DIR, target)), `${subpath} -> ${target}`).toBe(true)
      }
    }
  })

  it('publishes three matterComments endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly service: string; readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterComments/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
    expect(hostModel.invocations.every(invocation => invocation.service === 'matterCommentsRemote')).toBe(true)
  })

  it('strips caller author fields from add input and validates Comment results', () => {
    const add = TYPERT_REMOTE.methods['matterComments/add']
    expect(add).toBeDefined()
    if (add === undefined) return

    const parsed = add.input().create().parse({
      itemId: 'ITM-1',
      request: { body: 'hello', author: 'user:fake', actor: 'user:fake', createdAt: 1 },
    })
    expect(parsed).toEqual({ itemId: 'ITM-1', request: { body: 'hello' } })
    expect(parsed.request).not.toHaveProperty('author')
    expect(parsed.request).not.toHaveProperty('actor')
    expect(parsed.request).not.toHaveProperty('createdAt')
    expect(rejectsParse(add.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { body: 'hello', author: 'user:fake' },
    })).toBe(true)
    expect(rejectsParse(add.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { body: 'hello' },
      author: 'user:fake',
    })).toBe(true)
    expect(rejectsParse(add.input().create(), { itemId: 'ITM-1', request: {} })).toBe(true)
    expect(rejectsParse(add.input().create(), { itemId: 'ITM-1', request: { body: 7 } })).toBe(true)

    const comment = {
      id: 'CMT-1',
      itemId: 'ITM-1',
      author: 'user:MEM-1',
      body: 'hello',
      createdAt: 1_000,
    }
    expect(add.result.create().parse(comment)).toEqual(comment)
    expect(rejectsParse(add.result.create(), { ...comment, body: undefined })).toBe(true)
    expect(rejectsParse(add.result.create(), { ...comment, createdAt: 'yesterday' })).toBe(true)
  })

  it('validates list input and pages including cursor and next', () => {
    const list = TYPERT_REMOTE.methods['matterComments/list']
    expect(list).toBeDefined()
    if (list === undefined) return

    expect(list.input().create().parse({
      request: { itemId: 'ITM-1', limit: 10, cursor: 'cursor-1', author: 'user:fake' },
    })).toEqual({ request: { itemId: 'ITM-1', limit: 10, cursor: 'cursor-1' } })
    expect(rejectsParse(list.input({ strict: true }).create(), {
      request: { itemId: 'ITM-1', author: 'user:fake' },
    })).toBe(true)
    expect(rejectsParse(list.input({ strict: true }).create(), { request: {}, actor: 'user:fake' })).toBe(true)
    expect(rejectsParse(list.input().create(), { request: { limit: 'ten' } })).toBe(true)
    expect(rejectsParse(list.input().create(), { request: { cursor: 7 } })).toBe(true)

    const comment = {
      id: 'CMT-1',
      itemId: 'ITM-1',
      author: 'user:MEM-1',
      body: 'hello',
      createdAt: 1_000,
    }
    const page = { comments: [comment], next: 'cursor-2' }
    expect(list.result.create().parse(page)).toEqual(page)
    expect(list.result.create().parse({ comments: [] })).toEqual({ comments: [] })
    expect(rejectsParse(list.result.create(), { comments: [{ ...comment, id: 7 }] })).toBe(true)
    expect(rejectsParse(list.result.create(), { comments: [], next: 7 })).toBe(true)
  })

  it('validates events input and pages with monotonic seq and payload shapes', () => {
    const events = TYPERT_REMOTE.methods['matterComments/events']
    expect(events).toBeDefined()
    if (events === undefined) return

    expect(events.input().create().parse({
      request: { itemId: 'ITM-1', since: 2, limit: 10, actor: 'user:fake' },
    })).toEqual({ request: { itemId: 'ITM-1', since: 2, limit: 10 } })
    expect(rejectsParse(events.input({ strict: true }).create(), {
      request: { itemId: 'ITM-1', author: 'user:fake' },
    })).toBe(true)
    expect(rejectsParse(events.input().create(), { request: { since: 'two' } })).toBe(true)
    expect(rejectsParse(events.input().create(), { request: { limit: 1.5 } })).toBe(false)

    const comment = {
      id: 'CMT-1',
      itemId: 'ITM-1',
      author: 'user:owner',
      body: 'hello',
      createdAt: 1_000,
    }
    const storedEvent = {
      seq: 1,
      kind: 'comment/added',
      itemId: 'ITM-1',
      payload: { comment, actor: 'user:owner', at: 1_000 },
    }
    const page = { events: [storedEvent], next: 1 }
    expect(events.result.create().parse(page)).toEqual(page)
    expect(events.result.create().parse({ events: [] })).toEqual({ events: [] })
    expect(rejectsParse(events.result.create(), {
      events: [{ seq: 1, kind: 'comment/unknown', itemId: 'ITM-1', payload: {} }],
    })).toBe(true)
    expect(rejectsParse(events.result.create(), {
      events: [{ ...storedEvent, payload: { ...storedEvent.payload, at: 'now' } }],
    })).toBe(true)
  })
})
