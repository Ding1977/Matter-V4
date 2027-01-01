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
  'matterTeams/addMember',
  'matterTeams/createTeam',
  'matterTeams/getTeam',
  'matterTeams/listTeams',
  'matterTeams/removeMember',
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
    expect(manifest.name).toBe('@matter/plugin-team')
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
    expect(patch).toContain('- id: matter-plugin-team')
    expect(patch).toContain("name: '@matter/plugin-team/host'")
    expect(patch).toContain('config: {}')
    const manifest = manifestOf()
    expect(existsSync(join(PACKAGE_DIR, manifest.dsh.bundle.patch.slice(2)))).toBe(true)
  })

  it('wires the root tsconfig.host.json paths and references to this package', () => {
    const hostConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.host.json'), 'utf8')) as {
      compilerOptions: { paths: Record<string, string[]> }
      references: { path: string }[]
    }
    expect(hostConfig.compilerOptions.paths['@matter/plugin-team']).toEqual([
      './packages/plugins/team/src/index.ts',
    ])
    expect(hostConfig.references.map(reference => reference.path)).toContain('./packages/plugins/team')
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

  it('publishes five matterTeams endpoints on both generated faces', () => {
    expect(Object.keys(TYPERT_REMOTE.methods).sort()).toEqual([...ENDPOINTS])
    const hostModel = TYPERT as { readonly invocations: readonly { readonly service: string; readonly method: string }[] }
    expect(hostModel.invocations.map(invocation => `matterTeams/${invocation.method}`).sort()).toEqual([...ENDPOINTS])
    expect(hostModel.invocations.every(invocation => invocation.service === 'matterTeamsRemote')).toBe(true)
  })

  it('strips caller actor fields from createTeam and validates Team results', () => {
    const create = TYPERT_REMOTE.methods['matterTeams/createTeam']
    expect(create).toBeDefined()
    if (create === undefined) return

    const parsed = create.input().create().parse({
      request: { name: '核心组', description: 'Main team', actor: 'user:fake', owner: 'user:fake' },
    })
    expect(parsed).toEqual({ request: { name: '核心组', description: 'Main team' } })
    expect(parsed.request).not.toHaveProperty('actor')
    expect(parsed.request).not.toHaveProperty('owner')
    expect(rejectsParse(create.input({ strict: true }).create(), {
      request: { name: '核心组' },
      actor: 'user:fake',
    })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { description: 'missing name' } })).toBe(true)
    expect(rejectsParse(create.input().create(), { request: { name: 'x', actor: 'user:fake' }, owner: 'bad' })).toBe(true)

    const team = {
      id: 'TEAM-1',
      name: '核心组',
      description: 'Main team',
      owner: 'user:owner',
      members: ['user:alice'],
      createdAt: 1_000,
      updatedAt: 1_000,
    }
    expect(create.result.create().parse(team)).toEqual(team)
    expect(rejectsParse(create.result.create(), { ...team, owner: 'user:fake' })).toBe(true)
    expect(rejectsParse(create.result.create(), { id: 'TEAM-1', name: '核心组' })).toBe(true)
  })

  it('validates addMember, removeMember, getTeam, and listTeams shapes', () => {
    const addMember = TYPERT_REMOTE.methods['matterTeams/addMember']
    const removeMember = TYPERT_REMOTE.methods['matterTeams/removeMember']
    const getTeam = TYPERT_REMOTE.methods['matterTeams/getTeam']
    const listTeams = TYPERT_REMOTE.methods['matterTeams/listTeams']
    expect(addMember).toBeDefined()
    expect(removeMember).toBeDefined()
    expect(getTeam).toBeDefined()
    expect(listTeams).toBeDefined()
    if (addMember === undefined || removeMember === undefined || getTeam === undefined || listTeams === undefined) return

    expect(addMember.input().create().parse({
      teamId: 'TEAM-1',
      request: { actor: 'user:alice', caller: 'ignored' },
    })).toEqual({ teamId: 'TEAM-1', request: { actor: 'user:alice' } })
    expect(rejectsParse(addMember.input({ strict: true }).create(), {
      teamId: 'TEAM-1',
      request: { actor: 'user:alice', caller: 'forged' },
    })).toBe(true)
    expect(rejectsParse(addMember.input().create(), { teamId: 'TEAM-1', request: {} })).toBe(true)

    expect(removeMember.input().create().parse({
      teamId: 'TEAM-1',
      request: { actor: 'bot:BOT-1' },
    })).toEqual({ teamId: 'TEAM-1', request: { actor: 'bot:BOT-1' } })
    expect(rejectsParse(removeMember.input().create(), { teamId: 'TEAM-1', request: { actor: 7 } })).toBe(true)

    expect(getTeam.input().create().parse({ teamId: 'TEAM-1' })).toEqual({ teamId: 'TEAM-1' })
    expect(rejectsParse(getTeam.input().create(), { teamId: 7 })).toBe(true)
    expect(getTeam.result.create().parse(null)).toBeNull()
    expect(listTeams.result.create().parse([])).toEqual([])
  })
})
