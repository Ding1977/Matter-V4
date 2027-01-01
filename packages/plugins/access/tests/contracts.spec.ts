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
  'matterAccess/createMember',
  'matterAccess/getMember',
  'matterAccess/listMembers',
  'matterAccess/revokeMember',
  'matterAccess/whoami',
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
    expect(manifest.name).toBe('@matter/plugin-access')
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
    expect(patch).toContain('- id: matter-plugin-access')
    expect(patch).toContain("name: '@matter/plugin-access/host'")
    expect(patch).toContain('config: {}')
    const manifest = manifestOf()
    expect(existsSync(join(PACKAGE_DIR, manifest.dsh.bundle.patch.slice(2)))).toBe(true)
  })

  it('wires the root tsconfig.host.json paths and references to this package', () => {
    const hostConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.host.json'), 'utf8')) as {
      compilerOptions: { paths: Record<string, string[]> }
      references: { path: string }[]
    }
    expect(hostConfig.compilerOptions.paths['@matter/plugin-access']).toEqual([
      './packages/plugins/access/src/index.ts',
    ])
    expect(hostConfig.references.map(reference => reference.path)).toContain('./packages/plugins/access')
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

  it('publishes five matterAccess endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly service: string; readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterAccess/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
    expect(hostModel.invocations.every(invocation => invocation.service === 'matterAccessRemote')).toBe(true)
  })

  it('strips forged caller fields and validates createMember, revokeMember, and Member shapes', () => {
    const create = TYPERT_REMOTE.methods['matterAccess/createMember']
    const revoke = TYPERT_REMOTE.methods['matterAccess/revokeMember']
    const get = TYPERT_REMOTE.methods['matterAccess/getMember']
    const list = TYPERT_REMOTE.methods['matterAccess/listMembers']
    const whoami = TYPERT_REMOTE.methods['matterAccess/whoami']
    expect(create).toBeDefined()
    expect(revoke).toBeDefined()
    expect(get).toBeDefined()
    expect(list).toBeDefined()
    expect(whoami).toBeDefined()
    if (create === undefined || revoke === undefined || get === undefined || list === undefined || whoami === undefined) return

    const parsedCreate = create.input().create().parse({
      request: { name: 'Alice', actor: 'user:fake', owner: 'user:fake' },
    })
    expect(parsedCreate).toEqual({ request: { name: 'Alice' } })
    expect(parsedCreate.request).not.toHaveProperty('actor')
    expect(parsedCreate.request).not.toHaveProperty('owner')
    expect(rejectsParse(create.input({ strict: true }).create(), {
      request: { name: 'Alice' },
      actor: 'user:fake',
    })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { name: 7 } })).toBe(true)

    const member = { id: 'MEM-1', name: 'Alice', createdAt: 1_000 }
    expect(create.result.create().parse({ member, token: `mat_${'a'.repeat(43)}` })).toEqual({
      member,
      token: `mat_${'a'.repeat(43)}`,
    })
    expect(rejectsParse(create.result.create(), { member })).toBe(true)
    const stripped = create.result.create().parse({ member: { ...member, token: 'leak' }, token: 't' })
    expect(stripped).toEqual({ member, token: 't' })
    expect(stripped.member).not.toHaveProperty('token')
    expect(create.result.create().parse({
      member: { ...member, revokedAt: 2_000 },
      token: `mat_${'a'.repeat(43)}`,
    })).toMatchObject({ member: { revokedAt: 2_000 } })
    expect(rejectsParse(create.result.create(), { member: { id: 'MEM-1', name: 'Alice' }, token: 't' })).toBe(true)

    const parsedRevoke = revoke.input().create().parse({
      request: { memberId: 'MEM-1', actor: 'user:fake' },
    })
    expect(parsedRevoke).toEqual({ request: { memberId: 'MEM-1' } })
    expect(rejectsParse(revoke.input({ strict: true }).create(), {
      request: { memberId: 'MEM-1', owner: 'forged' },
    })).toBe(true)
    expect(rejectsParse(revoke.input().create(), { request: { memberId: 7 } })).toBe(true)

    expect(get.input().create().parse({ memberId: 'MEM-1' })).toEqual({ memberId: 'MEM-1' })
    expect(rejectsParse(get.input().create(), { memberId: 7 })).toBe(true)
    expect(get.result.create().parse(null)).toBeNull()
    expect(get.result.create().parse({ ...member, revokedAt: 2_000 })).toEqual({ ...member, revokedAt: 2_000 })
    expect(get.result.create().parse({ ...member, token: `mat_${'a'.repeat(43)}` })).toEqual(member)
    expect(rejectsParse(get.result.create(), { id: 'MEM-1', name: 'Alice' })).toBe(true)
    expect(list.result.create().parse([])).toEqual([])
    expect(list.result.create().parse([member])).toEqual([member])
    expect(rejectsParse(list.result.create(), [{ id: 'MEM-1' }])).toBe(true)

    expect(whoami.result.create().parse({ actor: 'user:owner', kind: 'owner' })).toEqual({
      actor: 'user:owner',
      kind: 'owner',
    })
    expect(whoami.result.create().parse({ actor: 'user:MEM-1', kind: 'member', id: 'MEM-1' })).toEqual({
      actor: 'user:MEM-1',
      kind: 'member',
      id: 'MEM-1',
    })
    expect(rejectsParse(whoami.result.create(), { actor: 'user:owner', kind: 'mystery' })).toBe(true)
    expect(rejectsParse(whoami.result.create(), { kind: 'owner' })).toBe(true)
  })
})
