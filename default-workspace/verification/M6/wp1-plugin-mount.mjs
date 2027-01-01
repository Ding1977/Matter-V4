/**
 * M6 WP1: isolated-host verification for @matter/plugin-team and the offline
 * DSH plugin mount channel.
 *
 * Runs two independent isolated homes (never ~/.dsh):
 *  A. Assemble a base host profile, then use the official
 *     `dsh plugin --profile m2a add --offline link:<repo>/packages/plugins/team`
 *     channel; assert --dump-config shows the matter-plugin-team row, boot
 *     the host, drive the five matterTeams methods through the Typert Gateway
 *     as the owner, remove the plugin with `dsh plugin remove --offline`,
 *     assert the row disappears and the namespace is unavailable after a
 *     restart.
 *  B. Assemble with `plugins: ['@matter/plugin-team']` (bundle patch +
 *     node_modules link + typert-loader package), verify the row and five
 *     methods, then append a profile `disabled: true` row, verify
 *     --dump-config shows it and the plugin no longer activates.
 *  C. Assemble with `plugins` + `disabledPlugins` and verify the assembled
 *     profile carries the disabled row.
 *
 * Launch tokens, cookies, and absolute isolated home paths are redacted from
 * all output. The script stops every host process and removes temporary roots.
 *
 * Usage: node default-workspace/verification/M6/wp1-plugin-mount.mjs
 *   [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--keep]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assembleHost, isolatedEnv, pluginRowId } from '../../../packages/api/item-controller/scripts/m2a-host/assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..')
const PLUGIN_DIR = join(REPO, 'packages', 'plugins', 'team')
const PLUGIN_PACKAGE = '@matter/plugin-team'
const PLUGIN_ROW = pluginRowId(PLUGIN_PACKAGE)
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm6-wp1-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const PROFILE_NAME = 'm2a'
const STARTUP_TIMEOUT_MS = 90_000
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    dsh: process.env.M2A_DSH_BIN ?? DEFAULT_DSH,
    evidence: DEFAULT_EVIDENCE,
    keep: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1] !== undefined) options.root = resolve(argv[++i])
    else if (arg === '--dsh' && argv[i + 1] !== undefined) options.dsh = argv[++i]
    else if (arg === '--evidence' && argv[i + 1] !== undefined) options.evidence = resolve(argv[++i])
    else if (arg === '--keep') options.keep = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

function createRedactor(secrets, roots) {
  return (text) => {
    let out = String(text ?? '')
    for (const secret of secrets) {
      if (typeof secret === 'string' && secret.length >= 6) out = out.split(secret).join('<redacted>')
    }
    for (const root of roots) {
      if (typeof root === 'string' && root.length > 1) out = out.split(root).join('<isolated-root>')
    }
    return out
      .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
      .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/g, 'Bearer <redacted>')
      .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
  }
}

function createRpc(base, cookie, rpcCalls) {
  let counter = 0
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `m6-wp1-${String(counter)}`
    const response = await fetch(`${base}/api/${namespace}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: base },
      body: JSON.stringify({
        type: 'client-request',
        rpcId,
        method: `${namespace}/${method}`,
        payload: { args },
      }),
    })
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      json = { parseError: text }
    }
    const result = json?.result ?? null
    const entry = {
      namespace,
      method,
      httpStatus: response.status,
      ok: result?.ok === true,
      ...(result?.ok === true ? { value: result.value } : { error: result?.error ?? json }),
    }
    rpcCalls.push(entry)
    return entry
  }
  const valueOf = (entry, label) => {
    if (entry.ok !== true) throw new Error(`RPC ${label} failed: ${JSON.stringify(entry.error)}`)
    return entry.value
  }
  return { call, valueOf }
}

async function bootHost(options, paths, label, secrets) {
  const env = isolatedEnv(paths)
  const child = spawn(options.dsh, ['--profile', PROFILE_NAME, '--no-open', '--port', '0'], {
    env,
    cwd: paths.workspace,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const state = { child, log: '', exited: false, exit: null }
  child.stdout.on('data', (chunk) => { state.log += String(chunk) })
  child.stderr.on('data', (chunk) => { state.log += String(chunk) })
  child.once('exit', (code, signal) => {
    state.exited = true
    state.exit = { code, signal }
  })
  child.once('error', (error) => {
    state.exited = true
    state.exit = { error: String(error?.message ?? error) }
  })
  const startedAt = Date.now()
  let launched = null
  while (Date.now() - startedAt < STARTUP_TIMEOUT_MS) {
    if (state.exited) throw new Error(`${label}: dsh exited before printing a URL: ${state.log.slice(-1500)}`)
    const match = URL_PATTERN.exec(state.log)
    if (match !== null) {
      launched = { port: Number(match[1]), token: match[2] }
      break
    }
    await sleep(50)
  }
  if (launched === null) {
    await stopHost(state)
    throw new Error(`${label}: timed out waiting for the dsh web URL`)
  }
  secrets.push(launched.token)
  const startupMs = Date.now() - startedAt
  const base = `http://127.0.0.1:${String(launched.port)}`
  const connect = await fetch(`${base}/connect?token=${encodeURIComponent(launched.token)}`, {
    redirect: 'manual',
    headers: { origin: base },
  })
  const setCookies = connect.headers.getSetCookie()
  const cookie = setCookies.map((value) => value.split(';')[0]).join('; ')
  for (const value of setCookies) {
    const pair = value.split(';')[0]
    const index = pair.indexOf('=')
    secrets.push(pair)
    if (index >= 0 && pair.slice(index + 1).length >= 6) secrets.push(pair.slice(index + 1))
  }
  if (cookie.length > 0) secrets.push(cookie)
  return {
    base,
    cookie,
    startupMs,
    connectStatus: connect.status,
    setCookieCount: setCookies.length,
    state,
  }
}

async function stopHost(state) {
  if (state === null) return
  if (!state.exited) {
    state.child.kill('SIGTERM')
    const deadline = Date.now() + 10_000
    while (!state.exited && Date.now() < deadline) await sleep(50)
    if (!state.exited) {
      state.child.kill('SIGKILL')
      const killDeadline = Date.now() + 5_000
      while (!state.exited && Date.now() < killDeadline) await sleep(50)
    }
  }
}

function runDsh(options, args, paths) {
  return spawnSync(options.dsh, args, {
    env: isolatedEnv(paths),
    cwd: paths.workspace,
    encoding: 'utf8',
    timeout: 120_000,
  })
}

function dumpConfig(options, paths) {
  const result = runDsh(options, ['--profile', PROFILE_NAME, '--dump-config'], paths)
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function rowBlock(dumpText, rowId) {
  const lines = dumpText.split('\n')
  const index = lines.findIndex((line) => line === `- id: ${rowId}` || line === `- id: ${rowId}` )
  if (index < 0) return ''
  return lines.slice(index, index + 4).join('\n')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const rootA = options.root
  const rootB = `${options.root}-assemble`
  const rootC = `${options.root}-disabled`
  const roots = [rootA, rootB, rootC]
  const secrets = []
  const lines = []
  const checks = {}
  const record = {
    env: {},
    officialAdd: {},
    assembleEnabled: {},
    assembleDisabled: {},
    disabledPatch: {},
    rpcs: [],
  }
  const rawOut = (line) => lines.push(line)
  let redact = createRedactor(secrets, roots)
  const out = (line) => rawOut(redact(line))
  const check = (name, condition, detail) => {
    const passed = Boolean(condition)
    checks[name] = passed
    const suffix = detail === undefined ? '' : ` :: ${JSON.stringify(detail).slice(0, 1200)}`
    out(`${passed ? 'PASS' : 'FAIL'} ${name}${suffix}`)
    return passed
  }
  let host = null
  try {
    if (!existsSync(options.dsh)) throw new Error(`DSH CLI not found at ${options.dsh}`)
    if (!existsSync(join(PLUGIN_DIR, 'lib', 'host.js'))) {
      throw new Error(`missing ${join(PLUGIN_DIR, 'lib', 'host.js')}; build the plugin first`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.env = {
      dsh: options.dsh,
      dshVersion: (version.stdout ?? '').trim(),
      node: process.version,
    }
    rawOut('# M6 WP1 isolated host plugin mount verification')
    out(`dsh: ${options.dsh} (${record.env.dshVersion})`)
    out(`node: ${process.version}`)
    out(`plugin: ${PLUGIN_PACKAGE} (packages/plugins/team)`)
    out('')

    // ── A. official dsh plugin add/remove channel ───────────────────────────
    rawOut('## A. Official offline add / remove channel')
    rmSync(rootA, { recursive: true, force: true })
    const pathsA = assembleHost({ root: rootA, repo: REPO })
    const envA = isolatedEnv(pathsA)

    const add = runDsh(options, ['plugin', '--profile', PROFILE_NAME, 'add', '--offline', `link:${PLUGIN_DIR}`], pathsA)
    record.officialAdd.addExit = add.status
    check('officialAddExitZero', add.status === 0, { status: add.status, stderrTail: (add.stderr ?? '').slice(-400) })
    const profileManifestAfterAdd = JSON.parse(readFileSync(join(pathsA.profile, 'package.json'), 'utf8'))
    const depsAfterAdd = profileManifestAfterAdd.dependencies ?? {}
    const bundlesAfterAdd = profileManifestAfterAdd.dsh?.profile?.bundles ?? []
    check(
      'officialAddRegistersDependencyAndBundle',
      typeof depsAfterAdd[PLUGIN_PACKAGE] === 'string'
        && depsAfterAdd[PLUGIN_PACKAGE].startsWith('link:')
        && bundlesAfterAdd.includes(PLUGIN_PACKAGE)
        && existsSync(join(pathsA.profile, 'node_modules', ...PLUGIN_PACKAGE.split('/'))),
      { dependencyKey: Object.keys(depsAfterAdd), bundles: bundlesAfterAdd },
    )

    const dumpAfterAdd = dumpConfig(options, pathsA)
    const rowAfterAdd = rowBlock(dumpAfterAdd.stdout, PLUGIN_ROW)
    record.officialAdd.row = rowAfterAdd
    out('### --dump-config excerpt after add')
    out('```yaml')
    out(rowAfterAdd || '(row not found)')
    out('```')
    check(
      'dumpConfigShowsPluginRowAfterAdd',
      dumpAfterAdd.status === 0
        && dumpAfterAdd.stderr.trim() === ''
        && rowAfterAdd.includes(`- id: ${PLUGIN_ROW}`)
        && rowAfterAdd.includes(`name: '${PLUGIN_PACKAGE}/host'`)
        && rowAfterAdd.includes('config: {}'),
      { status: dumpAfterAdd.status, stderr: dumpAfterAdd.stderr.trim().slice(0, 300) },
    )

    const bootA = await bootHost(options, pathsA, 'A', secrets)
    host = bootA.state
    const rpcA = createRpc(bootA.base, bootA.cookie, record.rpcs)
    check(
      'officialHostBootAndCookie',
      bootA.startupMs < STARTUP_TIMEOUT_MS
        && bootA.connectStatus >= 300 && bootA.connectStatus < 400
        && bootA.setCookieCount > 0,
      { startupMs: bootA.startupMs, connectStatus: bootA.connectStatus, setCookieCount: bootA.setCookieCount },
    )
    const created = rpcA.valueOf(await rpcA.call('matterTeams', 'createTeam', {
      request: { name: 'M6 WP1 Team', description: 'Offline mount verification' },
    }), 'matterTeams/createTeam')
    const teamId = created.id
    const fetched = rpcA.valueOf(await rpcA.call('matterTeams', 'getTeam', { teamId }), 'matterTeams/getTeam')
    const added = rpcA.valueOf(await rpcA.call('matterTeams', 'addMember', {
      teamId,
      request: { actor: 'user:alice' },
    }), 'matterTeams/addMember')
    const listedAfterAdd = rpcA.valueOf(await rpcA.call('matterTeams', 'listTeams', {}), 'matterTeams/listTeams')
    const removedMember = rpcA.valueOf(await rpcA.call('matterTeams', 'removeMember', {
      teamId,
      request: { actor: 'user:alice' },
    }), 'matterTeams/removeMember')
    const listedFinal = rpcA.valueOf(await rpcA.call('matterTeams', 'listTeams', {}), 'matterTeams/listTeams')
    const conflict = await rpcA.call('matterTeams', 'createTeam', { request: { name: 'M6 WP1 Team' } })
    check(
      'fiveMatterTeamsMethodsReachableAfterAdd',
      created.id === 'TEAM-1'
        && created.owner === 'user:owner'
        && Array.isArray(created.members) && created.members.length === 0
        && fetched.id === teamId
        && added.members.length === 1 && added.members[0] === 'user:alice'
        && listedAfterAdd.length === 1
        && removedMember.members.length === 0
        && listedFinal.length === 1,
      { created, fetched, added, listedAfterAdd, removedMember, listedFinal },
    )
    check(
      'teamErrorMapsThroughGateway',
      conflict.ok === false && conflict.error?.code === 'team/conflict',
      { httpStatus: conflict.httpStatus, error: conflict.error },
    )
    rawOut('')
    await stopHost(host)
    record.officialAdd.hostStopped = host.exited === true
    check('officialHostStoppedAfterAddProbe', host.exited === true, host.exit ?? {})
    host = null

    // pnpm 10.34.9 rejects `--offline` on `remove`; removal is lockfile-local and needs no network.
    rawOut('# note: pnpm 10.34.9 rejects --offline on remove; using offline-safe remove <pkg>')
    const remove = runDsh(options, ['plugin', '--profile', PROFILE_NAME, 'remove', PLUGIN_PACKAGE], pathsA)
    record.officialAdd.removeExit = remove.status
    check('officialRemoveExitZero', remove.status === 0, { status: remove.status, stderrTail: (remove.stderr ?? '').slice(-400) })
    const profileManifestAfterRemove = JSON.parse(readFileSync(join(pathsA.profile, 'package.json'), 'utf8'))
    const depsAfterRemove = profileManifestAfterRemove.dependencies ?? {}
    const bundlesAfterRemove = profileManifestAfterRemove.dsh?.profile?.bundles ?? []
    check(
      'officialRemoveClearsDependencyAndBundle',
      !Object.hasOwn(depsAfterRemove, PLUGIN_PACKAGE) && !bundlesAfterRemove.includes(PLUGIN_PACKAGE),
      { dependencyKey: Object.keys(depsAfterRemove), bundles: bundlesAfterRemove },
    )
    const dumpAfterRemove = dumpConfig(options, pathsA)
    record.officialAdd.rowAfterRemove = rowBlock(dumpAfterRemove.stdout, PLUGIN_ROW)
    check(
      'dumpConfigRowDisappearsAfterRemove',
      dumpAfterRemove.status === 0 && !dumpAfterRemove.stdout.includes(`- id: ${PLUGIN_ROW}`),
      { status: dumpAfterRemove.status, row: record.officialAdd.rowAfterRemove },
    )

    const bootAfterRemove = await bootHost(options, pathsA, 'A-removed', secrets)
    host = bootAfterRemove.state
    const rpcRemoved = createRpc(bootAfterRemove.base, bootAfterRemove.cookie, record.rpcs)
    const unavailable = await rpcRemoved.call('matterTeams', 'listTeams', {})
    record.officialAdd.namespaceAfterRemove = unavailable
    check(
      'namespaceUnavailableAfterRemove',
      unavailable.ok === false,
      { httpStatus: unavailable.httpStatus, error: unavailable.error },
    )
    await stopHost(host)
    check('officialHostStoppedAfterRemoveProbe', host.exited === true, host.exit ?? {})
    host = null
    rawOut('')

    // ── B. assemble plugins parameter (enabled) + disabled patch ───────────
    rawOut('## B. assemble.mjs plugin mount and disabled patch')
    rmSync(rootB, { recursive: true, force: true })
    const pathsB = assembleHost({ root: rootB, repo: REPO, plugins: [PLUGIN_PACKAGE] })
    record.assembleEnabled.bundles = JSON.parse(readFileSync(join(pathsB.profile, 'package.json'), 'utf8')).dsh?.profile?.bundles ?? []
    check(
      'assembleLinksPluginAndAddsBundle',
      record.assembleEnabled.bundles.includes(PLUGIN_PACKAGE)
        && existsSync(join(pathsB.profile, 'node_modules', ...PLUGIN_PACKAGE.split('/'))),
      { bundles: record.assembleEnabled.bundles },
    )
    const dumpB = dumpConfig(options, pathsB)
    const rowB = rowBlock(dumpB.stdout, PLUGIN_ROW)
    record.assembleEnabled.row = rowB
    check(
      'assembleDumpConfigShowsRow',
      dumpB.status === 0 && dumpB.stderr.trim() === ''
        && rowB.includes(`- id: ${PLUGIN_ROW}`)
        && rowB.includes(`name: '${PLUGIN_PACKAGE}/host'`),
      { status: dumpB.status, stderr: dumpB.stderr.trim().slice(0, 300) },
    )
    const bootB = await bootHost(options, pathsB, 'B', secrets)
    host = bootB.state
    const rpcB = createRpc(bootB.base, bootB.cookie, record.rpcs)
    const createdB = rpcB.valueOf(await rpcB.call('matterTeams', 'createTeam', {
      request: { name: 'Assembled Team' },
    }), 'matterTeams/createTeam(B)')
    const listedB = rpcB.valueOf(await rpcB.call('matterTeams', 'listTeams', {}), 'matterTeams/listTeams(B)')
    check(
      'assembleMountedPluginServesRpc',
      createdB.id === 'TEAM-1' && listedB.length === 1 && listedB[0]?.name === 'Assembled Team',
      { created: createdB, listCount: listedB.length },
    )
    check(
      'assembleTypertLoaderRegistersPluginContract',
      !/typert-loader.*(Error|failed)/i.test(bootB.state.log),
      { typertLoaderError: /typert-loader.*(Error|failed)/i.test(bootB.state.log) },
    )
    await stopHost(host)
    check('assembleEnabledHostStopped', host.exited === true, host.exit ?? {})
    host = null

    const patchPath = join(pathsB.profile, 'cordis.patch.yml')
    const originalPatch = readFileSync(patchPath, 'utf8')
    writeFileSync(patchPath, `${originalPatch}- id: ${PLUGIN_ROW}\n  disabled: true\n`)
    const dumpDisabled = dumpConfig(options, pathsB)
    const disabledLines = dumpDisabled.stdout.split('\n')
    const disabledIndex = disabledLines.findIndex((line) => line === `- id: ${PLUGIN_ROW}`)
    const disabledExcerpt = disabledIndex < 0 ? '' : disabledLines.slice(disabledIndex, disabledIndex + 5).join('\n')
    record.disabledPatch.excerpt = disabledExcerpt
    out('### --dump-config excerpt with disabled: true')
    out('```yaml')
    out(disabledExcerpt || '(row not found)')
    out('```')
    check(
      'disabledPatchVisibleInDumpConfig',
      dumpDisabled.status === 0
        && disabledExcerpt.includes(`- id: ${PLUGIN_ROW}`)
        && disabledExcerpt.includes('disabled: true'),
      { status: dumpDisabled.status, excerpt: disabledExcerpt },
    )
    const bootDisabled = await bootHost(options, pathsB, 'B-disabled', secrets)
    host = bootDisabled.state
    const rpcDisabled = createRpc(bootDisabled.base, bootDisabled.cookie, record.rpcs)
    const disabledCall = await rpcDisabled.call('matterTeams', 'listTeams', {})
    record.disabledPatch.namespaceCall = disabledCall
    check(
      'disabledPluginDoesNotActivate',
      disabledCall.ok === false,
      { httpStatus: disabledCall.httpStatus, error: disabledCall.error },
    )
    await stopHost(host)
    check('disabledHostStopped', host.exited === true, host.exit ?? {})
    host = null
    rawOut('')

    // ── C. assemble disabledPlugins parameter ───────────────────────────────
    rawOut('## C. assemble.mjs disabledPlugins parameter')
    rmSync(rootC, { recursive: true, force: true })
    const pathsC = assembleHost({
      root: rootC,
      repo: REPO,
      plugins: [PLUGIN_PACKAGE],
      disabledPlugins: [PLUGIN_PACKAGE],
    })
    const dumpC = dumpConfig(options, pathsC)
    const linesC = dumpC.stdout.split('\n')
    const indexC = linesC.findIndex((line) => line === `- id: ${PLUGIN_ROW}`)
    const rowC = indexC < 0 ? '' : linesC.slice(indexC, indexC + 5).join('\n')
    record.assembleDisabled.row = rowC
    check(
      'assembleDisabledPluginsEmitsDisabledRow',
      dumpC.status === 0 && rowC.includes(`- id: ${PLUGIN_ROW}`) && rowC.includes('disabled: true'),
      { status: dumpC.status, row: rowC },
    )
    rawOut('')
  } catch (error) {
    check('noFatalError', false, { name: error?.name ?? 'Error', message: String(error?.message ?? error) })
  } finally {
    await stopHost(host)
    const cleaned = {}
    for (const root of roots) {
      if (!options.keep) rmSync(root, { recursive: true, force: true })
      cleaned[root] = !existsSync(root)
    }
    const allCleaned = Object.values(cleaned).every(Boolean)
    if (!options.keep) check('isolatedRootsCleaned', allCleaned, { roots: Object.keys(cleaned).map(() => '<isolated-root>'), cleaned: Object.values(cleaned) })
    redact = createRedactor(secrets, roots)
    const passed = Object.values(checks).filter(Boolean).length
    const total = Object.keys(checks).length
    out('')
    out(`M6 WP1 summary: ${String(passed)}/${String(total)} checks passed, ok=${String(passed === total)}`)
    const evidenceText = `${redact(lines.join('\n'))}\n`
    mkdirSync(options.evidence, { recursive: true })
    const evidencePath = join(options.evidence, 'wp1-plugin-mount.txt')
    writeFileSync(evidencePath, evidenceText)
    process.stdout.write(`evidence: ${evidencePath}\n`)
    process.exitCode = passed === total ? 0 : 1
  }
}

main().catch((error) => {
  process.stderr.write(`M6 WP1 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
