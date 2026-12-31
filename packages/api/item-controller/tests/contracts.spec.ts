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
  'matterItems/attach',
  'matterItems/capabilities',
  'matterItems/create',
  'matterItems/derive',
  'matterItems/detach',
  'matterItems/get',
  'matterItems/list',
  'matterItems/setFields',
  'matterItems/update',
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

  it('publishes nine matterItems endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterItems/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
  })

  it('validates request codecs and strips undeclared actor fields', () => {
    const create = TYPERT_REMOTE.methods['matterItems/create']
    expect(create).toBeDefined()
    if (create === undefined) return

    const parsed = create.input().create().parse({ request: { title: '开一家店', actor: 'user:fake' } })
    expect(parsed.request).toEqual({ title: '开一家店' })
    expect(parsed.request).not.toHaveProperty('actor')

    expect(rejectsParse(create.input({ strict: true }).create(), { request: { title: 'x' }, actor: 'user:fake' })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { actor: 'user:fake' } })).toBe(true)
  })

  it('validates results including null get and JSON derived values', () => {
    const get = TYPERT_REMOTE.methods['matterItems/get']
    const derive = TYPERT_REMOTE.methods['matterItems/derive']
    const capabilities = TYPERT_REMOTE.methods['matterItems/capabilities']
    expect(get).toBeDefined()
    expect(derive).toBeDefined()
    expect(capabilities).toBeDefined()
    if (get === undefined || derive === undefined || capabilities === undefined) return

    expect(get.result.create().parse(null)).toBeNull()
    expect(derive.result.create().parse({ done: 1, total: 2, ratio: 0.5 })).toEqual({ done: 1, total: 2, ratio: 0.5 })
    const descriptor = {
      id: 'cycle',
      label: 'Cycle',
      description: 'A cycle.',
      fields: { stage: { type: 'enum', enum: ['draft'], default: 'draft' } },
      dependsOn: ['children'],
      version: 1,
    }
    expect(capabilities.result.create().parse([descriptor])).toEqual([descriptor])
  })
})
