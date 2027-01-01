/**
 * M6 WP6: isolated-host mount/unmount comparison verification.
 *
 * Assembles a disposable HOME / DSH_HOME / profile m6 with the kernel host
 * plugins (item, bot, external controllers), then mounts and removes the five
 * M6 plugin packages only through the official offline DSH channel
 * (`dsh plugin --profile m6 add --offline link:<repo>/packages/plugins/<pkg>`
 * and `remove @matter/plugin-<pkg>`). Each stage restarts the host so the
 * in-memory stores start empty, runs the same normalized kernel scenario A,
 * and compares the fingerprint field by field against the phase-0 baseline.
 *
 * Plugin scenarios B–G run while all five plugins are mounted: teams, member
 * access through the real Gateway, comments with derived actors, decision
 * notifications through the read-only watcher (including a dedicated mount
 * scan profile seeded by a verification-only fixture bundle), the loopback
 * integration example, and M5 callback compatibility. Phase 2 removes the
 * plugins one by one; a separate profile verifies a `disabled: true` patch;
 * phase 3 verifies the profile and kernel return to the baseline.
 *
 * Usage: node default-workspace/verification/M6/run-m6.mjs
 *   [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--keep]
 *   [--remove-order notifications,comments,access,team,integration]
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import {
  assembleHost,
  isolatedEnv,
  pluginDirOf,
  pluginRowId,
} from '../../../packages/api/item-controller/scripts/m2a-host/assemble.mjs'
import { startFakeIntegrationSystem } from './fixtures/fake-integration-system.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..')
const SEED_PLUGIN_DIR = join(SCRIPTS_DIR, 'fixtures', 'seed-open-decision-plugin')
const SEED_PLUGIN_PACKAGE = '@matter-verification/seed-open-decision'
const SEED_ROW_ID = 'matter-verification-seed-open-decision'
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm6-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const PROFILE_NAME = 'm6'
const STARTUP_TIMEOUT_MS = 90_000
const POLL_WAIT_MS = 500
const NOTIFICATION_WAIT_TIMEOUT_MS = 5_000
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const MEMBER_TOKEN_PATTERN = /mat_[A-Za-z0-9_-]{43}/
const RECEIPT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const CALLBACK_PATH = '/api/matterExternal/callback'
const ACTOR = 'user:owner'
const EXTERNAL_ACTOR_PREFIX = 'external:'
const REMOVE_ORDER_DEFAULT = ['notifications', 'comments', 'access', 'team', 'integration']
const PLUGIN_NAMES_ADD_ORDER = ['team', 'access', 'comments', 'notifications', 'integration']
const BUILTIN_CAPABILITY_IDS = [
  'children', 'cycle', 'phase', 'milestone', 'acceptance', 'progress',
  'decision', 'document', 'dependency', 'geo', 'schedule', 'assignment',
]
const KERNEL_SURFACE = {
  matterItems: ['get', 'list', 'create', 'update', 'attach', 'detach', 'setFields', 'answer', 'events', 'derive', 'capabilities'],
  matterBots: ['createBot', 'getBot', 'listBots', 'assign', 'dispatch', 'getRun', 'listRuns', 'events'],
  matterExternal: ['createExecutor', 'getExecutor', 'listExecutors', 'dispatch', 'getTask', 'listTasks', 'events'],
}
const TIMESTAMP_KEYS = new Set([
  'at', 'createdAt', 'updatedAt', 'lastSyncedAt', 'deadlineAt',
  'startedAt', 'finishedAt', 'ackAt', 'revokedAt',
])
const SECRET_KEY_NAMES = new Set(['token', 'receiptToken', 'tokenHash', 'hash', 'cookie', 'authorization'])

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
const pluginPackage = (name) => `@matter/plugin-${name}`
const pluginPackages = (names) => names.map(pluginPackage)

/** Parse optional CLI flags. */
function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    dsh: process.env.M2A_DSH_BIN ?? DEFAULT_DSH,
    evidence: DEFAULT_EVIDENCE,
    keep: false,
    removeOrder: [...REMOVE_ORDER_DEFAULT],
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1] !== undefined) options.root = resolve(argv[++i])
    else if (arg === '--dsh' && argv[i + 1] !== undefined) options.dsh = argv[++i]
    else if (arg === '--evidence' && argv[i + 1] !== undefined) options.evidence = resolve(argv[++i])
    else if (arg === '--keep') options.keep = true
    else if (arg === '--remove-order' && argv[i + 1] !== undefined) {
      options.removeOrder = argv[++i].split(',').map((entry) => entry.trim()).filter((entry) => entry !== '')
      const valid = new Set(REMOVE_ORDER_DEFAULT)
      if (options.removeOrder.length !== REMOVE_ORDER_DEFAULT.length || options.removeOrder.some((entry) => !valid.has(entry))) {
        throw new Error(`invalid --remove-order: ${options.removeOrder.join(',')}`)
      }
    } else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

/** Add one secret to the redaction set. */
function addSecret(secrets, value) {
  if (typeof value === 'string' && value.length >= 6 && !secrets.includes(value)) secrets.push(value)
}

/** Build the text redactor over the current secret and root lists. */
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
      .replace(/mat_[A-Za-z0-9_-]{43}/g, '<member-token>')
      .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>')
  }
}

/** Normalize one primitive string for the kernel fingerprint. */
function normalizeString(text, roots) {
  let out = text
  for (const root of roots) {
    if (typeof root === 'string' && root.length > 1) out = out.split(root).join('<isolated-root>')
  }
  return out
    .replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:<port>')
    .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>')
    .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/g, 'Bearer <redacted>')
    .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
    .replace(/mat_[A-Za-z0-9_-]{43}/g, '<member-token>')
}

/** Recursively drop timestamps/secrets and sort keys for a stable fingerprint. */
function normalizeValue(value, roots) {
  if (Array.isArray(value)) return value.map((entry) => normalizeValue(entry, roots))
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (TIMESTAMP_KEYS.has(key) || SECRET_KEY_NAMES.has(key)) continue
      const entry = value[key]
      if (entry === undefined) continue
      out[key] = normalizeValue(entry, roots)
    }
    return out
  }
  if (typeof value === 'string') return normalizeString(value, roots)
  return value
}

/** Canonical JSON with sorted keys. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** SHA-256 hex digest of a canonical fingerprint. */
function digestOf(fingerprint) {
  return createHash('sha256').update(canonicalJson(fingerprint)).digest('hex')
}

/** Truncate a text snippet for evidence. */
function truncate(text, max = 600) {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/** Collect the first differing paths between two normalized values. */
function diffValues(expected, actual, path = '$', out = []) {
  if (out.length >= 25) return out
  if (canonicalJson(expected) === canonicalJson(actual)) return out
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) {
      out.push({ path: `${path}.length`, expected: expected.length, actual: actual.length })
    }
    const length = Math.min(expected.length, actual.length)
    for (let index = 0; index < length; index += 1) diffValues(expected[index], actual[index], `${path}[${String(index)}]`, out)
    return out
  }
  if (expected !== null && actual !== null && typeof expected === 'object' && typeof actual === 'object') {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()
    for (const key of keys) {
      if (!(key in expected)) {
        out.push({ path: `${path}.${key}`, expected: '<missing>', actual: truncate(canonicalJson(actual[key]), 200) })
      } else if (!(key in actual)) {
        out.push({ path: `${path}.${key}`, expected: truncate(canonicalJson(expected[key]), 200), actual: '<missing>' })
      } else {
        diffValues(expected[key], actual[key], `${path}.${key}`, out)
      }
      if (out.length >= 25) break
    }
    return out
  }
  out.push({
    path,
    expected: truncate(canonicalJson(expected), 200),
    actual: truncate(canonicalJson(actual), 200),
  })
  return out
}

/** Deep-redact secrets inside JSON evidence values. */
function redactDeep(value, redact) {
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry, redact))
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value)) {
      if (SECRET_KEY_NAMES.has(key)) {
        out[key] = '<redacted>'
        continue
      }
      out[key] = redactDeep(value[key], redact)
    }
    return out
  }
  if (typeof value === 'string') return redact(value)
  return value
}

/** Whether an event sequence is strictly ascending. */
function isAscending(values) {
  return values.every((value, index) => index === 0 || value > values[index - 1])
}

/** Run the DSH CLI with isolated HOME / DSH_HOME. */
function runDsh(options, args, paths) {
  return spawnSync(options.dsh, args, {
    env: isolatedEnv(paths),
    cwd: paths.workspace,
    encoding: 'utf8',
    timeout: 120_000,
  })
}

/** Read the profile manifest. */
function readProfileManifest(paths) {
  return JSON.parse(readFileSync(join(paths.profile, 'package.json'), 'utf8'))
}

