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
  'matterNotifications/ack',
  'matterNotifications/list',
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
    expect(manifest.name).toBe('@matter/plugin-notifications')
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
    expect(patch).toContain('- id: matter-plugin-notifications')
    expect(patch).toContain("name: '@matter/plugin-notifications/host'")
    expect(patch).toContain('config: {}')
    const manifest = manifestOf()
    expect(existsSync(join(PACKAGE_DIR, manifest.dsh.bundle.patch.slice(2)))).toBe(true)
  })

  it('wires the root tsconfig.host.json paths and references to this package', () => {
    const hostConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.host.json'), 'utf8')) as {
      compilerOptions: { paths: Record<string, string[]> }
      references: { path: string }[]
    }
    expect(hostConfig.compilerOptions.paths['@matter/plugin-notifications']).toEqual([
      './packages/plugins/notifications/src/index.ts',
    ])
    expect(hostConfig.references.map(reference => reference.path)).toContain('./packages/plugins/notifications')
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

  it('publishes two matterNotifications endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly service: string; readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterNotifications/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
    expect(hostModel.invocations.every(invocation => invocation.service === 'matterNotificationsRemote')).toBe(true)
  })

  it('validates list input and pages including cursor and next', () => {
    const list = TYPERT_REMOTE.methods['matterNotifications/list']
    expect(list).toBeDefined()
    if (list === undefined) return

    expect(list.input().create().parse({
      request: { limit: 10, cursor: 'cursor-1', actor: 'user:fake' },
    })).toEqual({ request: { limit: 10, cursor: 'cursor-1' } })
    expect(list.input().create().parse({})).toEqual({})
    expect(rejectsParse(list.input({ strict: true }).create(), {
      request: { limit: 10, actor: 'user:fake' },
    })).toBe(true)
    expect(rejectsParse(list.input({ strict: true }).create(), { request: {}, owner: 'user:fake' })).toBe(true)
    expect(rejectsParse(list.input().create(), { request: { limit: 'ten' } })).toBe(true)
    expect(rejectsParse(list.input().create(), { request: { cursor: 7 } })).toBe(true)

    const notification = {
      id: 'NTF-1',
      decisionItemId: 'ITM-1',
      kind: 'decision-open',
      channel: 'memory',
      status: 'delivered',
      createdAt: 1_000,
    }
    const page = { notifications: [notification], next: 'cursor-2' }
    expect(list.result.create().parse(page)).toEqual(page)
    expect(list.result.create().parse({ notifications: [] })).toEqual({ notifications: [] })
    expect(rejectsParse(list.result.create(), { notifications: [{ ...notification, kind: 'decision-closed' }] })).toBe(true)
    expect(rejectsParse(list.result.create(), { notifications: [{ ...notification, status: 'pending' }] })).toBe(true)
    expect(rejectsParse(list.result.create(), { notifications: [{ ...notification, createdAt: 'yesterday' }] })).toBe(true)
    expect(rejectsParse(list.result.create(), { notifications: [], next: 7 })).toBe(true)
  })

  it('validates ack input and Notification results including ackAt and error', () => {
    const ack = TYPERT_REMOTE.methods['matterNotifications/ack']
    expect(ack).toBeDefined()
    if (ack === undefined) return

    expect(ack.input().create().parse({ notificationId: 'NTF-1' })).toEqual({ notificationId: 'NTF-1' })
    expect(rejectsParse(ack.input().create(), { notificationId: 7 })).toBe(true)
    expect(rejectsParse(ack.input({ strict: true }).create(), {})).toBe(true)
    expect(rejectsParse(ack.input({ strict: true }).create(), { notificationId: 'NTF-1', actor: 'x' })).toBe(true)

    const delivered = {
      id: 'NTF-1',
      decisionItemId: 'ITM-1',
      kind: 'decision-open',
      channel: 'memory',
      status: 'delivered',
      createdAt: 1_000,
      ackAt: 2_000,
    }
    expect(ack.result.create().parse(delivered)).toEqual(delivered)
    const failed = {
      ...delivered,
      id: 'NTF-2',
      channel: 'custom',
      status: 'failed',
      error: 'channel down',
    }
    expect(ack.result.create().parse(failed)).toEqual(failed)
    expect(rejectsParse(ack.result.create(), { ...delivered, id: 7 })).toBe(true)
    expect(rejectsParse(ack.result.create(), { ...delivered, ackAt: 'later' })).toBe(true)
    expect(rejectsParse(ack.result.create(), { ...delivered, error: 7 })).toBe(true)
  })
})
