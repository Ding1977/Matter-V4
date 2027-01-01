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
  'matterIntegrations/linkItem',
  'matterIntegrations/listLinks',
  'matterIntegrations/syncLink',
  'matterIntegrations/unlinkLink',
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
    expect(manifest.name).toBe('@matter/plugin-integration')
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
    expect(patch).toContain('- id: matter-plugin-integration')
    expect(patch).toContain("name: '@matter/plugin-integration/host'")
    expect(patch).toContain('config: {}')
    const manifest = manifestOf()
    expect(existsSync(join(PACKAGE_DIR, manifest.dsh.bundle.patch.slice(2)))).toBe(true)
  })

  it('wires the root tsconfig.host.json paths and references to this package', () => {
    const hostConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.host.json'), 'utf8')) as {
      compilerOptions: { paths: Record<string, string[]> }
      references: { path: string }[]
    }
    expect(hostConfig.compilerOptions.paths['@matter/plugin-integration']).toEqual([
      './packages/plugins/integration/src/index.ts',
    ])
    expect(hostConfig.references.map(reference => reference.path)).toContain('./packages/plugins/integration')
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

  it('publishes four matterIntegrations endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly service: string; readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterIntegrations/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
    expect(hostModel.invocations.every(invocation => invocation.service === 'matterIntegrationsRemote')).toBe(true)
  })

  it('validates linkItem input, strips caller fields, and validates IntegrationLink results', () => {
    const linkItem = TYPERT_REMOTE.methods['matterIntegrations/linkItem']
    expect(linkItem).toBeDefined()
    if (linkItem === undefined) return

    expect(linkItem.input().create().parse({
      itemId: 'ITM-1',
      request: { provider: 'example', externalId: 'EXT-1', url: 'https://example.test/1', actor: 'user:fake' },
    })).toEqual({
      itemId: 'ITM-1',
      request: { provider: 'example', externalId: 'EXT-1', url: 'https://example.test/1' },
    })
    expect(rejectsParse(linkItem.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { provider: 'example', externalId: 'EXT-1', actor: 'user:fake' },
    })).toBe(true)
    expect(rejectsParse(linkItem.input({ strict: true }).create(), {
      itemId: 'ITM-1',
      request: { provider: 'example', externalId: 'EXT-1' },
      author: 'user:fake',
    })).toBe(true)
    expect(rejectsParse(linkItem.input().create(), { itemId: 'ITM-1', request: { provider: 'example' } })).toBe(true)
    expect(rejectsParse(linkItem.input().create(), {
      itemId: 'ITM-1',
      request: { provider: 'example', externalId: 'EXT-1', url: 7 },
    })).toBe(true)

    const link = {
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-1',
      createdAt: 1_000,
      updatedAt: 1_000,
    }
    expect(linkItem.result.create().parse(link)).toEqual(link)
    const full = {
      ...link,
      url: 'https://example.test/1',
      state: 'open',
      summary: 'synced',
      lastSyncedAt: 2_000,
      updatedAt: 2_000,
    }
    expect(linkItem.result.create().parse(full)).toEqual(full)
    expect(rejectsParse(linkItem.result.create(), { ...link, id: 7 })).toBe(true)
    expect(rejectsParse(linkItem.result.create(), { ...link, state: 7 })).toBe(true)
    expect(rejectsParse(linkItem.result.create(), { ...link, summary: 7 })).toBe(true)
    expect(rejectsParse(linkItem.result.create(), { ...link, lastSyncedAt: 'now' })).toBe(true)
    expect(rejectsParse(linkItem.result.create(), { ...link, createdAt: 'yesterday' })).toBe(true)
  })

  it('validates listLinks input and pages including cursor and next', () => {
    const listLinks = TYPERT_REMOTE.methods['matterIntegrations/listLinks']
    expect(listLinks).toBeDefined()
    if (listLinks === undefined) return

    expect(listLinks.input().create().parse({
      request: { itemId: 'ITM-1', provider: 'example', limit: 10, cursor: 'cursor-1', actor: 'user:fake' },
    })).toEqual({
      request: { itemId: 'ITM-1', provider: 'example', limit: 10, cursor: 'cursor-1' },
    })
    expect(listLinks.input().create().parse({})).toEqual({})
    expect(rejectsParse(listLinks.input({ strict: true }).create(), {
      request: { itemId: 'ITM-1', actor: 'user:fake' },
    })).toBe(true)
    expect(rejectsParse(listLinks.input({ strict: true }).create(), { request: {}, owner: 'user:fake' })).toBe(true)
    expect(rejectsParse(listLinks.input().create(), { request: { limit: 'ten' } })).toBe(true)
    expect(rejectsParse(listLinks.input().create(), { request: { cursor: 7 } })).toBe(true)

    const link = {
      id: 'LNK-1',
      itemId: 'ITM-1',
      provider: 'example',
      externalId: 'EXT-1',
      createdAt: 1_000,
      updatedAt: 1_000,
    }
    const page = { links: [link], next: 'cursor-2' }
    expect(listLinks.result.create().parse(page)).toEqual(page)
    expect(listLinks.result.create().parse({ links: [] })).toEqual({ links: [] })
    expect(rejectsParse(listLinks.result.create(), { links: [{ ...link, provider: 7 }] })).toBe(true)
    expect(rejectsParse(listLinks.result.create(), { links: [], next: 7 })).toBe(true)
  })

  it('validates syncLink and unlinkLink inputs and IntegrationLink results', () => {
    for (const method of ['matterIntegrations/syncLink', 'matterIntegrations/unlinkLink'] as const) {
      const entry = TYPERT_REMOTE.methods[method]
      expect(entry, method).toBeDefined()
      if (entry === undefined) continue
      expect(entry.input().create().parse({ linkId: 'LNK-1' })).toEqual({ linkId: 'LNK-1' })
      expect(rejectsParse(entry.input().create(), { linkId: 7 })).toBe(true)
      expect(rejectsParse(entry.input({ strict: true }).create(), {})).toBe(true)
      expect(rejectsParse(entry.input({ strict: true }).create(), { linkId: 'LNK-1', actor: 'x' })).toBe(true)

      const link = {
        id: 'LNK-1',
        itemId: 'ITM-1',
        provider: 'example',
        externalId: 'EXT-1',
        url: 'https://example.test/1',
        state: 'open',
        summary: 'synced',
        lastSyncedAt: 2_000,
        createdAt: 1_000,
        updatedAt: 2_000,
      }
      expect(entry.result.create().parse(link)).toEqual(link)
      expect(rejectsParse(entry.result.create(), { ...link, externalId: 7 })).toBe(true)
      expect(rejectsParse(entry.result.create(), { ...link, url: 7 })).toBe(true)
      expect(rejectsParse(entry.result.create(), { ...link, updatedAt: 'later' })).toBe(true)
    }
  })
})