/** Dump the effective composed config for the isolated profile. */
function dumpConfig(options, paths) {
  const result = runDsh(options, ['--profile', PROFILE_NAME, '--dump-config'], paths)
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

/** Extract one row block from a dump-config output. */
function rowBlock(dumpText, rowId) {
  const lines = dumpText.split('\n')
  const index = lines.findIndex((line) => line === `- id: ${rowId}`)
  if (index < 0) return ''
  const block = [lines[index]]
  for (let cursor = index + 1; cursor < lines.length && cursor < index + 20; cursor += 1) {
    const line = lines[cursor]
    if (line.startsWith('- ') || line.startsWith('# ==')) break
    block.push(line)
  }
  return block.join('\n')
}

/** Extract every plugin row block keyed by row id. */
function pluginRowsOf(dumpText, rowIds) {
  const out = {}
  for (const rowId of rowIds) out[rowId] = rowBlock(dumpText, rowId)
  return out
}

/** Normalize a dump-config text for profile equivalence comparison. */
function normalizeDumpText(text, roots) {
  let out = String(text ?? '')
  for (const root of roots) {
    if (typeof root === 'string' && root.length > 1) out = out.split(root).join('<isolated-root>')
  }
  return out.replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>').replace(/\r\n/g, '\n').trimEnd()
}

/** Snapshot profile files relevant to mount/unmount equivalence. */
function profileSnapshot(paths) {
  const manifest = readProfileManifest(paths)
  const nodeModulesMatter = existsSync(join(paths.profile, 'node_modules', '@matter'))
    ? readdirSync(join(paths.profile, 'node_modules', '@matter')).sort()
    : []
  return {
    dependencies: Object.keys(manifest.dependencies ?? {}).sort(),
    bundles: [...(manifest.dsh?.profile?.bundles ?? [])],
    patch: readFileSync(join(paths.profile, 'cordis.patch.yml'), 'utf8'),
    nodeModulesMatter,
  }
}

/** Count occurrences of a needle in text. */
function countOccurrences(text, needle) {
  if (typeof needle !== 'string' || needle.length === 0) return 0
  let count = 0
  let index = text.indexOf(needle)
  while (index !== -1) {
    count += 1
    index = text.indexOf(needle, index + needle.length)
  }
  return count
}

/** Scan evidence text for secrets, credentials, ports, and isolated roots. */
function scanForLeaks(text, secrets, roots) {
  const leaks = []
  for (const secret of secrets) {
    const occurrences = countOccurrences(text, secret)
    if (occurrences > 0) leaks.push({ pattern: 'known-secret', occurrences })
  }
  const patterns = [
    ['member-token', /mat_[A-Za-z0-9_-]{43}/g],
    ['bearer', /Bearer\s+(?!<redacted>)[A-Za-z0-9._~+\/=-]+/g],
    ['cookie', /dsh-auth-(?!<redacted>)[^=\s;]+=[^\s;]+/g],
    ['port', /127\.0\.0\.1:\d+/g],
  ]
  for (const [name, pattern] of patterns) {
    const matches = text.match(pattern)
    if (matches !== null && matches.length > 0) leaks.push({ pattern: name, occurrences: matches.length })
  }
  for (const root of roots) {
    if (typeof root !== 'string' || root.length <= 1) continue
    const occurrences = countOccurrences(text, root)
    if (occurrences > 0) leaks.push({ pattern: 'isolated-root', occurrences })
  }
  return leaks
}

/** RPC helper for the DSH Web Gateway. */
function createRpc(base, auth, log, tag) {
  let counter = 0
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `${tag}-${String(counter)}`
    const response = await fetch(`${base}/api/${namespace}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, ...auth },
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
    } catch (_error) {
      json = { parseError: text }
    }
    const result = json?.result ?? null
    const entry = {
      namespace,
      method,
      rpcId,
      httpStatus: response.status,
      ok: result?.ok === true,
      ...(result?.ok === true ? { value: result.value } : { error: result?.error ?? json }),
    }
    if (log !== null) {
      log.push({
        tag,
        method: `${namespace}/${method}`,
        httpStatus: response.status,
        ok: entry.ok,
        ...(entry.ok ? {} : { code: entry.error?.code ?? null }),
      })
    }
    return entry
  }
  const valueOf = (entry, label) => {
    if (entry.ok !== true) {
      throw new Error(`RPC ${label} failed: ${JSON.stringify(entry.error ?? entry)}`)
    }
    return entry.value
  }
  return { call, valueOf }
}

/** Issue one direct HTTP receipt callback with no DSH cookie. */
async function postCallback(base, token, body) {
  const headers = { 'content-type': 'application/json' }
  if (token !== null && token !== undefined) headers.authorization = `Bearer ${token}`
  const response = await fetch(`${base}${CALLBACK_PATH}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch (_error) {
    json = null
  }
  const error = json !== null && typeof json === 'object' && typeof json.code === 'string'
    ? { code: json.code, message: json.message, details: json.details }
    : (response.ok ? undefined : { parseError: text })
  return {
    status: response.status,
    httpStatus: response.status,
    ok: response.ok === true,
    ...(error === undefined ? {} : { error }),
    cacheControl: response.headers.get('cache-control'),
    allow: response.headers.get('allow'),
    json,
    text,
  }
}

/** Stop one booted host child and wait for exit. */
async function stopHost(state) {
  if (state === null || state === undefined) return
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

/** Boot the real DSH host on the isolated profile and exchange the launch token. */
async function bootHost(options, paths, label, secrets, hostLogs) {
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
  hostLogs.push({ label, state })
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
  addSecret(secrets, launched.token)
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
    addSecret(secrets, pair)
    const index = pair.indexOf('=')
    if (index >= 0) addSecret(secrets, pair.slice(index + 1))
  }
  if (cookie.length > 0) addSecret(secrets, cookie)
  return {
    base,
    cookie,
    startupMs,
    connectStatus: connect.status,
    setCookieCount: setCookies.length,
    state,
  }
}

/** Mount one plugin through the official offline add channel. */
function mountPlugin(options, paths, pkg, phase, check) {
  const result = runDsh(options, ['plugin', '--profile', PROFILE_NAME, 'add', '--offline', `link:${pluginDirOf(REPO, pkg)}`], paths)
  const manifest = readProfileManifest(paths)
  const dependency = manifest.dependencies?.[pkg]
  const bundles = manifest.dsh?.profile?.bundles ?? []
  const linked = existsSync(join(paths.profile, 'node_modules', ...pkg.split('/')))
  check(phase, `add_${pkg}_RegistersProfile`, result.status === 0
    && typeof dependency === 'string' && dependency.startsWith('link:')
    && bundles.includes(pkg) && linked, {
    status: result.status,
    stderrTail: truncate((result.stderr ?? '').slice(-300), 300),
    bundles,
  })
  return result
}

/** Remove one plugin through the official offline-safe remove channel. */
function removePlugin(options, paths, pkg, phase, check) {
  // pnpm 10.34.9 rejects --offline on remove; removal only touches profile files.
  const result = runDsh(options, ['plugin', '--profile', PROFILE_NAME, 'remove', pkg], paths)
  const manifest = readProfileManifest(paths)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  const cleared = result.status === 0
    && !Object.hasOwn(manifest.dependencies ?? {}, pkg)
    && !bundles.includes(pkg)
    && !existsSync(join(paths.profile, 'node_modules', ...pkg.split('/')))
  check(phase, `remove_${pkg}_ClearsProfile`, cleared, {
    status: result.status,
    stderrTail: truncate((result.stderr ?? '').slice(-300), 300),
    bundles,
  })
  return result
}

/** Plain error-code extraction from an RPC entry or HTTP callback result. */
function errorCodeOf(entry) {
  return entry.error?.code ?? entry.json?.code ?? null
}

/** Poll notifications until a predicate holds or the timeout elapses. */
async function waitForNotifications(listNotifications, predicate, timeoutMs = NOTIFICATION_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  let last = { notifications: [] }
  for (;;) {
    last = await listNotifications()
    if (predicate(last.notifications ?? [])) return last
    if (Date.now() > deadline) return last
    await sleep(100)
  }
}

/** Run the fixed kernel scenario A and return its normalized fingerprint. */
async function runKernelScenarioA({ phase, boot, check, secrets, rpcLog, normalize }) {
  const owner = createRpc(boot.base, { cookie: boot.cookie }, rpcLog, `${phase}-owner`)
  const v = (entry, label) => owner.valueOf(entry, label)
  const errors = []
  const surface = []
  const expectError = async (name, entry, expectedCode) => {
    const code = entry.ok === true ? 'ok' : errorCodeOf(entry)
    const observed = { probe: name, ok: entry.ok === true, code, httpStatus: entry.httpStatus ?? entry.status ?? null }
    errors.push(observed)
    check(phase, name, entry.ok === false && (expectedCode === undefined || code === expectedCode), observed)
    return entry
  }

  // ── capabilities ──────────────────────────────────────────────────────────
  const capabilities = v(await owner.call('matterItems', 'capabilities', {}), 'matterItems/capabilities')
  check(phase, 'capabilities12AndOrder', capabilities.length === 12
    && isDeepStrictEqual(capabilities.map((entry) => entry.id), BUILTIN_CAPABILITY_IDS)
    && capabilities.every((entry) => entry.version === 1), {
    count: capabilities.length,
    ids: capabilities.map((entry) => entry.id),
  })

  // ── Item create / attach / update / setFields / detach / derive / list / get / events
  const rootItem = v(await owner.call('matterItems', 'create', {
    request: { title: 'M6 kernel scenario A root', capabilities: [] },
  }), 'matterItems/create(root)')
  check(phase, 'itemCreate', rootItem.id === 'ITM-1'
    && rootItem.title === 'M6 kernel scenario A root'
    && rootItem.status === 'open'
    && rootItem.rev === 1
    && rootItem.parentId === null
    && isDeepStrictEqual(rootItem.capabilities, [])
    && isDeepStrictEqual(rootItem.fields, {}), {
    id: rootItem.id, status: rootItem.status, rev: rootItem.rev,
  })
  const childItem = v(await owner.call('matterItems', 'create', {
    request: { title: 'M6 kernel scenario A child', parentId: 'ITM-1' },
  }), 'matterItems/create(child)')
  check(phase, 'itemCreateChild', childItem.id === 'ITM-2' && childItem.parentId === 'ITM-1', {
    id: childItem.id, parentId: childItem.parentId,
  })
  const attachedChildren = v(await owner.call('matterItems', 'attach', {
    id: 'ITM-1', capabilityId: 'children', request: {},
  }), 'matterItems/attach(children)')
  const attachedProgress = v(await owner.call('matterItems', 'attach', {
    id: 'ITM-1', capabilityId: 'progress', request: { values: {} },
  }), 'matterItems/attach(progress)')
  check(phase, 'itemAttachCapabilities', isDeepStrictEqual(attachedChildren.capabilities, ['children'])
    && isDeepStrictEqual(attachedProgress.capabilities, ['children', 'progress']), {
    capabilities: attachedProgress.capabilities,
  })
  const attachedGeo = v(await owner.call('matterItems', 'attach', {
    id: 'ITM-1', capabilityId: 'geo', request: { values: { lat: 31.23, lng: 121.47, label: 'M6 Shanghai' } },
  }), 'matterItems/attach(geo)')
  const attachedAcceptance = v(await owner.call('matterItems', 'attach', {
    id: 'ITM-1', capabilityId: 'acceptance', request: { values: { criteria: ['deliverable', 'summary'] } },
  }), 'matterItems/attach(acceptance)')
  check(phase, 'itemAttachFieldsValidated', attachedGeo.fields.geo?.lat === 31.23
    && attachedGeo.fields.geo?.label === 'M6 Shanghai'
    && isDeepStrictEqual(attachedAcceptance.fields.acceptance?.criteria, ['deliverable', 'summary']), {
    geo: attachedGeo.fields.geo,
  })
  const childInProgress = v(await owner.call('matterItems', 'update', {
    id: 'ITM-2', request: { status: 'in_progress' },
  }), 'matterItems/update(child in_progress)')
  const childDone = v(await owner.call('matterItems', 'update', {
    id: 'ITM-2', request: { status: 'done' },
  }), 'matterItems/update(child done)')
  check(phase, 'itemUpdateStatusLifecycle', childInProgress.status === 'in_progress'
    && childInProgress.rev === 2
    && childDone.status === 'done'
    && childDone.rev === 3, {
    statuses: [childInProgress.status, childDone.status],
    revs: [childInProgress.rev, childDone.rev],
  })
  const derivedFinal = v(await owner.call('matterItems', 'derive', {
    id: 'ITM-1', capabilityId: 'progress',
  }), 'matterItems/derive(progress)')
  check(phase, 'itemDeriveProgress', isDeepStrictEqual(derivedFinal, { done: 1, total: 1, ratio: 1 }), derivedFinal)
  const setFieldsGeo = v(await owner.call('matterItems', 'setFields', {
    id: 'ITM-1', capabilityId: 'geo', request: { values: { label: 'M6 Pudong' } },
  }), 'matterItems/setFields(geo)')
  check(phase, 'itemSetFieldsMergesValues', setFieldsGeo.fields.geo?.lat === 31.23
    && setFieldsGeo.fields.geo?.lng === 121.47
    && setFieldsGeo.fields.geo?.label === 'M6 Pudong', setFieldsGeo.fields.geo)
  const detachedAcceptance = v(await owner.call('matterItems', 'detach', {
    id: 'ITM-1', capabilityId: 'acceptance', request: {},
  }), 'matterItems/detach(acceptance)')
  check(phase, 'itemDetachCapability', attachedAcceptance.capabilities.includes('acceptance')
    && !detachedAcceptance.capabilities.includes('acceptance')
    && !('acceptance' in detachedAcceptance.fields), {
    capabilities: detachedAcceptance.capabilities,
  })
  const itemView = v(await owner.call('matterItems', 'get', {
    id: 'ITM-1', options: { include: ['progress'] },
  }), 'matterItems/get(ITM-1 include progress)')
  check(phase, 'itemGetWithDerived', itemView?.id === 'ITM-1'
    && isDeepStrictEqual(itemView?.derived?.progress, derivedFinal)
    && itemView?.fields?.geo?.label === 'M6 Pudong', {
    derived: itemView?.derived,
  })
  const listByCapability = v(await owner.call('matterItems', 'list', {
    query: { capability: 'children', orderBy: [{ path: 'id', dir: 'asc' }] },
  }), 'matterItems/list(children)')
  const listAllInitial = v(await owner.call('matterItems', 'list', {
    query: { orderBy: [{ path: 'id', dir: 'asc' }] },
  }), 'matterItems/list(all)')
  check(phase, 'itemListQueryAndOrder', isDeepStrictEqual(listByCapability.items.map((item) => item.id), ['ITM-1'])
    && isDeepStrictEqual(listAllInitial.items.map((item) => item.id), ['ITM-1', 'ITM-2']), {
    byCapability: listByCapability.items.map((item) => item.id),
    all: listAllInitial.items.map((item) => item.id),
  })
  const pagedSeqs = []
  let pagedPage = v(await owner.call('matterItems', 'events', {
    request: { itemId: 'ITM-1', limit: 2 },
  }), 'matterItems/events(page1)')
  let pagedSince = pagedPage.next
  pagedSeqs.push(...pagedPage.events.map((event) => event.seq))
  let pageGuard = 0
  while (pagedSince !== undefined && pageGuard < 20) {
    pageGuard += 1
    pagedPage = v(await owner.call('matterItems', 'events', {
      request: { itemId: 'ITM-1', since: pagedSince, limit: 2 },
    }), 'matterItems/events(pageN)')
    pagedSeqs.push(...pagedPage.events.map((event) => event.seq))
    pagedSince = pagedPage.next
  }
  check(phase, 'itemEventsPaginateWithoutGapsOrDuplicates', pagedSeqs.length >= 5
    && isAscending(pagedSeqs)
    && new Set(pagedSeqs).size === pagedSeqs.length, { seqs: pagedSeqs, pages: pageGuard + 1 })

  // ── Item kernel error probes ──────────────────────────────────────────────
  const missingGet = v(await owner.call('matterItems', 'get', { id: 'ITM-404' }), 'matterItems/get(ITM-404)')
  check(phase, 'itemGetMissingReturnsNull', missingGet === null, { value: missingGet })
  await expectError('itemError_updateMissing', await owner.call('matterItems', 'update', {
    id: 'ITM-404', request: { title: 'Missing' },
  }), 'item/not-found')
  await expectError('itemError_conflictExpectedRev', await owner.call('matterItems', 'update', {
    id: 'ITM-1', request: { title: 'Conflict', expectedRev: 999 },
  }), 'item/conflict')
  await expectError('itemError_transitionInvalid', await owner.call('matterItems', 'update', {
    id: 'ITM-1', request: { status: 'done' },
  }), 'item/transition-invalid')
  await expectError('itemError_cycle', await owner.call('matterItems', 'update', {
    id: 'ITM-1', request: { parentId: 'ITM-2' },
  }), 'item/cycle')
  await expectError('itemError_parentNotFound', await owner.call('matterItems', 'create', {
    request: { title: 'M6 orphan', parentId: 'ITM-404' },
  }), 'item/parent-not-found')
  await expectError('itemError_invalidTitle', await owner.call('matterItems', 'create', {
    request: { title: '   ' },
  }), 'item/invalid')
  await expectError('itemError_fieldUnknown', await owner.call('matterItems', 'setFields', {
    id: 'ITM-1', capabilityId: 'children', request: { values: { bogus: 1 } },
  }), 'item/field-unknown')
  await expectError('itemError_fieldInvalid', await owner.call('matterItems', 'setFields', {
    id: 'ITM-1', capabilityId: 'geo', request: { values: { lat: 999 } },
  }), 'item/field-invalid')
  await expectError('itemError_capabilityUnknown', await owner.call('matterItems', 'attach', {
    id: 'ITM-1', capabilityId: 'bogus', request: {},
  }), 'capability/unknown')
  await expectError('itemError_capabilityAlreadyAttached', await owner.call('matterItems', 'attach', {
    id: 'ITM-1', capabilityId: 'children', request: {},
  }), 'capability/already-attached')
  await expectError('itemError_capabilityDependencyMissing', await owner.call('matterItems', 'attach', {
    id: 'ITM-2', capabilityId: 'progress', request: {},
  }), 'capability/dependency-missing')
  await expectError('itemError_capabilityNotAttached', await owner.call('matterItems', 'detach', {
    id: 'ITM-1', capabilityId: 'document', request: {},
  }), 'capability/not-attached')
  await expectError('itemError_capabilityInUse', await owner.call('matterItems', 'detach', {
    id: 'ITM-1', capabilityId: 'children', request: {},
  }), 'capability/in-use')
  await expectError('itemError_capabilityNoDerive', await owner.call('matterItems', 'derive', {
    id: 'ITM-1', capabilityId: 'geo',
  }), 'capability/no-derive')

  // ── Decision queue / answer ───────────────────────────────────────────────
  const decisionItem = v(await owner.call('matterItems', 'create', {
    request: {
      title: 'M6 kernel scenario A decision',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'decision',
          state: 'open',
          prompt: 'Approve the M6 baseline?',
          options: ['yes', 'no'],
          recommended: 'yes',
          sessionId: 'ses-m6-kernel',
        },
      },
    },
  }), 'matterItems/create(decision)')
  check(phase, 'decisionCreateOpen', decisionItem.id === 'ITM-3'
    && decisionItem.fields.decision?.state === 'open'
    && decisionItem.fields.decision?.kind === 'decision'
    && isDeepStrictEqual(decisionItem.fields.decision?.options, ['yes', 'no'])
    && decisionItem.fields.decision?.recommended === 'yes'
    && decisionItem.fields.decision?.sessionId === 'ses-m6-kernel', {
    id: decisionItem.id, decision: decisionItem.fields.decision,
  })
  const openQueueBefore = v(await owner.call('matterItems', 'list', {
    query: {
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      orderBy: [{ path: 'id', dir: 'asc' }],
    },
  }), 'matterItems/list(open decisions)')
  check(phase, 'decisionOpenQueueShowsDecision', isDeepStrictEqual(openQueueBefore.items.map((item) => item.id), ['ITM-3']), {
    ids: openQueueBefore.items.map((item) => item.id),
  })
  await expectError('decisionError_invalidOption', await owner.call('matterItems', 'answer', {
    itemId: 'ITM-3', request: { answer: 'maybe' },
  }), 'item/field-invalid')
  await expectError('decisionError_notDecisionItem', await owner.call('matterItems', 'answer', {
    itemId: 'ITM-1', request: { answer: 'yes' },
  }), 'capability/not-attached')
  await expectError('decisionError_missingItem', await owner.call('matterItems', 'answer', {
    itemId: 'ITM-404', request: { answer: 'yes' },
  }), 'item/not-found')
  const answeredDecision = v(await owner.call('matterItems', 'answer', {
    itemId: 'ITM-3', request: { answer: 'yes' },
  }), 'matterItems/answer(ITM-3)')
  check(phase, 'decisionAnswerUpdatesState', answeredDecision.fields.decision?.state === 'answered'
    && answeredDecision.fields.decision?.answer === 'yes'
    && answeredDecision.rev === 2, {
    rev: answeredDecision.rev, decision: answeredDecision.fields.decision,
  })
  const openQueueAfter = v(await owner.call('matterItems', 'list', {
    query: {
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      orderBy: [{ path: 'id', dir: 'asc' }],
    },
  }), 'matterItems/list(open decisions after answer)')
  const historyQueueAfter = v(await owner.call('matterItems', 'list', {
    query: {
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'answered' }],
      orderBy: [{ path: 'id', dir: 'asc' }],
    },
  }), 'matterItems/list(answered decisions)')
  check(phase, 'decisionQueuesMoveToHistory', openQueueAfter.items.length === 0
    && isDeepStrictEqual(historyQueueAfter.items.map((item) => item.id), ['ITM-3'])
    && historyQueueAfter.items[0]?.fields.decision?.answer === 'yes', {
    open: openQueueAfter.items.map((item) => item.id),
    history: historyQueueAfter.items.map((item) => ({ id: item.id, answer: item.fields.decision?.answer })),
  })
  await expectError('decisionError_answerTwice', await owner.call('matterItems', 'answer', {
    itemId: 'ITM-3', request: { answer: 'yes' },
  }), 'item/invalid')

  // ── Bot create / assign ───────────────────────────────────────────────────
  const bot = v(await owner.call('matterBots', 'createBot', {
    request: { name: 'M6 kernel bot', description: 'M6 baseline bot', folder: 'm6-kernel-bot' },
  }), 'matterBots/createBot')
  check(phase, 'botCreate', bot.id === 'BOT-1'
    && bot.name === 'M6 kernel bot'
    && bot.description === 'M6 baseline bot'
    && bot.owner === ACTOR
    && bot.folder === 'm6-kernel-bot'
    && bot.preset === 'default', {
    id: bot.id, owner: bot.owner, folder: bot.folder, preset: bot.preset,
  })
  const gotBot = v(await owner.call('matterBots', 'getBot', { botId: 'BOT-1' }), 'matterBots/getBot')
  const botsList = v(await owner.call('matterBots', 'listBots', {}), 'matterBots/listBots')
  check(phase, 'botGetAndList', gotBot?.id === 'BOT-1'
    && isDeepStrictEqual(botsList.map((entry) => entry.id), ['BOT-1']), {
    ids: botsList.map((entry) => entry.id),
  })
  const assignedItem = v(await owner.call('matterItems', 'create', {
    request: { title: 'M6 kernel scenario A assigned item', capabilities: [] },
  }), 'matterItems/create(assigned)')
  check(phase, 'botAssignedItemCreated', assignedItem.id === 'ITM-4', { id: assignedItem.id })
  const assigned = v(await owner.call('matterBots', 'assign', {
    itemId: 'ITM-4', request: { botId: 'BOT-1' },
  }), 'matterBots/assign')
  check(phase, 'botAssignSetsAssignmentCapability', isDeepStrictEqual(assigned.capabilities, ['assignment'])
    && assigned.fields.assignment?.assignee === 'BOT-1', {
    capabilities: assigned.capabilities, assignment: assigned.fields.assignment,
  })
  await expectError('botError_assignUnknownBot', await owner.call('matterBots', 'assign', {
    itemId: 'ITM-4', request: { botId: 'BOT-404' },
  }), 'bot/not-found')
  await expectError('botError_duplicateFolder', await owner.call('matterBots', 'createBot', {
    request: { name: 'M6 kernel bot duplicate', folder: 'm6-kernel-bot' },
  }), 'bot/conflict')
  await expectError('botError_invalidName', await owner.call('matterBots', 'createBot', {
    request: { name: '' },
  }), 'bot/invalid')
  await expectError('botError_dispatchUnassigned', await owner.call('matterBots', 'dispatch', {
    itemId: 'ITM-1', request: {},
  }), 'bot/not-assigned')
  await expectError('botError_getRunMalformed', await owner.call('matterBots', 'getRun', {
    runId: 'bad',
  }), 'bot/run-not-found')
  const missingBot = v(await owner.call('matterBots', 'getBot', { botId: 'BOT-404' }), 'matterBots/getBot(missing)')
  check(phase, 'botGetMissingReturnsNull', missingBot === null, { value: missingBot })
  const botRunsEmpty = v(await owner.call('matterBots', 'listRuns', {
    request: { limit: 10 },
  }), 'matterBots/listRuns')
  check(phase, 'botNoRunsDispatched', isDeepStrictEqual(botRunsEmpty.runs, []) && botRunsEmpty.next === undefined, {
    runs: botRunsEmpty.runs,
  })

  // ── External executor create / dispatch / direct HTTP callback completed ──
  const executor = v(await owner.call('matterExternal', 'createExecutor', {
    request: {
      name: 'M6 kernel external system',
      type: 'system',
      description: 'M6 baseline external executor',
      endpoint: 'https://external.example/m6',
    },
  }), 'matterExternal/createExecutor')
  check(phase, 'externalCreateExecutor', executor.id === 'EXT-1'
    && executor.owner === ACTOR
    && executor.type === 'system'
    && executor.endpoint === 'https://external.example/m6', {
    id: executor.id, owner: executor.owner, type: executor.type,
  })
  const gotExecutor = v(await owner.call('matterExternal', 'getExecutor', { executorId: 'EXT-1' }), 'matterExternal/getExecutor')
  const executorsList = v(await owner.call('matterExternal', 'listExecutors', {}), 'matterExternal/listExecutors')
  check(phase, 'externalGetAndListExecutors', gotExecutor?.id === 'EXT-1'
    && isDeepStrictEqual(executorsList.map((entry) => entry.id), ['EXT-1']), {
    ids: executorsList.map((entry) => entry.id),
  })
  const externalItem = v(await owner.call('matterItems', 'create', {
    request: { title: 'M6 kernel scenario A external item', capabilities: [] },
  }), 'matterItems/create(external)')
  check(phase, 'externalItemCreated', externalItem.id === 'ITM-5', { id: externalItem.id })
  const dispatched = v(await owner.call('matterExternal', 'dispatch', {
    itemId: 'ITM-5',
    request: { executorId: 'EXT-1', instructions: 'Complete the M6 baseline external task.' },
  }), 'matterExternal/dispatch')
  const receiptToken = dispatched.receiptToken
  addSecret(secrets, receiptToken)
  check(phase, 'externalDispatchReturnsTaskAndToken', dispatched.task?.id === 'TASK-1'
    && dispatched.task.itemId === 'ITM-5'
    && dispatched.task.executorId === 'EXT-1'
    && dispatched.task.status === 'dispatched'
    && dispatched.task.lastReceiptSeq === 0
    && dispatched.task.instructions === 'Complete the M6 baseline external task.'
    && Array.isArray(dispatched.task.evidence) && dispatched.task.evidence.length === 0
    && typeof receiptToken === 'string'
    && receiptToken.length === 43
    && RECEIPT_TOKEN_PATTERN.test(receiptToken), {
    task: dispatched.task,
    tokenLength: typeof receiptToken === 'string' ? receiptToken.length : null,
    tokenShapeValid: typeof receiptToken === 'string' && RECEIPT_TOKEN_PATTERN.test(receiptToken),
  })
  const itemAfterDispatch = v(await owner.call('matterItems', 'get', { id: 'ITM-5' }), 'matterItems/get(ITM-5 after dispatch)')
  check(phase, 'externalDispatchAdvancesItem', itemAfterDispatch.status === 'in_progress', {
    status: itemAfterDispatch.status,
  })
  const completedSummary = 'M6 baseline external work completed.'
  const completedEvidence = [{ kind: 'text', label: 'Summary', value: completedSummary }]
  const callbackCompleted = await postCallback(boot.base, receiptToken, {
    taskId: 'TASK-1',
    seq: 1,
    status: 'completed',
    summary: completedSummary,
    evidence: completedEvidence,
  })
  check(phase, 'externalDirectCallbackCompleted', callbackCompleted.status === 200
    && callbackCompleted.cacheControl === 'no-store'
    && callbackCompleted.json?.task?.status === 'completed'
    && callbackCompleted.json?.task?.lastReceiptSeq === 1
    && isDeepStrictEqual(callbackCompleted.json?.task?.evidence, completedEvidence)
    && !callbackCompleted.text.includes(receiptToken), {
    status: callbackCompleted.status,
    cacheControl: callbackCompleted.cacheControl,
    taskStatus: callbackCompleted.json?.task?.status ?? null,
    lastReceiptSeq: callbackCompleted.json?.task?.lastReceiptSeq ?? null,
    evidenceCount: callbackCompleted.json?.task?.evidence?.length ?? null,
  })
  const taskAfter = v(await owner.call('matterExternal', 'getTask', { taskId: 'TASK-1' }), 'matterExternal/getTask')
  const itemAfterCallback = v(await owner.call('matterItems', 'get', { id: 'ITM-5' }), 'matterItems/get(ITM-5 after callback)')
  check(phase, 'externalTaskCompletedAndItemDone', taskAfter?.status === 'completed'
    && taskAfter?.lastReceiptSeq === 1
    && taskAfter?.summary === completedSummary
    && isDeepStrictEqual(taskAfter?.evidence, completedEvidence)
    && itemAfterCallback.status === 'done', {
    taskStatus: taskAfter?.status,
    itemStatus: itemAfterCallback.status,
  })
  const item5Events = v(await owner.call('matterItems', 'events', {
    request: { itemId: 'ITM-5', limit: 50 },
  }), 'matterItems/events(ITM-5)').events
  const statusUpdates5 = item5Events.filter((event) => event.kind === 'item/updated'
    && Array.isArray(event.payload?.changed) && event.payload.changed.includes('status'))
  check(phase, 'externalItemActorAudit', statusUpdates5.length === 2
    && statusUpdates5[0]?.payload?.actor === ACTOR
    && statusUpdates5[0]?.payload?.item?.status === 'in_progress'
    && statusUpdates5[1]?.payload?.actor === 'external:EXT-1'
    && statusUpdates5[1]?.payload?.item?.status === 'done', {
    actors: statusUpdates5.map((event) => event.payload?.actor),
    statuses: statusUpdates5.map((event) => event.payload?.item?.status),
  })
  const missingExecutor = v(await owner.call('matterExternal', 'getExecutor', { executorId: 'EXT-404' }), 'matterExternal/getExecutor(missing)')
  const missingTask = v(await owner.call('matterExternal', 'getTask', { taskId: 'TASK-404' }), 'matterExternal/getTask(missing)')
  check(phase, 'externalMissingReadsReturnNull', missingExecutor === null && missingTask === null, {
    executor: missingExecutor, task: missingTask,
  })
  await expectError('externalError_dispatchMissingItem', await owner.call('matterExternal', 'dispatch', {
    itemId: 'ITM-404', request: { executorId: 'EXT-1' },
  }), 'item/not-found')
  await expectError('externalError_dispatchUnknownExecutor', await owner.call('matterExternal', 'dispatch', {
    itemId: 'ITM-1', request: { executorId: 'EXT-404' },
  }), 'external/executor-not-found')
  const cbMissingToken = await postCallback(boot.base, null, {
    taskId: 'TASK-1', seq: 1, status: 'completed',
  })
  await expectError('externalError_callbackMissingToken', cbMissingToken, 'external/unauthorized')
  const cbBadToken = await postCallback(boot.base, 'not-a-real-receipt-token', {
    taskId: 'TASK-1', seq: 1, status: 'completed',
  })
  await expectError('externalError_callbackBadToken', cbBadToken, 'external/unauthorized')
  const cbTokenMismatch = await postCallback(boot.base, receiptToken, {
    taskId: 'TASK-404', seq: 1, status: 'completed',
  })
  await expectError('externalError_callbackTokenMismatch', cbTokenMismatch, 'external/token-mismatch')
  const cbTerminal = await postCallback(boot.base, receiptToken, {
    taskId: 'TASK-1', seq: 2, status: 'completed', summary: 'late receipt',
  })
  await expectError('externalError_callbackTerminalTaskClosed', cbTerminal, 'external/task-closed')
  const cbInvalidBody = await postCallback(boot.base, receiptToken, {
    taskId: 'TASK-1', seq: 1, status: 'completed', bogus: true,
  })
  await expectError('externalError_callbackStrictBody', cbInvalidBody, 'external/invalid')
  const taskList = v(await owner.call('matterExternal', 'listTasks', {
    request: { limit: 10 },
  }), 'matterExternal/listTasks')
  check(phase, 'externalTaskList', isDeepStrictEqual(taskList.tasks.map((entry) => entry.id), ['TASK-1'])
    && taskList.tasks[0]?.status === 'completed', {
    ids: taskList.tasks.map((entry) => entry.id),
  })

  // ── Method surface probes (all 11 + 8 + 7 kernel methods) ────────────────
  for (const [namespace, methods] of Object.entries(KERNEL_SURFACE)) {
    for (const method of methods) {
      const entry = await owner.call(namespace, method, {})
      surface.push({
        method: `${namespace}/${method}`,
        httpStatus: entry.httpStatus,
        ok: entry.ok,
        ...(entry.ok ? {} : { code: entry.error?.code ?? null }),
      })
    }
  }
  const unknownMethod = await owner.call('matterItems', '__unknown_method__', {})
  const unknownSurface = {
    method: 'matterItems/__unknown_method__',
    httpStatus: unknownMethod.httpStatus,
    ok: unknownMethod.ok,
    ...(unknownMethod.ok ? {} : { code: unknownMethod.error?.code ?? null }),
  }
  surface.push(unknownSurface)
  check(phase, 'kernelSurfaceMethodsAllProbed', surface.length === 27
    && surface.slice(0, 26).every((entry) => typeof entry.method === 'string' && typeof entry.httpStatus === 'number')
    && unknownSurface.ok === false, {
    count: surface.length,
    unknown: unknownSurface,
  })

  // ── Final kernel projections + audit ──────────────────────────────────────
  const finalItems = v(await owner.call('matterItems', 'list', {
    query: { orderBy: [{ path: 'id', dir: 'asc' }] },
  }), 'matterItems/list(final)')
  check(phase, 'finalItemSet', isDeepStrictEqual(finalItems.items.map((item) => item.id), ['ITM-1', 'ITM-2', 'ITM-3', 'ITM-4', 'ITM-5']), {
    ids: finalItems.items.map((item) => item.id),
  })
  const itemEventsPage = v(await owner.call('matterItems', 'events', {
    request: { limit: 500 },
  }), 'matterItems/events(final)')
  const botEventsPage = v(await owner.call('matterBots', 'events', {
    request: { limit: 500 },
  }), 'matterBots/events(final)')
  const externalEventsPage = v(await owner.call('matterExternal', 'events', {
    request: { limit: 500 },
  }), 'matterExternal/events(final)')
  const itemEventKinds = new Set(itemEventsPage.events.map((event) => event.kind))
  const itemActors = new Set(itemEventsPage.events.map((event) => event.payload?.actor))
  const botEventKinds = new Set(botEventsPage.events.map((event) => event.kind))
  const externalEventKinds = new Set(externalEventsPage.events.map((event) => event.kind))
  check(phase, 'kernelEventVocabularyUnchanged', [...itemEventKinds].every((kind) => ['item/created', 'item/updated', 'capability/attached', 'capability/detached'].includes(kind))
    && [...itemActors].every((actor) => actor === ACTOR || actor === 'external:EXT-1')
    && [...botEventKinds].every((kind) => kind === 'bot/created')
    && isDeepStrictEqual([...externalEventKinds].sort(), ['external/completed', 'external/dispatched']), {
    itemKinds: [...itemEventKinds].sort(),
    itemActors: [...itemActors].sort(),
    botKinds: [...botEventKinds].sort(),
    externalKinds: [...externalEventKinds].sort(),
  })
  const botEventsActor = botEventsPage.events.every((event) => event.payload?.actor === ACTOR)
  const externalEventsActors = externalEventsPage.events.every((event) => event.payload?.actor === (event.kind === 'external/dispatched' ? ACTOR : 'external:EXT-1'))
  check(phase, 'kernelEventActorsUnchanged', botEventsActor && externalEventsActors
    && itemEventsPage.events.filter((event) => event.itemId === 'ITM-5')
      .filter((event) => event.kind === 'item/updated'
        && Array.isArray(event.payload?.changed) && event.payload.changed.includes('status'))
      .map((event) => event.payload?.actor).join(',') === 'user:owner,external:EXT-1', {
    botEvents: botEventsPage.events.length,
    externalEvents: externalEventsPage.events.length,
  })
  const serializedEvents = JSON.stringify({ itemEventsPage, botEventsPage, externalEventsPage })
  check(phase, 'kernelEventsContainNoTokens', !MEMBER_TOKEN_PATTERN.test(serializedEvents) && !serializedEvents.includes(receiptToken), {
    itemEvents: itemEventsPage.events.length,
    botEvents: botEventsPage.events.length,
    externalEvents: externalEventsPage.events.length,
  })

  const fingerprint = normalize({
    capabilities,
    items: finalItems.items,
    itemViewDerived: itemView,
    derivedProgressFinal: derivedFinal,
    decisionQueues: {
      openAfterCreate: openQueueBefore.items.map((item) => item.id),
      openAfterAnswer: openQueueAfter.items.map((item) => item.id),
      historyAfterAnswer: historyQueueAfter.items.map((item) => ({
        id: item.id,
        answer: item.fields.decision?.answer ?? null,
        state: item.fields.decision?.state ?? null,
      })),
    },
    itemEventsPage: { events: itemEventsPage.events, next: itemEventsPage.next ?? null },
    itemEventsPagedSeqs: pagedSeqs,
    bots: {
      list: botsList,
      runs: botRunsEmpty,
      eventsPage: { events: botEventsPage.events, next: botEventsPage.next ?? null },
    },
    external: {
      executors: executorsList,
      tasks: taskList,
      eventsPage: { events: externalEventsPage.events, next: externalEventsPage.next ?? null },
    },
    surface,
    observedErrors: errors,
  })
  return {
    fingerprint,
    digest: digestOf(fingerprint),
    summary: {
      itemCount: finalItems.items.length,
      itemEvents: itemEventsPage.events.length,
      botEvents: botEventsPage.events.length,
      externalEvents: externalEventsPage.events.length,
      errorProbes: errors.length,
      surfaceMethods: surface.length,
    },
  }
}

