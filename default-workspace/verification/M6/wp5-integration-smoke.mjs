/**
 * M6 WP5: isolated-host smoke for @matter/plugin-integration generic links and
 * the built-in example provider.
 *
 * Assembles an isolated profile with @matter/item-controller and
 * @matter/plugin-integration configured with a loopback fake external system
 * endpoint, boots the real DSH host with its own HOME/DSH_HOME, verifies the
 * bundle row and endpoint config through --dump-config, creates an Item and a
 * link through the real Gateway, lists links, syncs state/summary/timestamps,
 * exercises provider failure mapping (HTTP 500 branch and unreachable fixture)
 * while preserving the stored link, unlinks the link, and confirms a later
 * sync maps to integration/link-not-found. All launch tokens, cookies, ports,
 * and absolute isolated roots are redacted; the script stops the host and
 * fixture processes and removes its temporary root.
 *
 * Usage: node default-workspace/verification/M6/wp5-integration-smoke.mjs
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
const INTEGRATION_DIR = join(REPO, 'packages', 'plugins', 'integration')
const INTEGRATION_PACKAGE = '@matter/plugin-integration'
const INTEGRATION_ROW = pluginRowId(INTEGRATION_PACKAGE)
const FIXTURE = join(SCRIPTS_DIR, 'fixtures', 'fake-integration-system.mjs')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm6-wp5-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const PROFILE_NAME = 'm2a'
const STARTUP_TIMEOUT_MS = 90_000
const WAIT_TIMEOUT_MS = 10_000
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
      if (typeof secret === 'string' && secret.length >= 4) out = out.split(secret).join('<redacted>')
    }
    for (const root of roots) {
      if (typeof root === 'string' && root.length > 1) out = out.split(root).join('<isolated-root>')
    }
    return out
      .replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:<redacted-port>')
      .replace(/\b127\.0\.0\.1:\d+/g, '127.0.0.1:<redacted-port>')
      .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
      .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/g, 'Bearer <redacted>')
      .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
  }
}

function createRpc(base, auth, rpcCalls, tag) {
  let counter = 0
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `${tag}-${String(counter)}`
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

async function startFixture(secrets) {
  const child = spawn(process.execPath, [FIXTURE], {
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
  while (Date.now() - startedAt < WAIT_TIMEOUT_MS) {
    if (state.exited) throw new Error(`fake integration system exited before printing endpoint: ${state.log}`)
    const newline = state.log.indexOf('\n')
    if (newline >= 0) {
      const parsed = JSON.parse(state.log.slice(0, newline))
      launched = { port: Number(parsed.port), endpoint: String(parsed.endpoint) }
      break
    }
    await sleep(25)
  }
  if (launched === null) {
    await stopChild(state)
    throw new Error(`timed out waiting for fake integration system endpoint: ${state.log}`)
  }
  return { ...launched, state }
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
    await stopChild(state)
    throw new Error(`${label}: timed out waiting for the dsh web URL: ${state.log.slice(-1500)}`)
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
    if (index >= 0 && pair.slice(index + 1).length >= 4) secrets.push(pair.slice(index + 1))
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

async function stopChild(state) {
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
  const block = [lines[index]]
  for (let cursor = index + 1; cursor < lines.length && cursor < index + 12; cursor += 1) {
    const line = lines[cursor]
    if (line.startsWith('- ') || line.startsWith('# ==')) break
    block.push(line)
  }
  return block.join('\n')
}

function itemRequest(title) {
  return { title }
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
    items: {},
    rpcs: [],
    links: {},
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
  let fixture = null
  try {
    if (!existsSync(options.dsh)) throw new Error(`DSH CLI not found at ${options.dsh}`)
    if (!existsSync(FIXTURE)) throw new Error(`missing fake integration system fixture at ${FIXTURE}`)
    if (!existsSync(join(INTEGRATION_DIR, 'lib', 'host.js'))) {
      throw new Error(`missing ${join(INTEGRATION_DIR, 'lib', 'host.js')}; build the plugin first`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.env = {
      dsh: options.dsh,
      dshVersion: (version.stdout ?? '').trim(),
      node: process.version,
    }
    rawOut('# M6 WP5 isolated host integration smoke')
    out(`dsh: ${options.dsh} (${record.env.dshVersion})`)
    out(`node: ${process.version}`)
    out(`plugins: ${INTEGRATION_PACKAGE}`)
    out('')

    fixture = await startFixture(secrets)
    out(`fake integration system: endpoint=http://127.0.0.1:${String(fixture.port)}/issue`)

    rmSync(root, { recursive: true, force: true })
    const paths = assembleHost({
      root,
      repo: REPO,
      plugins: [INTEGRATION_PACKAGE],
      pluginConfigs: {
        [INTEGRATION_PACKAGE]: { exampleEndpoint: fixture.endpoint },
      },
    })
    const dump = dumpConfig(options, paths)
    const integrationRow = rowBlock(dump.stdout, INTEGRATION_ROW)
    record.mount = { integrationRow }
    out('')
    out('## Bundle row (--dump-config excerpt)')
    out('```yaml')
    out(integrationRow || '(integration row not found)')
    out('```')
    check(
      'dumpConfigShowsPluginRowWithEndpoint',
      dump.status === 0
        && integrationRow.includes(`- id: ${INTEGRATION_ROW}`)
        && integrationRow.includes(`name: '${INTEGRATION_PACKAGE}/host'`)
        && integrationRow.includes('exampleEndpoint')
        && integrationRow.includes('/issue'),
      { status: dump.status, stderr: dump.stderr.trim().slice(0, 300) },
    )

    const boot = await bootHost(options, paths, 'wp5', secrets)
    host = boot.state
    check(
      'hostBootAndCookie',
      boot.startupMs < STARTUP_TIMEOUT_MS
        && boot.connectStatus >= 300 && boot.connectStatus < 400
        && boot.setCookieCount > 0,
      { startupMs: boot.startupMs, connectStatus: boot.connectStatus, setCookieCount: boot.setCookieCount },
    )
    const ownerRpc = createRpc(boot.base, { cookie: boot.cookie }, record.rpcs, 'm6-wp5-owner')
    const listLinks = async (request) => ownerRpc.valueOf(
      await ownerRpc.call('matterIntegrations', 'listLinks', request === undefined ? {} : { request }),
      'matterIntegrations/listLinks',
    )

    out('')
    out('## Owner creates an Item and links it to the example provider')
    const item = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'create', { request: itemRequest('Integration Smoke Item') }),
      'matterItems/create',
    )
    record.items.first = { id: item.id, title: item.title }
    out(`created item: id=${String(item.id)} title=${String(item.title)}`)
    const linkEntry = await ownerRpc.call('matterIntegrations', 'linkItem', {
      itemId: item.id,
      request: { provider: 'example', externalId: 'EXT-1', url: 'https://example.test/issue/1' },
    })
    const link = ownerRpc.valueOf(linkEntry, 'matterIntegrations/linkItem')
    record.links.created = link
    out(`created link: ${JSON.stringify(link)}`)
    check(
      'linkItemCreatesExampleLink',
      link?.id === 'LNK-1'
        && link?.itemId === item.id
        && link?.provider === 'example'
        && link?.externalId === 'EXT-1'
        && link?.url === 'https://example.test/issue/1'
        && typeof link?.createdAt === 'number'
        && typeof link?.updatedAt === 'number'
        && link?.state === undefined
        && link?.lastSyncedAt === undefined,
      link,
    )

    out('')
    out('## listLinks returns the created link')
    const listed = await listLinks()
    record.links.listed = listed
    out(`listed links: ${JSON.stringify(listed)}`)
    check(
      'listLinksReturnsCreatedLink',
      listed?.links?.length === 1
        && listed.links[0]?.id === 'LNK-1'
        && listed.links[0]?.externalId === 'EXT-1'
        && listed.next === undefined,
      listed,
    )

    out('')
    out('## syncLink gets state and summary from the fake external system')
    const synced = ownerRpc.valueOf(
      await ownerRpc.call('matterIntegrations', 'syncLink', { linkId: 'LNK-1' }),
      'matterIntegrations/syncLink',
    )
    record.links.synced = synced
    out(`synced link: ${JSON.stringify(synced)}`)
    check(
      'syncLinkUpdatesStateSummaryAndTimestamps',
      synced?.id === 'LNK-1'
        && synced?.state === 'in-progress'
        && synced?.summary === 'Fake status for example/EXT-1'
        && typeof synced?.lastSyncedAt === 'number'
        && typeof synced?.updatedAt === 'number'
        && synced.updatedAt === synced.lastSyncedAt
        && synced.createdAt === link.createdAt,
      synced,
    )

    out('')
    out('## Failed sync maps integration/provider-failed and keeps link state')
    const failingLink = ownerRpc.valueOf(
      await ownerRpc.call('matterIntegrations', 'linkItem', {
        itemId: item.id,
        request: { provider: 'example', externalId: 'fail-500-1' },
      }),
      'matterIntegrations/linkItem failing',
    )
    record.links.failing = failingLink
    const failedSync = await ownerRpc.call('matterIntegrations', 'syncLink', { linkId: failingLink.id })
    record.links.failedSync = failedSync
    out(`failed sync result: ${JSON.stringify(failedSync.error)}`)
    const afterFailing = await listLinks()
    const storedFailing = afterFailing.links.find((entry) => entry.id === failingLink.id)
    const storedSynced = afterFailing.links.find((entry) => entry.id === 'LNK-1')
    record.links.afterFailing = { storedFailing, storedSynced }
    check(
      'failedSyncMapsProviderFailedAndPreservesLink',
      failedSync.ok === false
        && failedSync.error?.code === 'integration/provider-failed'
        && failedSync.error?.details?.linkId === 'LNK-2'
        && failedSync.error?.details?.provider === 'example'
        && failedSync.error?.details?.reason === 'unexpected-status'
        && storedFailing?.state === undefined
        && storedFailing?.summary === undefined
        && storedFailing?.lastSyncedAt === undefined
        && storedFailing?.updatedAt === failingLink.updatedAt
        && storedSynced?.state === 'in-progress'
        && storedSynced?.lastSyncedAt === synced.lastSyncedAt,
      { error: failedSync.error, storedFailing, storedSynced },
    )

    out('')
    out('## Network failure maps provider-failed and keeps previously synced state')
    await stopChild(fixture.state)
    check('fixtureChildStopped', fixture.state.exited === true, fixture.state.exit ?? {})
    const networkFailure = await ownerRpc.call('matterIntegrations', 'syncLink', { linkId: 'LNK-1' })
    record.links.networkFailure = networkFailure
    out(`network failure result: ${JSON.stringify(networkFailure.error)}`)
    const afterNetworkFailure = await listLinks()
    const preserved = afterNetworkFailure.links.find((entry) => entry.id === 'LNK-1')
    record.links.preserved = preserved
    check(
      'networkFailurePreservesSyncedState',
      networkFailure.ok === false
        && networkFailure.error?.code === 'integration/provider-failed'
        && networkFailure.error?.details?.reason === 'network-error'
        && preserved?.state === 'in-progress'
        && preserved?.summary === 'Fake status for example/EXT-1'
        && preserved?.lastSyncedAt === synced.lastSyncedAt
        && preserved?.updatedAt === synced.updatedAt,
      { error: networkFailure.error, preserved },
    )

    out('')
    out('## unlinkLink returns the original record and removes the link')
    const unlinked = ownerRpc.valueOf(
      await ownerRpc.call('matterIntegrations', 'unlinkLink', { linkId: 'LNK-1' }),
      'matterIntegrations/unlinkLink',
    )
    record.links.unlinked = unlinked
    out(`unlinked link: ${JSON.stringify(unlinked)}`)
    check(
      'unlinkReturnsOriginalRecord',
      unlinked?.id === 'LNK-1'
        && unlinked?.state === preserved?.state
        && unlinked?.summary === preserved?.summary
        && unlinked?.lastSyncedAt === preserved?.lastSyncedAt
        && unlinked?.updatedAt === preserved?.updatedAt,
      unlinked,
    )
    const afterUnlink = await listLinks()
    record.links.afterUnlink = afterUnlink
    check(
      'listLinksAfterUnlinkRemovesLink',
      afterUnlink.links.length === 1 && afterUnlink.links[0]?.id === 'LNK-2',
      afterUnlink,
    )
    const syncAfterUnlink = await ownerRpc.call('matterIntegrations', 'syncLink', { linkId: 'LNK-1' })
    record.links.syncAfterUnlink = syncAfterUnlink
    out(`sync after unlink result: ${JSON.stringify(syncAfterUnlink.error)}`)
    check(
      'syncAfterUnlinkMapsLinkNotFound',
      syncAfterUnlink.ok === false
        && syncAfterUnlink.error?.code === 'integration/link-not-found'
        && syncAfterUnlink.error?.details?.linkId === 'LNK-1',
      syncAfterUnlink.error,
    )

    out('')
    await stopChild(host)
    check('hostStopped', host.exited === true, host.exit ?? {})
    host = null
    out('')
  } catch (error) {
    check('noFatalError', false, { name: error?.name ?? 'Error', message: String(error?.message ?? error) })
  } finally {
    await stopChild(host)
    await stopChild(fixture?.state)
    const cleaned = {}
    for (const rootDir of roots) {
      if (!options.keep) rmSync(rootDir, { recursive: true, force: true })
      cleaned[rootDir] = !existsSync(rootDir)
    }
    const allCleaned = Object.values(cleaned).every(Boolean)
    if (!options.keep) {
      check(
        'isolatedRootCleaned',
        allCleaned,
        { roots: Object.keys(cleaned).map(() => '<isolated-root>'), cleaned: Object.values(cleaned) },
      )
    }
    redact = createRedactor(secrets, roots)
    const passed = Object.values(checks).filter(Boolean).length
    const total = Object.keys(checks).length
    out('')
    out(`M6 WP5 smoke summary: ${String(passed)}/${String(total)} checks passed, ok=${String(passed === total)}`)
    let evidenceText = `${redact(lines.join('\n'))}\n`
    const leakScan = {
      bearer: /Bearer\s+(?!<redacted>)[A-Za-z0-9._~+\/=-]+/.test(evidenceText),
      cookie: /dsh-auth-[A-Za-z0-9]/.test(evidenceText),
      token: /token=(?!<redacted>)[A-Za-z0-9._~-]+/.test(evidenceText),
      port: /127\.0\.0\.1:\d+/.test(evidenceText),
    }
    const leakFree = !leakScan.bearer && !leakScan.cookie && !leakScan.token && !leakScan.port
    out(`redaction scan: ${JSON.stringify(leakScan)} leakFree=${String(leakFree)}`)
    evidenceText = `${redact(lines.join('\n'))}\n`
    mkdirSync(options.evidence, { recursive: true })
    const evidencePath = join(options.evidence, 'wp5-integration-smoke.txt')
    writeFileSync(evidencePath, evidenceText)
    const reread = readFileSync(evidencePath, 'utf8')
    const rereadClean = !/dsh-auth-[A-Za-z0-9]/.test(reread)
      && !/Bearer\s+(?!<redacted>)[A-Za-z0-9._~+\/=-]+/.test(reread)
      && !/token=(?!<redacted>)[A-Za-z0-9._~-]+/.test(reread)
      && !/127\.0\.0\.1:\d+/.test(reread)
    process.stdout.write(`evidence: ${evidencePath}\n`)
    if (passed !== total || !leakFree || !rereadClean) process.exitCode = 1
  }
}

main().catch((error) => {
  process.stderr.write(`M6 WP5 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
