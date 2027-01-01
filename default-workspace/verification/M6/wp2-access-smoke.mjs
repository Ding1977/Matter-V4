/**
 * M6 WP2: isolated-host smoke for @matter/plugin-access member principal,
 * Bearer provider, policy deny, SSE rejection, and revocation.
 *
 * Assembles an isolated profile with @matter/item-controller and
 * @matter/plugin-access, boots the real DSH host with its own HOME/DSH_HOME,
 * verifies the bundle row through --dump-config, drives owner member creation,
 * member RPC calls through the real Gateway, and revocation. All launch
 * tokens, member tokens, cookies, and absolute isolated roots are redacted;
 * the script stops the host and removes its temporary root.
 *
 * Usage: node default-workspace/verification/M6/wp2-access-smoke.mjs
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
const PLUGIN_DIR = join(REPO, 'packages', 'plugins', 'access')
const PLUGIN_PACKAGE = '@matter/plugin-access'
const PLUGIN_ROW = pluginRowId(PLUGIN_PACKAGE)
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm6-wp2-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const PROFILE_NAME = 'm2a'
const STARTUP_TIMEOUT_MS = 90_000
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const MEMBER_TOKEN_LEAK = /mat_[A-Za-z0-9_-]{43}/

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
      .replace(/mat_[A-Za-z0-9_-]{43}/g, '<member-token>')
  }
}

function createRpc(base, auth, rpcCalls) {
  let counter = 0
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `m6-wp2-${String(counter)}`
    const headers = {
      'content-type': 'application/json',
      origin: base,
      ...auth,
    }
    const response = await fetch(`${base}/api/${namespace}/${method}`, {
      method: 'POST',
      headers,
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
    secrets.push(pair)
    const index = pair.indexOf('=')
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
  const index = lines.findIndex((line) => line === `- id: ${rowId}`)
  if (index < 0) return ''
  return lines.slice(index, index + 4).join('\n')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const root = options.root
  const roots = [root]
  const secrets = []
  const lines = []
  const checks = {}
  const record = {
    env: {},
    mount: {},
    rpcs: [],
    member: {},
    sse: {},
    revocation: {},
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
    rawOut('# M6 WP2 isolated host access smoke')
    out(`dsh: ${options.dsh} (${record.env.dshVersion})`)
    out(`node: ${process.version}`)
    out(`plugin: ${PLUGIN_PACKAGE} (packages/plugins/access)`)
    out('')

    rmSync(root, { recursive: true, force: true })
    const paths = assembleHost({ root, repo: REPO, plugins: [PLUGIN_PACKAGE] })
    const dump = dumpConfig(options, paths)
    const row = rowBlock(dump.stdout, PLUGIN_ROW)
    record.mount.row = row
    out('## Bundle row (--dump-config excerpt)')
    out('```yaml')
    out(row || '(row not found)')
    out('```')
    check(
      'dumpConfigShowsPluginRow',
      dump.status === 0
        && row.includes(`- id: ${PLUGIN_ROW}`)
        && row.includes(`name: '${PLUGIN_PACKAGE}/host'`)
        && row.includes('config: {}'),
      { status: dump.status, stderr: dump.stderr.trim().slice(0, 300) },
    )

    const boot = await bootHost(options, paths, 'wp2', secrets)
    host = boot.state
    check(
      'hostBootAndCookie',
      boot.startupMs < STARTUP_TIMEOUT_MS
        && boot.connectStatus >= 300 && boot.connectStatus < 400
        && boot.setCookieCount > 0,
      { startupMs: boot.startupMs, connectStatus: boot.connectStatus, setCookieCount: boot.setCookieCount },
    )
    const ownerRpc = createRpc(boot.base, { cookie: boot.cookie }, record.rpcs)
    const memberRpc = createRpc(boot.base, {}, record.rpcs)

    rawOut('')
    rawOut('## Owner creates a member')
    const created = ownerRpc.valueOf(
      await ownerRpc.call('matterAccess', 'createMember', { request: { name: 'Smoke Member' } }),
      'matterAccess/createMember',
    )
    const token = created.token
    if (typeof token === 'string') secrets.push(token)
    record.member = {
      memberId: created.member?.id,
      name: created.member?.name,
      tokenLength: typeof token === 'string' ? token.length : null,
      tokenPrefixValid: typeof token === 'string' && token.startsWith('mat_'),
      tokenPatternValid: typeof token === 'string' && MEMBER_TOKEN_LEAK.test(token),
      tokenReturnedOnce: Object.hasOwn(created, 'token'),
    }
    out(`createMember: memberId=${String(record.member.memberId)} name=${String(record.member.name)} tokenLength=${String(record.member.tokenLength)} tokenPrefixValid=${String(record.member.tokenPrefixValid)}`)
    check(
      'ownerCreateMemberReturnsTokenOnce',
      created.member?.id === 'MEM-1'
        && created.member?.name === 'Smoke Member'
        && typeof token === 'string'
        && token.length === 47
        && token.startsWith('mat_')
        && MEMBER_TOKEN_LEAK.test(token),
      record.member,
    )
    const listed = ownerRpc.valueOf(await ownerRpc.call('matterAccess', 'listMembers', {}), 'matterAccess/listMembers')
    check(
      'memberListingNeverContainsToken',
      Array.isArray(listed)
        && listed.length === 1
        && listed[0]?.id === 'MEM-1'
        && !Object.hasOwn(listed[0] ?? {}, 'token')
        && !JSON.stringify(listed).includes(token),
      { listedCount: listed.length, keys: Object.keys(listed[0] ?? {}) },
    )

    rawOut('')
    rawOut('## Member RPC calls through the Gateway')
    const memberHeaders = { authorization: `Bearer ${token}` }
    const memberRpcWithBearer = createRpc(boot.base, memberHeaders, record.rpcs)
    const whoami = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterAccess', 'whoami', {}),
      'matterAccess/whoami (member)',
    )
    record.member.whoami = whoami
    out(`member whoami: ${JSON.stringify(whoami)}`)
    check(
      'memberWhoamiMapsToUserActor',
      whoami?.actor === 'user:MEM-1' && whoami?.kind === 'member' && whoami?.id === 'MEM-1',
      whoami,
    )
    const listCall = await memberRpcWithBearer.call('matterItems', 'list', {})
    record.member.listOk = listCall.ok
    check('memberCanCallMatterItemsList', listCall.ok === true, { httpStatus: listCall.httpStatus })
    const updateCall = await memberRpcWithBearer.call('matterItems', 'update', {
      id: 'ITEM-1',
      request: { title: 'Denied' },
    })
    record.member.updateDenied = updateCall
    check(
      'memberMatterItemsUpdateDenied',
      updateCall.ok === false
        && updateCall.error?.code === 'remote-access/denied'
        && updateCall.error?.details?.action === 'matterItems/update'
        && updateCall.error?.details?.reason === 'no-allow',
      { httpStatus: updateCall.httpStatus, error: updateCall.error },
    )
    const createMemberDenied = await memberRpcWithBearer.call('matterAccess', 'createMember', {
      request: { name: 'Forbidden' },
    })
    check(
      'memberMatterAccessCreateMemberDenied',
      createMemberDenied.ok === false
        && createMemberDenied.error?.code === 'remote-access/denied'
        && createMemberDenied.error?.details?.action === 'matterAccess/createMember',
      { httpStatus: createMemberDenied.httpStatus, error: createMemberDenied.error },
    )

    rawOut('')
    rawOut('## Provider rejects non-Matter-RPC paths')
    const sse = await fetch(`${boot.base}/api/v1/events`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, origin: boot.base, accept: 'text/event-stream' },
    })
    record.sse.status = sse.status
    await sse.text()
    out(`member GET /api/v1/events -> ${String(sse.status)}`)
    check('memberSseRejected', sse.status === 401, { status: sse.status })
    const sessionList = await fetch(`${boot.base}/api/session/list`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin: boot.base },
      body: JSON.stringify({ type: 'client-request', rpcId: 'm6-wp2-session', method: 'session/list', payload: { args: {} } }),
    })
    record.sse.sessionListStatus = sessionList.status
    await sessionList.text()
    out(`member POST /api/session/list -> ${String(sessionList.status)}`)
    check('memberNonMatterNamespaceRejected', sessionList.status === 401, { status: sessionList.status })

    rawOut('')
    rawOut('## Revocation')
    const revoked = ownerRpc.valueOf(
      await ownerRpc.call('matterAccess', 'revokeMember', { request: { memberId: 'MEM-1' } }),
      'matterAccess/revokeMember',
    )
    record.revocation.member = { id: revoked.id, revokedAt: revoked.revokedAt }
    check(
      'ownerRevokeMemberSetsRevokedAt',
      revoked.id === 'MEM-1' && typeof revoked.revokedAt === 'number',
      record.revocation,
    )
    const revokedWhoami = await memberRpcWithBearer.call('matterAccess', 'whoami', {})
    record.revocation.whoamiHttpStatus = revokedWhoami.httpStatus
    record.revocation.whoamiOk = revokedWhoami.ok
    out(`revoked member POST /api/matterAccess/whoami -> http ${String(revokedWhoami.httpStatus)} ok=${String(revokedWhoami.ok)}`)
    check('revokedMemberTokenRejected401', revokedWhoami.httpStatus === 401 && revokedWhoami.ok === false, revokedWhoami)
    const ownerWhoami = ownerRpc.valueOf(await ownerRpc.call('matterAccess', 'whoami', {}), 'matterAccess/whoami (owner)')
    check(
      'ownerCallsUnchangedAfterRevocation',
      ownerWhoami?.actor === 'user:owner' && ownerWhoami?.kind === 'owner',
      ownerWhoami,
    )

    rawOut('')
    await stopHost(host)
    check('hostStopped', host.exited === true, host.exit ?? {})
    host = null
    rawOut('')
  } catch (error) {
    check('noFatalError', false, { name: error?.name ?? 'Error', message: String(error?.message ?? error) })
  } finally {
    await stopHost(host)
    const cleaned = {}
    for (const rootDir of roots) {
      if (!options.keep) rmSync(rootDir, { recursive: true, force: true })
      cleaned[rootDir] = !existsSync(rootDir)
    }
    const allCleaned = Object.values(cleaned).every(Boolean)
    if (!options.keep) {
      check('isolatedRootCleaned', allCleaned, { roots: Object.keys(cleaned).map(() => '<isolated-root>'), cleaned: Object.values(cleaned) })
    }
    redact = createRedactor(secrets, roots)
    const passed = Object.values(checks).filter(Boolean).length
    const total = Object.keys(checks).length
    out('')
    out(`M6 WP2 smoke summary: ${String(passed)}/${String(total)} checks passed, ok=${String(passed === total)}`)
    let evidenceText = `${redact(lines.join('\n'))}\n`
    const leakScan = {
      memberToken: MEMBER_TOKEN_LEAK.test(evidenceText),
      bearer: /Bearer\s+(?!<redacted>)[A-Za-z0-9._~+\/=-]+/.test(evidenceText),
      cookie: /dsh-auth-[A-Za-z0-9]/.test(evidenceText),
    }
    const leakFree = !leakScan.memberToken && !leakScan.bearer && !leakScan.cookie
    out(`redaction scan: ${JSON.stringify(leakScan)} leakFree=${String(leakFree)}`)
    evidenceText = `${redact(lines.join('\n'))}\n`
    mkdirSync(options.evidence, { recursive: true })
    const evidencePath = join(options.evidence, 'wp2-access-smoke.txt')
    writeFileSync(evidencePath, evidenceText)
    const reread = readFileSync(evidencePath, 'utf8')
    const rereadClean = !MEMBER_TOKEN_LEAK.test(reread) && !/dsh-auth-[A-Za-z0-9]/.test(reread)
    process.stdout.write(`evidence: ${evidencePath}\n`)
    if (passed !== total || !leakFree || !rereadClean) process.exitCode = 1
  }
}

main().catch((error) => {
  process.stderr.write(`M6 WP2 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