/** Main verification run. */
async function main() {
  const options = parseArgs(process.argv.slice(2))
  const root = options.root
  const scanRoot = `${root}-scan`
  const disabledRoot = `${root}-disabled`
  const roots = [root, scanRoot, disabledRoot]
  const secrets = []
  const lines = []
  const checks = {}
  const phaseRecords = {}
  const rpcLog = []
  const hostLogs = []
  const comparisons = []
  const dumpFiles = {}
  const fixtureRequests = []
  let fixture = null
  let fatal = null
  let envInfo = null
  let baseline = null
  let baselineProfile = null
  let baselineDump = null
  let startedAt = new Date().toISOString()
  const rawOut = (line) => {
    lines.push(line)
    process.stdout.write(`${line}\n`)
  }
  const redact = createRedactor(secrets, roots)
  const out = (line) => rawOut(redact(line))
  const normalize = (value) => normalizeValue(value, roots)
  const ensurePhase = (key, label) => {
    if (phaseRecords[key] === undefined) phaseRecords[key] = { label, checks: {} }
    return phaseRecords[key]
  }
  const check = (phase, name, condition, detail) => {
    const passed = Boolean(condition)
    const key = `${phase}/${name}`
    checks[key] = passed
    ensurePhase(phase, phase)
    phaseRecords[phase].checks[name] = passed
    const suffix = detail === undefined ? '' : ` :: ${redact(truncate(JSON.stringify(detail), 800))}`
    rawOut(`${passed ? 'PASS' : 'FAIL'} [${phase}] ${name}${suffix}`)
    return passed
  }
  const compareKernel = (phase, fingerprintRecord) => {
    const equal = canonicalJson(baseline.fingerprint) === canonicalJson(fingerprintRecord.fingerprint)
    const diffs = equal ? [] : diffValues(baseline.fingerprint, fingerprintRecord.fingerprint)
    comparisons.push({
      phase,
      digest: fingerprintRecord.digest,
      equal,
      diffCount: diffs.length,
      diffs: diffs.slice(0, 10),
    })
    check(phase, 'kernelFingerprintMatchesBaseline', equal, {
      baselineDigest: baseline.digest,
      digest: fingerprintRecord.digest,
      diffCount: diffs.length,
      firstDiffs: diffs.slice(0, 3),
    })
    return equal
  }
  const hostErrorPattern = /\b(?:ERROR|FATAL|Unhandled|uncaught|unhandledRejection|ERR_[A-Z]+)\b/
  const assertHostLogClean = (phase, label, state) => {
    const errorLines = state.log.split('\n').filter((line) => hostErrorPattern.test(line))
    check(phase, 'noErrorLogs', errorLines.length === 0 && state.log.trim().length > 0, {
      phase: label,
      errorLines: errorLines.slice(0, 3),
    })
  }
  const bootOrThrow = async (paths, label) => {
    const boot = await bootHost(options, paths, label, secrets, hostLogs)
    return boot
  }
  const finishHost = async (phase, bootState) => {
    const aliveBeforeStop = !bootState.state.exited
    await stopHost(bootState.state)
    check(phase, 'hostStopped', bootState.state.exited === true && aliveBeforeStop, {
      aliveBeforeStop,
      exit: bootState.state.exit ?? null,
    })
  }
  const runAndCompareScenarioA = async (phase, bootState) => {
    const result = await runKernelScenarioA({ phase, boot: bootState, check, secrets, rpcLog, normalize })
    compareKernel(phase, result)
    phaseRecords[phase].fingerprintDigest = result.digest
    phaseRecords[phase].fingerprintSummary = result.summary
    return result
  }

  let currentBoot = null
  try {
    if (!existsSync(options.dsh)) throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    if (!existsSync(SEED_PLUGIN_DIR)) throw new Error(`missing seed fixture ${SEED_PLUGIN_DIR}`)
    for (const pkg of pluginPackages(PLUGIN_NAMES_ADD_ORDER)) {
      const dir = pluginDirOf(REPO, pkg)
      if (!existsSync(join(dir, 'lib', 'host.js'))) {
        throw new Error(`missing ${join(dir, 'lib', 'host.js')}; build ${pkg} first`)
      }
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    envInfo = {
      dshBin: options.dsh,
      dshVersion: (version.stdout ?? '').trim(),
      node: process.version,
      platform: process.platform,
      repo: REPO,
      profile: PROFILE_NAME,
      removeOrder: options.removeOrder.map(pluginPackage),
      dshPluginAdd: 'dsh plugin --profile m6 add --offline link:<repo>/packages/plugins/<pkg>',
      dshPluginRemove: 'dsh plugin --profile m6 remove <pkg>',
      fixture: 'fixtures/fake-integration-system.mjs (loopback HTTP)',
      scanFixture: 'fixtures/seed-open-decision-plugin (verification-only bundle)',
    }
    rawOut('# M6 WP6 isolated host plugin mount/unmount comparison')
    out(`dsh: ${options.dsh} (${envInfo.dshVersion})`)
    out(`node: ${process.version}`)
    out(`profile: ${PROFILE_NAME}`)
    out('')

    // ── Phase 0: baseline (kernel host only) ────────────────────────────────
    ensurePhase('phase0-baseline', 'Phase 0 baseline (kernel host only)')
    rmSync(root, { recursive: true, force: true })
    const paths = assembleHost({ root, repo: REPO, profileName: PROFILE_NAME, withBots: true, withExternal: true })
    baselineProfile = profileSnapshot(paths)
    const baselineDumpResult = dumpConfig(options, paths)
    baselineDump = baselineDumpResult
    const baselineDumpText = normalizeDumpText(baselineDumpResult.stdout, roots)
    const baselineRows = pluginRowsOf(baselineDumpResult.stdout, pluginPackages(PLUGIN_NAMES_ADD_ORDER).map(pluginRowId))
    check('phase0-baseline', 'baselineProfileHasNoPlugins', baselineDumpResult.status === 0
      && baselineDumpResult.stderr.trim() === ''
      && baselineProfile.dependencies.length === 0
      && isDeepStrictEqual(baselineProfile.bundles, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
      && isDeepStrictEqual(baselineProfile.nodeModulesMatter, ['bot-controller', 'external-controller', 'item-controller'])
      && Object.values(baselineRows).every((block) => block === ''), {
      dependencies: baselineProfile.dependencies,
      bundles: baselineProfile.bundles,
      nodeModulesMatter: baselineProfile.nodeModulesMatter,
    })
    dumpFiles['dump-config-phase0-baseline.txt'] = [
      '# M6 WP6 --dump-config excerpt: phase 0 baseline (no plugin rows)',
      `# dsh: ${options.dsh} (${envInfo.dshVersion})`,
      `# rows present: ${Object.entries(baselineRows).filter(([, block]) => block !== '').map(([id]) => id).join(', ') || '(none)'}`,
      '',
      ...Object.entries(baselineRows).map(([id, block]) => `## ${id}\n${block || '(absent)'}`),
      '',
    ].join('\n')
    rawOut('')
    rawOut('## Phase 0: baseline kernel scenario A')
    currentBoot = await bootOrThrow(paths, 'phase0-baseline')
    check('phase0-baseline', 'hostBootAndCookie', currentBoot.startupMs < STARTUP_TIMEOUT_MS
      && currentBoot.connectStatus >= 300 && currentBoot.connectStatus < 400
      && currentBoot.setCookieCount > 0, {
      startupMs: currentBoot.startupMs,
      connectStatus: currentBoot.connectStatus,
      setCookieCount: currentBoot.setCookieCount,
    })
    const baselineResult = await runKernelScenarioA({
      phase: 'phase0-baseline', boot: currentBoot, check, secrets, rpcLog, normalize,
    })
    baseline = baselineResult
    phaseRecords['phase0-baseline'].fingerprintDigest = baselineResult.digest
    phaseRecords['phase0-baseline'].fingerprintSummary = baselineResult.summary
    check('phase0-baseline', 'baselineFingerprintCaptured', typeof baselineResult.digest === 'string'
      && baselineResult.digest.length === 64
      && baselineResult.summary.itemCount === 5
      && baselineResult.summary.errorProbes >= 20, baselineResult.summary)
    assertHostLogClean('phase0-baseline', 'phase0-baseline', currentBoot.state)
    await finishHost('phase0-baseline', currentBoot)
    currentBoot = null

    // ── Phase 1: mount all five plugins through the official channel ────────
    ensurePhase('phase1-all-mounted', 'Phase 1 all five plugins mounted')
    rawOut('')
    rawOut('## Phase 1: official dsh plugin add --offline for five plugins')
    fixture = await startFakeIntegrationSystem()
    out(`integration fixture listening: ${redact(`http://127.0.0.1:${String(fixture.port)}/issue`)}`)
    for (const pkg of pluginPackages(PLUGIN_NAMES_ADD_ORDER)) {
      mountPlugin(options, paths, pkg, 'phase1-all-mounted', check)
    }
    const patchPath = join(paths.profile, 'cordis.patch.yml')
    const integrationOverride = `- id: matter-plugin-integration\n  config: ${JSON.stringify({ exampleEndpoint: fixture.endpoint })}\n`
    const currentPatch = readFileSync(patchPath, 'utf8')
    writeFileSync(patchPath, `${currentPatch.endsWith('\n') ? currentPatch : `${currentPatch}\n`}${integrationOverride}`)
    const mountedProfile = profileSnapshot(paths)
    ensurePhase('phase1-all-mounted', 'Phase 1 all five plugins mounted').profile = mountedProfile
    const dumpMounted = dumpConfig(options, paths)
    const mountedRows = pluginRowsOf(dumpMounted.stdout, pluginPackages(PLUGIN_NAMES_ADD_ORDER).map(pluginRowId))
    const mountedRowsValid = dumpMounted.status === 0
      && dumpMounted.stderr.trim() === ''
      && Object.entries(mountedRows).every(([rowId, block]) => block.includes(`- id: ${rowId}`)
        && block.includes(`name: '${pluginPackage(PLUGIN_NAMES_ADD_ORDER.find((name) => pluginRowId(pluginPackage(name)) === rowId))}/host'`))
    check('phase1-all-mounted', 'dumpConfigShowsFivePluginRows', mountedRowsValid, {
      status: dumpMounted.status,
      stderr: truncate(dumpMounted.stderr.trim(), 300),
      rows: Object.keys(mountedRows),
    })
    const integrationRow = mountedRows['matter-plugin-integration']
    check('phase1-all-mounted', 'integrationConfigOverrideVisibleInDumpConfig', integrationRow.includes('exampleEndpoint')
      && integrationRow.includes(fixture.endpoint), {
      integrationRow,
    })
    check('phase1-all-mounted', 'profileBundlesOrderAndLinks', mountedProfile.bundles.length === 7
      && isDeepStrictEqual(mountedProfile.bundles.slice(2), pluginPackages(PLUGIN_NAMES_ADD_ORDER))
      && isDeepStrictEqual(mountedProfile.dependencies, [...pluginPackages(PLUGIN_NAMES_ADD_ORDER)].sort())
      && mountedProfile.nodeModulesMatter.length === 8, {
      bundles: mountedProfile.bundles,
      dependencies: mountedProfile.dependencies,
    })
    dumpFiles['dump-config-phase1-all-plugins.txt'] = [
      '# M6 WP6 --dump-config excerpt: phase 1 all five plugins mounted',
      `# dsh: ${options.dsh} (${envInfo.dshVersion})`,
      `# rows: ${Object.keys(mountedRows).join(', ')}`,
      '',
      ...Object.entries(mountedRows).map(([id, block]) => `## ${id}\n${block}`),
      '',
    ].join('\n')
    rawOut('')
    rawOut('## Phase 1: full mount — kernel scenario A + plugin scenarios B–G')
    currentBoot = await bootOrThrow(paths, 'phase1-all-mounted')
    check('phase1-all-mounted', 'hostBootAndCookie', currentBoot.startupMs < STARTUP_TIMEOUT_MS
      && currentBoot.connectStatus >= 300 && currentBoot.connectStatus < 400
      && currentBoot.setCookieCount > 0, {
      startupMs: currentBoot.startupMs,
      connectStatus: currentBoot.connectStatus,
      setCookieCount: currentBoot.setCookieCount,
    })
    await runAndCompareScenarioA('phase1-all-mounted', currentBoot)
    const owner = createRpc(currentBoot.base, { cookie: currentBoot.cookie }, rpcLog, 'phase1-owner')
    const v = (entry, label) => owner.valueOf(entry, label)

    // ── Scenario B: teams ───────────────────────────────────────────────────
    rawOut('')
    rawOut('## Scenario B: teams')
    const team = v(await owner.call('matterTeams', 'createTeam', {
      request: { name: 'M6 Team', description: 'M6 verification team' },
    }), 'matterTeams/createTeam')
    check('phase1-all-mounted', 'teamCreateGetList', team.id === 'TEAM-1'
      && team.name === 'M6 Team'
      && team.description === 'M6 verification team'
      && team.owner === ACTOR
      && isDeepStrictEqual(team.members, [])
      && v(await owner.call('matterTeams', 'getTeam', { teamId: 'TEAM-1' }), 'matterTeams/getTeam')?.id === 'TEAM-1'
      && v(await owner.call('matterTeams', 'listTeams', {}), 'matterTeams/listTeams').map((entry) => entry.id).join(',') === 'TEAM-1', {
      id: team.id, owner: team.owner, members: team.members,
    })
    const added = v(await owner.call('matterTeams', 'addMember', {
      teamId: 'TEAM-1', request: { actor: 'user:alice' },
    }), 'matterTeams/addMember')
    const addedAgain = v(await owner.call('matterTeams', 'addMember', {
      teamId: 'TEAM-1', request: { actor: 'user:alice' },
    }), 'matterTeams/addMember(again)')
    const removed = v(await owner.call('matterTeams', 'removeMember', {
      teamId: 'TEAM-1', request: { actor: 'user:alice' },
    }), 'matterTeams/removeMember')
    const removedAgain = v(await owner.call('matterTeams', 'removeMember', {
      teamId: 'TEAM-1', request: { actor: 'user:alice' },
    }), 'matterTeams/removeMember(again)')
    check('phase1-all-mounted', 'teamMemberAddRemoveIdempotent', isDeepStrictEqual(added.members, ['user:alice'])
      && isDeepStrictEqual(addedAgain.members, ['user:alice'])
      && addedAgain.updatedAt === added.updatedAt
      && isDeepStrictEqual(removed.members, [])
      && isDeepStrictEqual(removedAgain.members, [])
      && removedAgain.updatedAt === removed.updatedAt, {
      addedMembers: added.members,
      removedMembers: removed.members,
    })
    const teamConflict = await owner.call('matterTeams', 'createTeam', { request: { name: 'M6 Team' } })
    const teamMissing = await owner.call('matterTeams', 'addMember', { teamId: 'TEAM-404', request: { actor: 'user:alice' } })
    const teamInvalid = await owner.call('matterTeams', 'addMember', { teamId: 'TEAM-1', request: { actor: 'nope' } })
    const teamMissingGet = v(await owner.call('matterTeams', 'getTeam', { teamId: 'TEAM-404' }), 'matterTeams/getTeam(missing)')
    check('phase1-all-mounted', 'teamErrorsMap', teamConflict.ok === false && teamConflict.error?.code === 'team/conflict'
      && teamMissing.ok === false && teamMissing.error?.code === 'team/not-found'
      && teamInvalid.ok === false && teamInvalid.error?.code === 'team/invalid'
      && teamMissingGet === null, {
      conflict: errorCodeOf(teamConflict), notFound: errorCodeOf(teamMissing), invalid: errorCodeOf(teamInvalid),
    })

    // ── Scenario C: access (part 1) ─────────────────────────────────────────
    rawOut('')
    rawOut('## Scenario C: member access')
    const memberCreation = v(await owner.call('matterAccess', 'createMember', {
      request: { name: 'M6 Member' },
    }), 'matterAccess/createMember')
    const memberToken = memberCreation.token
    addSecret(secrets, memberToken)
    const memberId = memberCreation.member?.id
    phaseRecords['phase1-all-mounted'].member = {
      memberId,
      tokenLength: typeof memberToken === 'string' ? memberToken.length : null,
      tokenPrefixValid: typeof memberToken === 'string' && memberToken.startsWith('mat_'),
      tokenPatternValid: typeof memberToken === 'string' && MEMBER_TOKEN_PATTERN.test(memberToken),
      tokenReturnedOnce: Object.hasOwn(memberCreation, 'token'),
    }
    check('phase1-all-mounted', 'memberCreateReturnsTokenOnce', memberId === 'MEM-1'
      && memberCreation.member?.name === 'M6 Member'
      && typeof memberToken === 'string'
      && memberToken.length === 47
      && memberToken.startsWith('mat_')
      && MEMBER_TOKEN_PATTERN.test(memberToken), phaseRecords['phase1-all-mounted'].member)
    const memberListing = v(await owner.call('matterAccess', 'listMembers', {}), 'matterAccess/listMembers')
    const memberRead = v(await owner.call('matterAccess', 'getMember', { memberId: 'MEM-1' }), 'matterAccess/getMember')
    check('phase1-all-mounted', 'memberDirectoryNeverLeaksToken', memberListing.length === 1
      && memberListing[0]?.id === 'MEM-1'
      && !Object.hasOwn(memberListing[0] ?? {}, 'token')
      && !JSON.stringify(memberListing).includes(memberToken)
      && memberRead?.id === 'MEM-1' && !Object.hasOwn(memberRead ?? {}, 'token'), {
      count: memberListing.length,
      keys: Object.keys(memberListing[0] ?? {}),
    })
    const memberRpc = createRpc(currentBoot.base, { authorization: `Bearer ${memberToken}` }, rpcLog, 'phase1-member')
    const whoami = memberRpc.valueOf(await memberRpc.call('matterAccess', 'whoami', {}), 'matterAccess/whoami(member)')
    check('phase1-all-mounted', 'memberWhoamiMapsToUserActor', whoami?.actor === 'user:MEM-1'
      && whoami?.kind === 'member' && whoami?.id === 'MEM-1', whoami)
    const memberList = await memberRpc.call('matterItems', 'list', { query: { orderBy: [{ path: 'id', dir: 'asc' }] } })
    const memberGet = await memberRpc.call('matterItems', 'get', { id: 'ITM-1' })
    const memberEvents = await memberRpc.call('matterItems', 'events', { request: { itemId: 'ITM-1', limit: 2 } })
    const memberCapabilities = await memberRpc.call('matterItems', 'capabilities', {})
    check('phase1-all-mounted', 'memberKernelReadsAllowed', memberList.ok === true
      && memberList.value?.items?.length === 5
      && memberGet.ok === true && memberGet.value?.id === 'ITM-1'
      && memberEvents.ok === true && memberEvents.value?.events?.length === 2
      && memberCapabilities.ok === true && memberCapabilities.value?.length === 12, {
      listItems: memberList.value?.items?.length ?? null,
      get: memberGet.value?.id ?? null,
      events: memberEvents.value?.events?.length ?? null,
      capabilities: memberCapabilities.value?.length ?? null,
    })
    const memberTeams = await memberRpc.call('matterTeams', 'listTeams', {})
    check('phase1-all-mounted', 'memberTeamReadAllowed', memberTeams.ok === true
      && memberTeams.value?.map((entry) => entry.id).join(',') === 'TEAM-1', {
      ok: memberTeams.ok, error: memberTeams.ok ? null : memberTeams.error,
    })
    const memberUpdate = await memberRpc.call('matterItems', 'update', { id: 'ITM-1', request: { title: 'Denied by member' } })
    const memberBotCreate = await memberRpc.call('matterBots', 'createBot', { request: { name: 'Denied bot' } })
    check('phase1-all-mounted', 'memberKernelWriteAndBotDenied', memberUpdate.ok === false
      && memberUpdate.error?.code === 'remote-access/denied'
      && memberUpdate.error?.details?.action === 'matterItems/update'
      && memberBotCreate.ok === false
      && memberBotCreate.error?.code === 'remote-access/denied'
      && memberBotCreate.error?.details?.action === 'matterBots/createBot', {
      update: { code: errorCodeOf(memberUpdate), action: memberUpdate.error?.details?.action ?? null },
      createBot: { code: errorCodeOf(memberBotCreate), action: memberBotCreate.error?.details?.action ?? null },
    })
    const memberAccessCreate = await memberRpc.call('matterAccess', 'createMember', { request: { name: 'Forbidden' } })
    const memberNotifications = await memberRpc.call('matterNotifications', 'list', {})
    const memberIntegrations = await memberRpc.call('matterIntegrations', 'listLinks', {})
    check('phase1-all-mounted', 'memberAdminAndPluginWriteDenied', memberAccessCreate.ok === false
      && memberAccessCreate.error?.code === 'remote-access/denied'
      && memberAccessCreate.error?.details?.action === 'matterAccess/createMember'
      && memberNotifications.ok === false && memberNotifications.error?.code === 'remote-access/denied'
      && memberIntegrations.ok === false && memberIntegrations.error?.code === 'remote-access/denied', {
      accessAdmin: errorCodeOf(memberAccessCreate),
      notifications: errorCodeOf(memberNotifications),
      integrations: errorCodeOf(memberIntegrations),
    })
    const memberSse = await fetch(`${currentBoot.base}/api/v1/events`, {
      method: 'GET',
      headers: { authorization: `Bearer ${memberToken}`, origin: currentBoot.base, accept: 'text/event-stream' },
    })
    await memberSse.text()
    const memberSession = await fetch(`${currentBoot.base}/api/session/list`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${memberToken}`, origin: currentBoot.base },
      body: JSON.stringify({ type: 'client-request', rpcId: 'm6-member-session', method: 'session/list', payload: { args: {} } }),
    })
    await memberSession.text()
    check('phase1-all-mounted', 'memberSseAndNonMatterNamespaceRejected', memberSse.status === 401
      && memberSession.status === 401, { sse: memberSse.status, sessionList: memberSession.status })

    // ── Scenario D: comments ────────────────────────────────────────────────
    rawOut('')
    rawOut('## Scenario D: comments')
    const kernelEventsBeforeComments = v(await owner.call('matterItems', 'events', {
      request: { itemId: 'ITM-1', limit: 500 },
    }), 'matterItems/events(before comments)').events.length
    const kernelItemsBeforeComments = v(await owner.call('matterItems', 'list', {
      query: { orderBy: [{ path: 'id', dir: 'asc' }] },
    }), 'matterItems/list(before comments)').items.length
    const ownerComment = v(await owner.call('matterComments', 'add', {
      itemId: 'ITM-1', request: { body: '  Owner comment  ' },
    }), 'matterComments/add(owner)')
    check('phase1-all-mounted', 'commentOwnerActorDerived', ownerComment.id === 'CMT-1'
      && ownerComment.itemId === 'ITM-1'
      && ownerComment.author === 'user:owner'
      && ownerComment.body === 'Owner comment'
      && typeof ownerComment.createdAt === 'number', {
      id: ownerComment.id, author: ownerComment.author, body: ownerComment.body,
    })
    const memberComment = v(await memberRpc.call('matterComments', 'add', {
      itemId: 'ITM-1',
      request: { body: 'Member comment', author: 'user:forged', actor: 'user:forged', createdAt: 1 },
    }), 'matterComments/add(member)')
    check('phase1-all-mounted', 'commentMemberActorDerived', memberComment.id === 'CMT-2'
      && memberComment.author === 'user:MEM-1'
      && memberComment.body === 'Member comment'
      && memberComment.itemId === 'ITM-1', {
      id: memberComment.id, author: memberComment.author, body: memberComment.body,
    })
    const ownerComment2 = v(await owner.call('matterComments', 'add', {
      itemId: 'ITM-1', request: { body: 'Second owner comment' },
    }), 'matterComments/add(owner second)')
    check('phase1-all-mounted', 'commentThirdRecordCreated', ownerComment2.id === 'CMT-3'
      && ownerComment2.author === 'user:owner', { id: ownerComment2.id, author: ownerComment2.author })
    const commentPage1 = v(await memberRpc.call('matterComments', 'list', {
      request: { itemId: 'ITM-1', limit: 2 },
    }), 'matterComments/list(page1)')
    const commentPage2 = v(await memberRpc.call('matterComments', 'list', {
      request: { itemId: 'ITM-1', limit: 2, cursor: commentPage1.next },
    }), 'matterComments/list(page2)')
    check('phase1-all-mounted', 'commentListPaginatesWithActors', commentPage1.comments?.length === 2
      && commentPage1.comments[0]?.id === 'CMT-1' && commentPage1.comments[0]?.author === 'user:owner'
      && commentPage1.comments[1]?.id === 'CMT-2' && commentPage1.comments[1]?.author === 'user:MEM-1'
      && typeof commentPage1.next === 'string'
      && commentPage2.comments?.length === 1
      && commentPage2.comments[0]?.id === 'CMT-3' && commentPage2.comments[0]?.author === 'user:owner'
      && commentPage2.next === undefined, {
      page1: commentPage1.comments?.map((entry) => ({ id: entry.id, author: entry.author })),
      page2: commentPage2.comments?.map((entry) => ({ id: entry.id, author: entry.author })),
    })
    const commentEvents1 = v(await memberRpc.call('matterComments', 'events', {
      request: { itemId: 'ITM-1', limit: 2 },
    }), 'matterComments/events(page1)')
    const commentEvents2 = v(await memberRpc.call('matterComments', 'events', {
      request: { itemId: 'ITM-1', since: commentEvents1.next, limit: 2 },
    }), 'matterComments/events(page2)')
    check('phase1-all-mounted', 'commentEventsPaginateWithSeqAndActors', commentEvents1.events?.length === 2
      && commentEvents1.events[0]?.seq === 1 && commentEvents1.events[0]?.kind === 'comment/added'
      && commentEvents1.events[0]?.payload?.actor === 'user:owner'
      && commentEvents1.events[1]?.seq === 2 && commentEvents1.events[1]?.payload?.actor === 'user:MEM-1'
      && commentEvents1.next === 2
      && commentEvents2.events?.length === 1 && commentEvents2.events[0]?.seq === 3
      && commentEvents2.events[0]?.payload?.actor === 'user:owner'
      && commentEvents2.events[0]?.payload?.comment?.id === 'CMT-3'
      && commentEvents2.next === undefined, {
      page1: { seqs: commentEvents1.events?.map((event) => event.seq), actors: commentEvents1.events?.map((event) => event.payload?.actor), next: commentEvents1.next },
      page2: { seqs: commentEvents2.events?.map((event) => event.seq), actors: commentEvents2.events?.map((event) => event.payload?.actor), next: commentEvents2.next },
    })
    const commentMissing = await owner.call('matterComments', 'add', { itemId: 'ITM-404', request: { body: 'Missing item' } })
    const commentInvalid = await memberRpc.call('matterComments', 'add', { itemId: 'ITM-1', request: { body: '   ' } })
    check('phase1-all-mounted', 'commentErrorsMap', commentMissing.ok === false
      && commentMissing.error?.code === 'comment/item-not-found'
      && commentInvalid.ok === false && commentInvalid.error?.code === 'comment/invalid', {
      missing: errorCodeOf(commentMissing), invalid: errorCodeOf(commentInvalid),
    })
    const kernelEventsAfterComments = v(await owner.call('matterItems', 'events', {
      request: { itemId: 'ITM-1', limit: 500 },
    }), 'matterItems/events(after comments)').events.length
    const kernelItemsAfterComments = v(await owner.call('matterItems', 'list', {
      query: { orderBy: [{ path: 'id', dir: 'asc' }] },
    }), 'matterItems/list(after comments)').items.length
    check('phase1-all-mounted', 'commentDoesNotWriteKernelEvents', kernelEventsAfterComments === kernelEventsBeforeComments
      && kernelItemsAfterComments === kernelItemsBeforeComments, {
      eventsBefore: kernelEventsBeforeComments,
      eventsAfter: kernelEventsAfterComments,
      itemsBefore: kernelItemsBeforeComments,
      itemsAfter: kernelItemsAfterComments,
    })

    // ── Scenario E: notifications ───────────────────────────────────────────
    rawOut('')
    rawOut('## Scenario E: notifications')
    const listNotifications = async (request) => owner.valueOf(await owner.call('matterNotifications', 'list', request === undefined ? {} : { request }), 'matterNotifications/list')
    const createOpenDecision = async (title) => v(await owner.call('matterItems', 'create', {
      request: {
        title,
        capabilities: ['decision'],
        fields: {
          decision: { kind: 'decision', state: 'open', prompt: `${title}?`, options: ['yes', 'no'], recommended: 'yes' },
        },
      },
    }), `matterItems/create(${title})`)
    const notification1Decision = await createOpenDecision('M6 notification decision 1')
    const pageForNotification1 = await waitForNotifications(listNotifications, (notifications) =>
      notifications.some((entry) => entry.decisionItemId === notification1Decision.id))
    const notification1Records = pageForNotification1.notifications.filter((entry) => entry.decisionItemId === notification1Decision.id)
    check('phase1-all-mounted', 'notificationOpenDecisionDeliveredOnce', notification1Records.length === 1
      && typeof notification1Records[0]?.id === 'string' && notification1Records[0]?.id.startsWith('NTF-')
      && notification1Records[0]?.kind === 'decision-open'
      && notification1Records[0]?.channel === 'memory'
      && notification1Records[0]?.status === 'delivered'
      && typeof notification1Records[0]?.createdAt === 'number', {
      decisionId: notification1Decision.id, notifications: notification1Records,
    })
    await sleep(POLL_WAIT_MS)
    const notification1AfterWait = (await listNotifications()).notifications.filter((entry) => entry.decisionItemId === notification1Decision.id)
    owner.valueOf(await owner.call('matterItems', 'update', {
      id: notification1Decision.id, request: { title: 'M6 notification decision 1 updated' },
    }), 'matterItems/update(notification decision 1)')
    await sleep(POLL_WAIT_MS)
    const notification1AfterUpdate = (await listNotifications()).notifications.filter((entry) => entry.decisionItemId === notification1Decision.id)
    check('phase1-all-mounted', 'notificationDeduplicatedAcrossPollsAndUpdates', notification1AfterWait.length === 1
      && notification1AfterUpdate.length === 1, {
      afterWait: notification1AfterWait.length,
      afterUpdate: notification1AfterUpdate.length,
    })
    const notification2Decision = await createOpenDecision('M6 notification decision 2')
    const notification2Page = await waitForNotifications(listNotifications, (notifications) =>
      notifications.some((entry) => entry.decisionItemId === notification2Decision.id))
    const notification2BeforeAnswer = notification2Page.notifications.filter((entry) => entry.decisionItemId === notification2Decision.id)
    owner.valueOf(await owner.call('matterItems', 'answer', {
      itemId: notification2Decision.id, request: { answer: 'yes' },
    }), 'matterItems/answer(notification decision 2)')
    owner.valueOf(await owner.call('matterItems', 'update', {
      id: notification2Decision.id, request: { title: 'M6 notification decision 2 answered' },
    }), 'matterItems/update(notification decision 2)')
    await sleep(POLL_WAIT_MS)
    const notification2AfterAnswer = (await listNotifications()).notifications.filter((entry) => entry.decisionItemId === notification2Decision.id)
    check('phase1-all-mounted', 'notificationAnsweredDoesNotDeliverAgain', notification2BeforeAnswer.length === 1
      && notification2AfterAnswer.length === 1, {
      beforeAnswer: notification2BeforeAnswer.length,
      afterAnswer: notification2AfterAnswer.length,
    })
    const answeredDecisionCreated = v(await owner.call('matterItems', 'create', {
      request: {
        title: 'M6 notification decision already answered',
        capabilities: ['decision'],
        fields: {
          decision: { kind: 'decision', state: 'answered', prompt: 'Already answered?', options: ['yes'], answer: 'yes' },
        },
      },
    }), 'matterItems/create(answered decision)')
    await sleep(POLL_WAIT_MS)
    const answeredCreatedRecords = (await listNotifications()).notifications.filter((entry) => entry.decisionItemId === answeredDecisionCreated.id)
    check('phase1-all-mounted', 'notificationAnsweredDecisionNeverDelivered', answeredCreatedRecords.length === 0, {
      decisionId: answeredDecisionCreated.id,
      notifications: answeredCreatedRecords.length,
    })
    const ackTarget = notification1Records[0]
    const acked = v(await owner.call('matterNotifications', 'ack', { notificationId: ackTarget.id }), 'matterNotifications/ack')
    const ackedAgain = v(await owner.call('matterNotifications', 'ack', { notificationId: ackTarget.id }), 'matterNotifications/ack(again)')
    const ackMissing = await owner.call('matterNotifications', 'ack', { notificationId: 'NTF-404' })
    const notificationPage1 = await listNotifications({ limit: 1 })
    const notificationPage2 = await listNotifications({ limit: 1, cursor: notificationPage1.next })
    check('phase1-all-mounted', 'notificationAckIdempotentAndPagination', acked.id === ackTarget.id
      && typeof acked.ackAt === 'number'
      && ackedAgain.ackAt === acked.ackAt
      && ackMissing.ok === false && ackMissing.error?.code === 'notification/not-found'
      && notificationPage1.notifications?.length === 1
      && typeof notificationPage1.next === 'string'
      && notificationPage2.notifications?.length === 1
      && notificationPage2.notifications[0]?.id !== notificationPage1.notifications[0]?.id, {
      ackAt: acked.ackAt,
      ackMissing: errorCodeOf(ackMissing),
      page1: notificationPage1.notifications?.map((entry) => entry.id),
      page2: notificationPage2.notifications?.map((entry) => entry.id),
    })

    // ── Scenario F: integration example over real loopback HTTP ─────────────
    rawOut('')
    rawOut('## Scenario F: integration example')
    const link1 = v(await owner.call('matterIntegrations', 'linkItem', {
      itemId: 'ITM-1',
      request: { provider: 'example', externalId: 'M6-1', url: 'https://example.test/issues/M6-1' },
    }), 'matterIntegrations/linkItem')
    check('phase1-all-mounted', 'integrationLinkCreated', link1.id === 'LNK-1'
      && link1.itemId === 'ITM-1'
      && link1.provider === 'example'
      && link1.externalId === 'M6-1'
      && link1.url === 'https://example.test/issues/M6-1'
      && link1.state === undefined, {
      id: link1.id, provider: link1.provider, externalId: link1.externalId,
    })
    const synced = v(await owner.call('matterIntegrations', 'syncLink', { linkId: 'LNK-1' }), 'matterIntegrations/syncLink')
    check('phase1-all-mounted', 'integrationSyncUpdatesStateSummaryAndTimestamp', synced.state === 'in-progress'
      && synced.summary === 'Fake status for example/M6-1'
      && typeof synced.lastSyncedAt === 'number'
      && typeof synced.updatedAt === 'number', {
      state: synced.state, summary: synced.summary, lastSyncedAtPresent: typeof synced.lastSyncedAt === 'number',
    })
    const failingLinks = {}
    for (const [linkId, externalId] of [['LNK-2', 'fail-500-1'], ['LNK-3', 'fail-json-1'], ['LNK-4', 'fail-state-1']]) {
      const link = v(await owner.call('matterIntegrations', 'linkItem', {
        itemId: 'ITM-1', request: { provider: 'example', externalId },
      }), `matterIntegrations/linkItem(${externalId})`)
      const syncEntry = await owner.call('matterIntegrations', 'syncLink', { linkId: link.id })
      failingLinks[externalId] = { linkId: link.id, ok: syncEntry.ok, code: errorCodeOf(syncEntry), reason: syncEntry.error?.details?.reason ?? null }
    }
    check('phase1-all-mounted', 'integrationFailedSyncMapsProviderFailed', failingLinks['fail-500-1'].code === 'integration/provider-failed'
      && failingLinks['fail-500-1'].reason === 'unexpected-status'
      && failingLinks['fail-json-1'].code === 'integration/provider-failed'
      && failingLinks['fail-json-1'].reason === 'invalid-json'
      && failingLinks['fail-state-1'].code === 'integration/provider-failed'
      && failingLinks['fail-state-1'].reason === 'state-too-long', failingLinks)
    const linksList = v(await owner.call('matterIntegrations', 'listLinks', {
      request: { itemId: 'ITM-1' },
    }), 'matterIntegrations/listLinks')
    check('phase1-all-mounted', 'integrationListLinks', linksList.links?.length === 4
      && linksList.links[0]?.id === 'LNK-1' && linksList.links[0]?.state === 'in-progress'
      && linksList.links[1]?.id === 'LNK-2' && linksList.links[1]?.state === undefined, {
      ids: linksList.links?.map((entry) => entry.id),
      states: linksList.links?.map((entry) => entry.state ?? null),
    })
    const unlinked = v(await owner.call('matterIntegrations', 'unlinkLink', { linkId: 'LNK-1' }), 'matterIntegrations/unlinkLink')
    const listAfterUnlink = v(await owner.call('matterIntegrations', 'listLinks', { request: {} }), 'matterIntegrations/listLinks(after unlink)')
    const syncAfterUnlink = await owner.call('matterIntegrations', 'syncLink', { linkId: 'LNK-1' })
    const linkMissingItem = await owner.call('matterIntegrations', 'linkItem', {
      itemId: 'ITM-404', request: { provider: 'example', externalId: 'missing-item' },
    })
    const linkUnknownProvider = await owner.call('matterIntegrations', 'linkItem', {
      itemId: 'ITM-1', request: { provider: 'unknown-provider', externalId: 'x' },
    })
    const linkDuplicate = await owner.call('matterIntegrations', 'linkItem', {
      itemId: 'ITM-1', request: { provider: 'example', externalId: 'fail-500-1' },
    })
    check('phase1-all-mounted', 'integrationUnlinkRemovesLink', unlinked.id === 'LNK-1'
      && unlinked.state === 'in-progress'
      && listAfterUnlink.links?.length === 3
      && !listAfterUnlink.links.some((entry) => entry.id === 'LNK-1')
      && syncAfterUnlink.ok === false && syncAfterUnlink.error?.code === 'integration/link-not-found', {
      unlinkedState: unlinked.state,
      remainingIds: listAfterUnlink.links?.map((entry) => entry.id),
      syncAfterUnlink: errorCodeOf(syncAfterUnlink),
    })
    check('phase1-all-mounted', 'integrationErrorsMap', linkMissingItem.ok === false
      && linkMissingItem.error?.code === 'integration/item-not-found'
      && linkUnknownProvider.ok === false && linkUnknownProvider.error?.code === 'integration/provider-not-found'
      && linkDuplicate.ok === false && linkDuplicate.error?.code === 'integration/invalid', {
      missingItem: errorCodeOf(linkMissingItem),
      unknownProvider: errorCodeOf(linkUnknownProvider),
      duplicate: errorCodeOf(linkDuplicate),
    })
    const fixtureSnapshot = fixture.requests.map((entry) => ({ ...entry }))
    fixtureRequests.length = 0
    fixtureRequests.push(...fixtureSnapshot)
    phaseRecords['phase1-all-mounted'].fixtureRequests = fixtureSnapshot
    check('phase1-all-mounted', 'integrationFixtureSawOnlyLoopbackGets', fixtureSnapshot.length === 4
      && fixtureSnapshot.every((entry) => entry.method === 'GET' && entry.path === '/issue' && entry.provider === 'example')
      && isDeepStrictEqual(fixtureSnapshot.map((entry) => entry.externalId).sort(), ['M6-1', 'fail-500-1', 'fail-json-1', 'fail-state-1']), {
      count: fixtureSnapshot.length,
      methods: [...new Set(fixtureSnapshot.map((entry) => entry.method))],
      externalIds: fixtureSnapshot.map((entry) => entry.externalId),
    })

    // ── Scenario G: M5 callback compatibility with access mounted ───────────
    rawOut('')
    rawOut('## Scenario G: M5 callback compatibility')
    const gExecutor = v(await owner.call('matterExternal', 'createExecutor', {
      request: { name: 'M6 G external system', type: 'system', endpoint: 'https://external.example/m6-g' },
    }), 'matterExternal/createExecutor(G)')
    check('phase1-all-mounted', 'm5ExecutorCreatedWhilePluginsMounted', gExecutor.id === 'EXT-2' && gExecutor.owner === ACTOR, {
      id: gExecutor.id, owner: gExecutor.owner,
    })
    const gItem = v(await owner.call('matterItems', 'create', {
      request: { title: 'M6 M5 callback compatibility item', capabilities: [] },
    }), 'matterItems/create(G)')
    check('phase1-all-mounted', 'm5ItemCreatedWhilePluginsMounted', gItem.id === 'ITM-9', { id: gItem.id })
    const gDispatch = v(await owner.call('matterExternal', 'dispatch', {
      itemId: gItem.id,
      request: { executorId: 'EXT-2', instructions: 'Complete the M5 compatibility receipt.' },
    }), 'matterExternal/dispatch(G)')
    const gToken = gDispatch.receiptToken
    addSecret(secrets, gToken)
    check('phase1-all-mounted', 'm5DispatchReturnsTask', gDispatch.task?.id === 'TASK-2'
      && gDispatch.task.status === 'dispatched'
      && typeof gToken === 'string' && RECEIPT_TOKEN_PATTERN.test(gToken), {
      taskId: gDispatch.task?.id, status: gDispatch.task?.status,
    })
    const gCallback = await postCallback(currentBoot.base, gToken, {
      taskId: 'TASK-2',
      seq: 1,
      status: 'completed',
      summary: 'M5 compatibility receipt completed.',
    })
    const gTaskAfter = v(await owner.call('matterExternal', 'getTask', { taskId: 'TASK-2' }), 'matterExternal/getTask(G)')
    const gItemAfter = v(await owner.call('matterItems', 'get', { id: gItem.id }), 'matterItems/get(G)')
    const gItemEvents = v(await owner.call('matterItems', 'events', {
      request: { itemId: gItem.id, limit: 50 },
    }), 'matterItems/events(G)').events
    const gStatusActors = gItemEvents.filter((event) => event.kind === 'item/updated'
      && Array.isArray(event.payload?.changed) && event.payload.changed.includes('status'))
      .map((event) => ({ status: event.payload?.item?.status, actor: event.payload?.actor }))
    check('phase1-all-mounted', 'm5CallbackAnonymousRouteStillCompletesTask', gCallback.status === 200
      && gCallback.json?.task?.status === 'completed'
      && gTaskAfter?.status === 'completed'
      && gItemAfter.status === 'done'
      && isDeepStrictEqual(gStatusActors, [
        { status: 'in_progress', actor: ACTOR },
        { status: 'done', actor: 'external:EXT-2' },
      ]), {
      callbackStatus: gCallback.status,
      taskStatus: gTaskAfter?.status,
      itemStatus: gItemAfter.status,
      statusActors: gStatusActors,
    })
    const memberCallback = await postCallback(currentBoot.base, memberToken, {
      taskId: 'TASK-2', seq: 1, status: 'completed',
    })
    check('phase1-all-mounted', 'm5CallbackRejectsMemberToken', memberCallback.status === 401
      && memberCallback.json?.code === 'external/unauthorized', {
      status: memberCallback.status,
      code: memberCallback.json?.code ?? null,
      reason: memberCallback.json?.details?.reason ?? null,
    })
    const receiptRpcResponse = await fetch(`${currentBoot.base}/api/matterItems/list`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: currentBoot.base, authorization: `Bearer ${gToken}` },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'm6-receipt-rpc',
        method: 'matterItems/list',
        payload: { args: {} },
      }),
    })
    await receiptRpcResponse.text()
    const receiptAccessResponse = await fetch(`${currentBoot.base}/api/matterAccess/whoami`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: currentBoot.base, authorization: `Bearer ${gToken}` },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'm6-receipt-access',
        method: 'matterAccess/whoami',
        payload: { args: {} },
      }),
    })
    await receiptAccessResponse.text()
    check('phase1-all-mounted', 'm5ReceiptTokenRejectedByRpc', receiptRpcResponse.status === 401
      && receiptAccessResponse.status === 401, {
      items: receiptRpcResponse.status,
      access: receiptAccessResponse.status,
    })
    const ownerWhoami = v(await owner.call('matterAccess', 'whoami', {}), 'matterAccess/whoami(owner)')
    const memberWhoamiAgain = memberRpc.valueOf(await memberRpc.call('matterAccess', 'whoami', {}), 'matterAccess/whoami(member again)')
    const sseController = new AbortController()
    const ownerSse = await fetch(`${currentBoot.base}/api/v1/events`, {
      method: 'GET',
      headers: { cookie: currentBoot.cookie, origin: currentBoot.base, accept: 'text/event-stream' },
      signal: sseController.signal,
    })
    const ownerSseType = ownerSse.headers.get('content-type')
    sseController.abort()
    try {
      await ownerSse.text()
    } catch (_error) {
      // Aborting the SSE body is expected after the headers are captured.
    }
    check('phase1-all-mounted', 'm5ResolveCallerAndSseUnchanged', ownerWhoami?.actor === ACTOR
      && ownerWhoami?.kind === 'owner'
      && memberWhoamiAgain?.actor === 'user:MEM-1' && memberWhoamiAgain?.kind === 'member'
      && ownerSse.status === 200
      && typeof ownerSseType === 'string' && ownerSseType.includes('text/event-stream'), {
      ownerWhoami,
      memberWhoami: memberWhoamiAgain,
      ownerSseStatus: ownerSse.status,
      ownerSseType,
    })

    // ── Scenario C (part 2): revocation after all member checks ─────────────
    const revoked = v(await owner.call('matterAccess', 'revokeMember', {
      request: { memberId: 'MEM-1' },
    }), 'matterAccess/revokeMember')
    const revokedWhoami = await memberRpc.call('matterAccess', 'whoami', {})
    const revokedList = await memberRpc.call('matterItems', 'list', {})
    check('phase1-all-mounted', 'memberRevocationIsImmediate401', revoked.id === 'MEM-1'
      && typeof revoked.revokedAt === 'number'
      && revokedWhoami.httpStatus === 401 && revokedWhoami.ok === false
      && revokedList.httpStatus === 401 && revokedList.ok === false, {
      memberId: revoked.id,
      whoamiStatus: revokedWhoami.httpStatus,
      listStatus: revokedList.httpStatus,
    })
    assertHostLogClean('phase1-all-mounted', 'phase1-all-mounted', currentBoot.state)
    await finishHost('phase1-all-mounted', currentBoot)
    currentBoot = null
    await fixture.close()
    fixture = null

    // ── Phase 1 scan host: notifications mount scan sees a seeded open decision
    ensurePhase('phase1-scan', 'Phase 1 notifications mount scan (seeded open decision)')
    rawOut('')
    rawOut('## Phase 1 mount scan: notification watcher scans an existing open decision')
    rmSync(scanRoot, { recursive: true, force: true })
    const scanPaths = assembleHost({ root: scanRoot, repo: REPO, profileName: PROFILE_NAME, withBots: true, withExternal: true })
    const seedAdd = runDsh(options, ['plugin', '--profile', PROFILE_NAME, 'add', '--offline', `link:${SEED_PLUGIN_DIR}`], scanPaths)
    const scanManifestAfterSeed = readProfileManifest(scanPaths)
    check('phase1-scan', 'seedBundleAddedBeforeNotifications', seedAdd.status === 0
      && scanManifestAfterSeed.dsh?.profile?.bundles?.includes(SEED_PLUGIN_PACKAGE) === true, {
      status: seedAdd.status,
      stderrTail: truncate((seedAdd.stderr ?? '').slice(-300), 300),
      bundles: scanManifestAfterSeed.dsh?.profile?.bundles ?? [],
    })
    for (const pkg of pluginPackages(PLUGIN_NAMES_ADD_ORDER)) {
      mountPlugin(options, scanPaths, pkg, 'phase1-scan', check)
    }
    const scanDump = dumpConfig(options, scanPaths)
    const scanRows = pluginRowsOf(scanDump.stdout, [SEED_ROW_ID, ...pluginPackages(PLUGIN_NAMES_ADD_ORDER).map(pluginRowId)])
    check('phase1-scan', 'dumpConfigShowsSeedAndPluginRows', scanDump.status === 0
      && scanDump.stderr.trim() === ''
      && scanRows[SEED_ROW_ID].includes(`- id: ${SEED_ROW_ID}`)
      && scanRows[SEED_ROW_ID].includes(`name: '${SEED_PLUGIN_PACKAGE}/host'`)
      && pluginPackages(PLUGIN_NAMES_ADD_ORDER).map(pluginRowId).every((rowId) => scanRows[rowId].includes(`- id: ${rowId}`)), {
      rows: Object.keys(scanRows),
    })
    dumpFiles['dump-config-phase1-scan.txt'] = [
      '# M6 WP6 --dump-config excerpt: phase 1 mount-scan profile (seed fixture + five plugins)',
      `# dsh: ${options.dsh} (${envInfo.dshVersion})`,
      '',
      ...Object.entries(scanRows).map(([id, block]) => `## ${id}\n${block}`),
      '',
    ].join('\n')
    currentBoot = await bootOrThrow(scanPaths, 'phase1-scan')
    check('phase1-scan', 'hostBootAndCookie', currentBoot.startupMs < STARTUP_TIMEOUT_MS
      && currentBoot.connectStatus >= 300 && currentBoot.connectStatus < 400
      && currentBoot.setCookieCount > 0, {
      startupMs: currentBoot.startupMs,
      connectStatus: currentBoot.connectStatus,
      setCookieCount: currentBoot.setCookieCount,
    })
    const scanOwner = createRpc(currentBoot.base, { cookie: currentBoot.cookie }, rpcLog, 'phase1-scan-owner')
    const scanListNotifications = async (request) => scanOwner.valueOf(
      await scanOwner.call('matterNotifications', 'list', request === undefined ? {} : { request }),
      'matterNotifications/list(scan)',
    )
    const seededPage = await waitForNotifications(scanListNotifications, (notifications) =>
      notifications.some((entry) => entry.decisionItemId === 'ITM-1'))
    const seededRecords = seededPage.notifications.filter((entry) => entry.decisionItemId === 'ITM-1')
    const seededItem = scanOwner.valueOf(await scanOwner.call('matterItems', 'get', { id: 'ITM-1' }), 'matterItems/get(seeded)')
    check('phase1-scan', 'mountScanSeededOpenDecisionNotifiedOnce', seededItem?.title === 'M6 mount-scan seeded open decision'
      && seededItem?.fields?.decision?.state === 'open'
      && seededRecords.length === 1
      && seededRecords[0]?.id.startsWith('NTF-')
      && seededRecords[0]?.channel === 'memory'
      && seededRecords[0]?.status === 'delivered', {
      seededItem: { id: seededItem?.id, state: seededItem?.fields?.decision?.state },
      notifications: seededRecords,
    })
    await sleep(POLL_WAIT_MS)
    const seededAfterWait = (await scanListNotifications()).notifications.filter((entry) => entry.decisionItemId === 'ITM-1')
    const scanNewDecision = scanOwner.valueOf(await scanOwner.call('matterItems', 'create', {
      request: {
        title: 'M6 scan host new open decision',
        capabilities: ['decision'],
        fields: {
          decision: { kind: 'decision', state: 'open', prompt: 'New decision after mount?', options: ['yes', 'no'], recommended: 'yes' },
        },
      },
    }), 'matterItems/create(scan new decision)')
    const scanNewPage = await waitForNotifications(scanListNotifications, (notifications) =>
      notifications.some((entry) => entry.decisionItemId === scanNewDecision.id))
    const scanNewRecords = scanNewPage.notifications.filter((entry) => entry.decisionItemId === scanNewDecision.id)
    await sleep(POLL_WAIT_MS)
    const scanNewAfterWait = (await scanListNotifications()).notifications.filter((entry) => entry.decisionItemId === scanNewDecision.id)
    check('phase1-scan', 'scanNewOpenDecisionAlsoDeliveredWithoutDuplicates', seededAfterWait.length === 1
      && scanNewDecision.id === 'ITM-2'
      && scanNewRecords.length === 1
      && scanNewAfterWait.length === 1
      && scanNewRecords[0]?.id !== seededRecords[0]?.id, {
      seededAfterWait: seededAfterWait.length,
      newDecisionId: scanNewDecision.id,
      newRecords: scanNewRecords.map((entry) => entry.id),
      newAfterWait: scanNewAfterWait.length,
    })
    assertHostLogClean('phase1-scan', 'phase1-scan', currentBoot.state)
    await finishHost('phase1-scan', currentBoot)
    currentBoot = null

    // ── Phase 2: remove plugins one by one ──────────────────────────────────
    let memberTokenBeforeAccessRemoval = null
    let stepIndex = 0
    const removedSoFar = new Set()
    const stepNameOf = (name) => `phase2-step-${String(stepIndex)}-remove-${name}`
    for (const name of options.removeOrder) {
      stepIndex += 1
      const pkg = pluginPackage(name)
      removedSoFar.add(pkg)
      const rowId = pluginRowId(pkg)
      const phaseKey = stepNameOf(name)
      ensurePhase(phaseKey, `Phase 2 step ${String(stepIndex)}: remove ${pkg}`)
      rawOut('')
      rawOut(`## Phase 2 step ${String(stepIndex)}: remove ${pkg}`)
      removePlugin(options, paths, pkg, phaseKey, check)
      if (name === 'integration') {
        const patchText = readFileSync(patchPath, 'utf8')
        const withoutOverride = patchText.endsWith(integrationOverride)
          ? patchText.slice(0, -integrationOverride.length)
          : patchText.split('\n').filter((line) => !line.startsWith('- id: matter-plugin-integration\n') && !line.startsWith('  config: {"exampleEndpoint"')).join('\n')
        writeFileSync(patchPath, withoutOverride)
      }
      const dumpStep = dumpConfig(options, paths)
      const remainingRows = pluginRowsOf(dumpStep.stdout, pluginPackages(PLUGIN_NAMES_ADD_ORDER).map(pluginRowId))
      const expectedPresentRows = pluginPackages(PLUGIN_NAMES_ADD_ORDER)
        .filter((entry) => !removedSoFar.has(entry))
        .map(pluginRowId)
      const stepRowsAbsent = dumpStep.status === 0
        && remainingRows[rowId] === ''
        && Object.entries(remainingRows).every(([id, block]) => (expectedPresentRows.includes(id) ? block !== '' : block === ''))
      check(phaseKey, 'dumpConfigRemovedRowAbsent', stepRowsAbsent, {
        removedRow: rowId,
        presentRows: Object.entries(remainingRows).filter(([, block]) => block !== '').map(([id]) => id),
      })
      dumpFiles[`dump-config-step-${String(stepIndex).padStart(2, '0')}-remove-${name}.txt`] = [
        `# M6 WP6 --dump-config excerpt: after removing ${pkg}`,
        `# dsh: ${options.dsh} (${envInfo.dshVersion})`,
        `# present plugin rows: ${Object.entries(remainingRows).filter(([, block]) => block !== '').map(([id]) => id).join(', ') || '(none)'}`,
        '',
        ...Object.entries(remainingRows).map(([id, block]) => `## ${id}\n${block || '(absent)'}`),
        '',
      ].join('\n')
      currentBoot = await bootOrThrow(paths, phaseKey)
      check(phaseKey, 'hostBootAndCookie', currentBoot.startupMs < STARTUP_TIMEOUT_MS
        && currentBoot.connectStatus >= 300 && currentBoot.connectStatus < 400
        && currentBoot.setCookieCount > 0, {
        startupMs: currentBoot.startupMs,
        connectStatus: currentBoot.connectStatus,
        setCookieCount: currentBoot.setCookieCount,
      })
      await runAndCompareScenarioA(phaseKey, currentBoot)
      const ownerStep = createRpc(currentBoot.base, { cookie: currentBoot.cookie }, rpcLog, `${phaseKey}-owner`)
      const namespaceCall = async (namespace, method, args = {}) => ownerStep.call(namespace, method, args)
      const removedChecks = {
        notifications: async () => {
          const removed = await namespaceCall('matterNotifications', 'list', {})
          const accessOk = await namespaceCall('matterAccess', 'listMembers', {})
          const teamOk = await namespaceCall('matterTeams', 'listTeams', {})
          const commentsOk = await namespaceCall('matterComments', 'list', { request: {} })
          const integrationsOk = await namespaceCall('matterIntegrations', 'listLinks', { request: {} })
          check(phaseKey, 'removedNamespaceUnavailable', removed.ok === false, {
            httpStatus: removed.httpStatus, error: removed.error,
          })
          check(phaseKey, 'otherNamespacesStillWork', accessOk.ok === true && teamOk.ok === true
            && commentsOk.ok === true && integrationsOk.ok === true, {
            access: accessOk.ok, team: teamOk.ok, comments: commentsOk.ok, integration: integrationsOk.ok,
          })
          const member = ownerStep.valueOf(await namespaceCall('matterAccess', 'createMember', {
            request: { name: 'M6 Member (pre-access-removal)' },
          }), 'matterAccess/createMember(step1)')
          addSecret(secrets, member.token)
          memberTokenBeforeAccessRemoval = member.token
          check(phaseKey, 'memberTokenCapturedForAccessRemoval', member.member?.id === 'MEM-1'
            && typeof member.token === 'string' && MEMBER_TOKEN_PATTERN.test(member.token), {
            memberId: member.member?.id,
            tokenLength: typeof member.token === 'string' ? member.token.length : null,
          })
        },
        comments: async () => {
          const removed = await namespaceCall('matterComments', 'list', { request: {} })
          const accessOk = await namespaceCall('matterAccess', 'listMembers', {})
          const teamOk = await namespaceCall('matterTeams', 'listTeams', {})
          const integrationsOk = await namespaceCall('matterIntegrations', 'listLinks', { request: {} })
          check(phaseKey, 'removedNamespaceUnavailable', removed.ok === false, {
            httpStatus: removed.httpStatus, error: removed.error,
          })
          check(phaseKey, 'otherNamespacesStillWork', accessOk.ok === true && teamOk.ok === true
            && integrationsOk.ok === true, {
            access: accessOk.ok, team: teamOk.ok, integration: integrationsOk.ok,
          })
        },
        access: async () => {
          const removed = await namespaceCall('matterAccess', 'whoami', {})
          const teamOk = await namespaceCall('matterTeams', 'listTeams', {})
          const integrationsOk = await namespaceCall('matterIntegrations', 'listLinks', { request: {} })
          check(phaseKey, 'removedNamespaceUnavailable', removed.ok === false, {
            httpStatus: removed.httpStatus, error: removed.error,
          })
          check(phaseKey, 'otherNamespacesStillWork', teamOk.ok === true && integrationsOk.ok === true, {
            team: teamOk.ok, integration: integrationsOk.ok,
          })
          const memberResponse = await fetch(`${currentBoot.base}/api/matterItems/list`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: currentBoot.base,
              authorization: `Bearer ${memberTokenBeforeAccessRemoval}`,
            },
            body: JSON.stringify({
              type: 'client-request',
              rpcId: 'm6-member-after-access-removal',
              method: 'matterItems/list',
              payload: { args: {} },
            }),
          })
          await memberResponse.text()
          check(phaseKey, 'memberRequest401AfterAccessRemoved', memberResponse.status === 401, {
            status: memberResponse.status,
            tokenPresent: typeof memberTokenBeforeAccessRemoval === 'string' && memberTokenBeforeAccessRemoval.length === 47,
          })
        },
        team: async () => {
          const removed = await namespaceCall('matterTeams', 'listTeams', {})
          const integrationsOk = await namespaceCall('matterIntegrations', 'listLinks', { request: {} })
          check(phaseKey, 'removedNamespaceUnavailable', removed.ok === false, {
            httpStatus: removed.httpStatus, error: removed.error,
          })
          check(phaseKey, 'otherNamespacesStillWork', integrationsOk.ok === true, {
            integration: integrationsOk.ok,
          })
        },
        integration: async () => {
          const removed = await namespaceCall('matterIntegrations', 'listLinks', { request: {} })
          const notifications = await namespaceCall('matterNotifications', 'list', {})
          const comments = await namespaceCall('matterComments', 'list', { request: {} })
          const access = await namespaceCall('matterAccess', 'listMembers', {})
          const team = await namespaceCall('matterTeams', 'listTeams', {})
          check(phaseKey, 'removedNamespaceUnavailable', removed.ok === false, {
            httpStatus: removed.httpStatus, error: removed.error,
          })
          check(phaseKey, 'allPluginNamespacesUnavailable', [notifications, comments, access, team]
            .every((entry) => entry.ok === false), {
            notifications: notifications.ok,
            comments: comments.ok,
            access: access.ok,
            team: team.ok,
          })
        },
      }
      await removedChecks[name]()
      assertHostLogClean(phaseKey, phaseKey, currentBoot.state)
      await finishHost(phaseKey, currentBoot)
      currentBoot = null
    }

    // ── Phase 3: all plugins removed, profile equals baseline ───────────────
    ensurePhase('phase3-all-removed', 'Phase 3 all plugins removed')
    rawOut('')
    rawOut('## Phase 3: all plugins removed — profile and kernel equal baseline')
    const finalProfile = profileSnapshot(paths)
    const finalDump = dumpConfig(options, paths)
    const finalDumpText = normalizeDumpText(finalDump.stdout, roots)
    const finalRows = pluginRowsOf(finalDump.stdout, pluginPackages(PLUGIN_NAMES_ADD_ORDER).map(pluginRowId))
    check('phase3-all-removed', 'profileEquivalentToBaseline', finalDump.status === 0
      && finalDump.stderr.trim() === ''
      && isDeepStrictEqual(finalProfile, baselineProfile), {
      dependencies: finalProfile.dependencies,
      bundles: finalProfile.bundles,
      nodeModulesMatter: finalProfile.nodeModulesMatter,
      patchEqual: finalProfile.patch === baselineProfile.patch,
    })
    check('phase3-all-removed', 'dumpConfigEquivalentToBaseline', finalDumpText === baselineDumpText
      && Object.values(finalRows).every((block) => block === ''), {
      normalizedEqual: finalDumpText === baselineDumpText,
      rowsPresent: Object.entries(finalRows).filter(([, block]) => block !== '').map(([id]) => id),
    })
    dumpFiles['dump-config-phase3-all-removed.txt'] = [
      '# M6 WP6 --dump-config excerpt: phase 3 all plugins removed',
      `# dsh: ${options.dsh} (${envInfo.dshVersion})`,
      `# rows present: ${Object.entries(finalRows).filter(([, block]) => block !== '').map(([id]) => id).join(', ') || '(none)'}`,
      '',
      ...Object.entries(finalRows).map(([id, block]) => `## ${id}\n${block || '(absent)'}`),
      '',
    ].join('\n')
    currentBoot = await bootOrThrow(paths, 'phase3-all-removed')
    check('phase3-all-removed', 'hostBootAndCookie', currentBoot.startupMs < STARTUP_TIMEOUT_MS
      && currentBoot.connectStatus >= 300 && currentBoot.connectStatus < 400
      && currentBoot.setCookieCount > 0, {
      startupMs: currentBoot.startupMs,
      connectStatus: currentBoot.connectStatus,
      setCookieCount: currentBoot.setCookieCount,
    })
    await runAndCompareScenarioA('phase3-all-removed', currentBoot)
    const ownerPhase3 = createRpc(currentBoot.base, { cookie: currentBoot.cookie }, rpcLog, 'phase3-owner')
    const phase3Unavailable = {
      teams: await ownerPhase3.call('matterTeams', 'listTeams', {}),
      access: await ownerPhase3.call('matterAccess', 'listMembers', {}),
      comments: await ownerPhase3.call('matterComments', 'list', { request: {} }),
      notifications: await ownerPhase3.call('matterNotifications', 'list', {}),
      integrations: await ownerPhase3.call('matterIntegrations', 'listLinks', { request: {} }),
    }
    check('phase3-all-removed', 'allPluginNamespacesUnavailable', Object.values(phase3Unavailable).every((entry) => entry.ok === false), {
      statuses: Object.fromEntries(Object.entries(phase3Unavailable).map(([name, entry]) => [name, { ok: entry.ok, httpStatus: entry.httpStatus }])),
    })
    assertHostLogClean('phase3-all-removed', 'phase3-all-removed', currentBoot.state)
    await finishHost('phase3-all-removed', currentBoot)
    currentBoot = null

    // ── Disabled patch verification on a fresh isolated profile ─────────────
    ensurePhase('disabled', 'Disabled patch verification (team disabled)')
    rawOut('')
    rawOut('## Disabled patch: real add + disabled: true does not activate the plugin')
    rmSync(disabledRoot, { recursive: true, force: true })
    const disabledPaths = assembleHost({ root: disabledRoot, repo: REPO, profileName: PROFILE_NAME, withBots: true, withExternal: true })
    mountPlugin(options, disabledPaths, pluginPackage('team'), 'disabled', check)
    const disabledPatchPath = join(disabledPaths.profile, 'cordis.patch.yml')
    const disabledPatchText = `${readFileSync(disabledPatchPath, 'utf8')}- id: matter-plugin-team\n  disabled: true\n`
    writeFileSync(disabledPatchPath, disabledPatchText)
    const disabledDump = dumpConfig(options, disabledPaths)
    const disabledRow = rowBlock(disabledDump.stdout, 'matter-plugin-team')
    check('disabled', 'disabledPatchVisibleInDumpConfig', disabledDump.status === 0
      && disabledDump.stderr.trim() === ''
      && disabledRow.includes('- id: matter-plugin-team')
      && disabledRow.includes("name: '@matter/plugin-team/host'")
      && disabledRow.includes('disabled: true'), {
      status: disabledDump.status,
      row: disabledRow,
    })
    dumpFiles['dump-config-disabled.txt'] = [
      '# M6 WP6 --dump-config excerpt: team mounted via official add then disabled: true patch',
      `# dsh: ${options.dsh} (${envInfo.dshVersion})`,
      '',
      disabledRow || '(row not found)',
      '',
    ].join('\n')
    currentBoot = await bootOrThrow(disabledPaths, 'disabled')
    check('disabled', 'hostBootAndCookie', currentBoot.startupMs < STARTUP_TIMEOUT_MS
      && currentBoot.connectStatus >= 300 && currentBoot.connectStatus < 400
      && currentBoot.setCookieCount > 0, {
      startupMs: currentBoot.startupMs,
      connectStatus: currentBoot.connectStatus,
      setCookieCount: currentBoot.setCookieCount,
    })
    const disabledOwner = createRpc(currentBoot.base, { cookie: currentBoot.cookie }, rpcLog, 'disabled-owner')
    const disabledTeam = await disabledOwner.call('matterTeams', 'listTeams', {})
    check('disabled', 'disabledPluginDoesNotActivate', disabledTeam.ok === false, {
      httpStatus: disabledTeam.httpStatus,
      error: disabledTeam.error,
    })
    await runAndCompareScenarioA('disabled', currentBoot)
    assertHostLogClean('disabled', 'disabled', currentBoot.state)
    await finishHost('disabled', currentBoot)
    currentBoot = null
  } catch (error) {
    fatal = { name: error?.name ?? 'Error', message: String(error?.message ?? error) }
    check('fatal', 'noFatalError', false, fatal)
  } finally {
    if (fixture !== null) {
      await fixture.close().catch(() => {})
      fixture = null
    }
    if (currentBoot !== null) {
      await stopHost(currentBoot.state)
      currentBoot = null
    }
    for (const { state } of hostLogs) {
      if (!state.exited) await stopHost(state)
    }
    const cleaned = {}
    if (!options.keep) {
      for (const dir of roots) rmSync(dir, { recursive: true, force: true })
      for (const dir of roots) cleaned[dir] = !existsSync(dir)
    }
    const allCleaned = Object.values(cleaned).every(Boolean)
    checks['cleanup/isolatedRootsCleaned'] = allCleaned
    ensurePhase('cleanup', 'Cleanup')
    phaseRecords.cleanup.checks.isolatedRootsCleaned = allCleaned
    rawOut(`${allCleaned || options.keep ? 'PASS' : 'FAIL'} [cleanup] isolatedRootsCleaned :: ${redact(JSON.stringify({ roots: Object.keys(cleaned), cleaned: Object.values(cleaned), keep: options.keep }))}`)

    const allPassedBeforeLeak = fatal === null && Object.values(checks).every(Boolean)
    const record = {
      schema: 'm6-wp6-transcript-v1',
      startedAt,
      finishedAt: new Date().toISOString(),
      ok: false,
      env: envInfo ?? {
        dshBin: options.dsh,
        dshVersion: versionOfDsh(options),
        node: process.version,
        platform: process.platform,
        repo: REPO,
        profile: PROFILE_NAME,
      },
      options: {
        root: '<isolated-root>',
        evidence: '<repo>/default-workspace/verification/M6',
        profile: PROFILE_NAME,
        removeOrder: options.removeOrder.map(pluginPackage),
        keep: options.keep,
      },
      baseline: baseline === null ? null : {
        digest: baseline.digest,
        summary: baseline.summary,
        fingerprint: baseline.fingerprint,
      },
      comparisons,
      phases: phaseRecords,
      checks,
      rpcCalls: rpcLog,
      mount: {
        addOrder: pluginPackages(PLUGIN_NAMES_ADD_ORDER),
        removeOrder: options.removeOrder.map(pluginPackage),
      },
      hostLogs: hostLogs.map(({ label, state }) => ({ label, text: state.log })),
      fixtureRequests,
      fatal,
      leakScan: null,
      cleanup: {
        rootCount: roots.length,
        cleaned: Object.values(cleaned),
        keep: options.keep,
        hostStopped: hostLogs.every(({ state }) => state.exited),
      },
    }
    const finalRedact = createRedactor(secrets, roots)
    const renderBaseline = () => `${JSON.stringify(redactDeep({
      schema: 'm6-baseline-v1',
      scenario: 'A',
      description: 'Normalized kernel scenario A fingerprint (timestamps, tokens, ports, and isolated roots removed; keys sorted).',
      digest: baseline?.digest ?? null,
      summary: baseline?.summary ?? null,
      fingerprint: baseline?.fingerprint ?? null,
    }, finalRedact), null, 2)}\n`
    const renderComparison = () => `${JSON.stringify(redactDeep({
      schema: 'm6-comparison-v1',
      scenario: 'A',
      baseline: baseline === null ? null : { digest: baseline.digest, summary: baseline.summary },
      comparisons,
      allEqual: comparisons.length > 0 && comparisons.every((entry) => entry.equal),
    }, finalRedact), null, 2)}\n`
    const renderTranscript = (leakScan) => `${JSON.stringify(redactDeep({
      ...record,
      leakScan,
    }, finalRedact), null, 2)}\n`
    const renderOutput = (leakLine) => `${[...lines, ...(leakLine === null ? [] : [leakLine])].join('\n')}\n`
    const renderHostLog = () => [
      '# M6 WP6 isolated host logs (launch token, cookie, member token, receipt token, port, and root redacted)',
      `# dsh: ${options.dsh}`,
      '',
      ...hostLogs.flatMap(({ label, state }) => [
        `## ${label}`,
        state.log.trim().length === 0 ? '(no output)' : finalRedact(state.log.trimEnd()),
        '',
      ]),
    ].join('\n')
    const renderDumpFiles = () => Object.fromEntries(
      Object.entries(dumpFiles).map(([name, text]) => [name, finalRedact(text)]),
    )
    // First render, count checks, then add check output summary.
    const passedBeforeLeak = Object.values(checks).filter(Boolean).length
    const totalBeforeLeak = Object.keys(checks).length
    out('')
    out(`M6 WP6 summary: ${String(passedBeforeLeak)}/${String(totalBeforeLeak)} checks passed, ok=${String(allPassedBeforeLeak)}`)
    if (record.fatal !== null) out(`FAIL fatal :: ${JSON.stringify(record.fatal)}`)
    const baseFiles = () => ({
      'baseline.json': renderBaseline(),
      'comparison.json': renderComparison(),
      'transcript.json': renderTranscript(null),
      'host-log.txt': renderHostLog(),
      'wp-m6-output.txt': renderOutput(null),
      ...renderDumpFiles(),
    })
    mkdirSync(options.evidence, { recursive: true })
    for (const [name, text] of Object.entries(baseFiles())) {
      writeFileSync(join(options.evidence, name), text)
    }
    const scanNames = [
      'baseline.json', 'comparison.json', 'transcript.json', 'host-log.txt', 'wp-m6-output.txt',
      ...Object.keys(dumpFiles),
    ]
    const scanWritten = () => {
      const leaks = []
      for (const name of scanNames) {
        const text = readFileSync(join(options.evidence, name), 'utf8')
        for (const leak of scanForLeaks(text, secrets, roots)) leaks.push({ file: name, ...leak })
      }
      return leaks
    }
    let leaks = scanWritten()
    const leakScanFailed = leaks.length > 0
    checks['evidence/zeroLeaksAfterWrite'] = !leakScanFailed
    ensurePhase('evidence', 'Evidence files')
    phaseRecords.evidence = { label: 'Evidence files', checks: { zeroLeaksAfterWrite: !leakScanFailed, leakedFiles: leaks.map((leak) => leak.file) } }
    const leakScan = {
      filesScanned: scanNames,
      patternCount: 4 + secrets.length + roots.length,
      leaks,
      leakFree: !leakScanFailed,
      readBackScanned: true,
    }
    const finalPassedCount = Object.values(checks).filter(Boolean).length
    const finalTotalCount = Object.keys(checks).length
    record.ok = record.fatal === null && Object.values(checks).every(Boolean)
    const leakLine = `${leakScanFailed ? 'FAIL' : 'PASS'} [evidence] zeroLeaksAfterWrite :: ${JSON.stringify({ filesScanned: scanNames.length, leaks: leaks.length, patterns: leakScan.patternCount })}`
    const summaryLine = `M6 WP6 summary: ${String(finalPassedCount)}/${String(finalTotalCount)} checks passed, ok=${String(record.ok)}`
    const refreshedLines = lines.filter((line) => !line.startsWith('M6 WP6 summary: ') && !line.startsWith('FAIL fatal ::') && !line.startsWith('PASS [evidence] zeroLeaksAfterWrite') && !line.startsWith('FAIL [evidence] zeroLeaksAfterWrite'))
    refreshedLines.push('', leakLine, summaryLine)
    if (record.fatal !== null) refreshedLines.push(`FAIL fatal :: ${JSON.stringify(record.fatal)}`)
    const finalOutput = `${refreshedLines.join('\n')}\n`
    writeFileSync(join(options.evidence, 'transcript.json'), renderTranscript(leakScan))
    writeFileSync(join(options.evidence, 'wp-m6-output.txt'), finalRedact(finalOutput))
    // Second read-back scan of the final transcript and output (no leaked text stored in transcript).
    leaks = scanWritten()
    if (leaks.length > 0) {
      process.stderr.write(`M6 WP6 leak rescan failed: ${JSON.stringify(leaks.map((leak) => ({ file: leak.file, pattern: leak.pattern, occurrences: leak.occurrences })))}\n`)
      record.ok = false
      process.exitCode = 1
    } else {
      process.exitCode = record.ok ? 0 : 1
    }
    process.stdout.write(`${leakLine}\n${summaryLine}\n`)
  }
}

/** Read the dsh version from the cached phase environment if present. */
function versionOfDsh(options) {
  const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
  return (version.stdout ?? '').trim()
}

main().catch((error) => {
  process.stderr.write(`M6 WP6 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
