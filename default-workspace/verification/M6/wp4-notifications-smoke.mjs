/**
 * M6 WP4: isolated-host smoke for @matter/plugin-notifications decision watcher,
 * built-in memory adapter records, dedupe, answered filtering, and ack.
 *
 * Assembles an isolated profile with @matter/item-controller and
 * @matter/plugin-notifications, boots the real DSH host with its own
 * HOME/DSH_HOME, verifies the bundle row through --dump-config, creates open
 * decision Items through the real Gateway, waits for the poll interval, checks
 * that memory notifications appear once per decision/channel, verifies
 * answered decisions and updates are not delivered, exercises list pagination
 * and idempotent ack, and confirms no extra kernel events are written. All
 * launch tokens, cookies, and absolute isolated roots are redacted; the script
 * stops the host and removes its temporary root.
 *
 * Usage: node default-workspace/verification/M6/wp4-notifications-smoke.mjs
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
const NOTIFICATIONS_DIR = join(REPO, 'packages', 'plugins', 'notifications')
const NOTIFICATIONS_PACKAGE = '@matter/plugin-notifications'
const NOTIFICATIONS_ROW = pluginRowId(NOTIFICATIONS_PACKAGE)
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm6-wp4-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const PROFILE_NAME = 'm2a'
const STARTUP_TIMEOUT_MS = 90_000
const POLL_WAIT_MS = 400
const WAIT_TIMEOUT_MS = 6_000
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

function decisionRequest(title, state = 'open') {
  return {
    title,
    capabilities: ['decision'],
    fields: {
      decision: {
        kind: 'decision',
        state,
        prompt: 'Approve this decision?',
        options: ['yes', 'no'],
      },
    },
  }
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
    notifications: {},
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
    if (!existsSync(join(NOTIFICATIONS_DIR, 'lib', 'host.js'))) {
      throw new Error(`missing ${join(NOTIFICATIONS_DIR, 'lib', 'host.js')}; build the plugin first`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.env = {
      dsh: options.dsh,
      dshVersion: (version.stdout ?? '').trim(),
      node: process.version,
    }
    rawOut('# M6 WP4 isolated host notifications smoke')
    out(`dsh: ${options.dsh} (${record.env.dshVersion})`)
    out(`node: ${process.version}`)
    out(`plugins: ${NOTIFICATIONS_PACKAGE}`)
    out('')

    rmSync(root, { recursive: true, force: true })
    const paths = assembleHost({ root, repo: REPO, plugins: [NOTIFICATIONS_PACKAGE] })
    const dump = dumpConfig(options, paths)
    const notificationsRow = rowBlock(dump.stdout, NOTIFICATIONS_ROW)
    record.mount = { notificationsRow }
    out('## Bundle rows (--dump-config excerpt)')
    out('```yaml')
    out(notificationsRow || '(notifications row not found)')
    out('```')
    check(
      'dumpConfigShowsPluginRow',
      dump.status === 0
        && notificationsRow.includes(`- id: ${NOTIFICATIONS_ROW}`)
        && notificationsRow.includes(`name: '${NOTIFICATIONS_PACKAGE}/host'`)
        && notificationsRow.includes('config: {}'),
      { status: dump.status, stderr: dump.stderr.trim().slice(0, 300) },
    )

    const boot = await bootHost(options, paths, 'wp4', secrets)
    host = boot.state
    check(
      'hostBootAndCookie',
      boot.startupMs < STARTUP_TIMEOUT_MS
        && boot.connectStatus >= 300 && boot.connectStatus < 400
        && boot.setCookieCount > 0,
      { startupMs: boot.startupMs, connectStatus: boot.connectStatus, setCookieCount: boot.setCookieCount },
    )
    const ownerRpc = createRpc(boot.base, { cookie: boot.cookie }, record.rpcs, 'm6-wp4-owner')
    const listNotifications = async (request) => ownerRpc.valueOf(
      await ownerRpc.call('matterNotifications', 'list', request === undefined ? {} : { request }),
      'matterNotifications/list',
    )
    const waitForNotification = async (predicate) => {
      const deadline = Date.now() + WAIT_TIMEOUT_MS
      for (;;) {
        const page = await listNotifications()
        if (predicate(page.notifications ?? [])) return page
        if (Date.now() > deadline) return page
        await sleep(100)
      }
    }

    rawOut('')
    rawOut('## Owner creates an open decision and memory notification appears')
    const item1 = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'create', { request: decisionRequest('Notification Decision 1') }),
      'matterItems/create',
    )
    record.items.first = { id: item1.id, title: item1.title }
    out(`created decision1: id=${String(item1.id)} title=${String(item1.title)}`)
    const page1 = await waitForNotification((notifications) =>
      notifications.some((notification) => notification.decisionItemId === item1.id))
    const firstRecords = page1.notifications.filter((notification) => notification.decisionItemId === item1.id)
    record.notifications.first = firstRecords
    out(`decision1 notifications: ${JSON.stringify(firstRecords)}`)
    check(
      'openDecisionGetsMemoryNotification',
      firstRecords.length === 1
        && typeof firstRecords[0]?.id === 'string'
        && firstRecords[0]?.id.startsWith('NTF-')
        && firstRecords[0]?.kind === 'decision-open'
        && firstRecords[0]?.channel === 'memory'
        && firstRecords[0]?.status === 'delivered'
        && typeof firstRecords[0]?.createdAt === 'number',
      firstRecords,
    )

    rawOut('')
    rawOut('## Dedupe on updates and a second decision gets its own record')
    ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'update', {
        id: item1.id,
        request: { title: 'Notification Decision 1 Updated' },
      }),
      'matterItems/update',
    )
    await sleep(POLL_WAIT_MS)
    const afterUpdate = await listNotifications()
    const firstAfterUpdate = afterUpdate.notifications.filter((notification) => notification.decisionItemId === item1.id)
    record.notifications.afterUpdate = firstAfterUpdate
    check(
      'decisionUpdateDoesNotDuplicate',
      firstAfterUpdate.length === 1 && firstAfterUpdate[0]?.id === firstRecords[0]?.id,
      firstAfterUpdate,
    )

    const item2 = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'create', { request: decisionRequest('Notification Decision 2') }),
      'matterItems/create',
    )
    record.items.second = { id: item2.id, title: item2.title }
    const page2 = await waitForNotification((notifications) =>
      notifications.some((notification) => notification.decisionItemId === item2.id))
    const secondRecords = page2.notifications.filter((notification) => notification.decisionItemId === item2.id)
    const firstStill = page2.notifications.filter((notification) => notification.decisionItemId === item1.id)
    record.notifications.second = secondRecords
    check(
      'secondDecisionGetsOwnRecordWithoutDuplicatingFirst',
      secondRecords.length === 1
        && secondRecords[0]?.id !== firstRecords[0]?.id
        && secondRecords[0]?.status === 'delivered'
        && secondRecords[0]?.channel === 'memory'
        && firstStill.length === 1,
      { secondRecords, firstCount: firstStill.length },
    )

    rawOut('')
    rawOut('## List pagination and ack idempotency')
    const paginated1 = ownerRpc.valueOf(
      await ownerRpc.call('matterNotifications', 'list', { request: { limit: 1 } }),
      'matterNotifications/list page 1',
    )
    const paginated2 = ownerRpc.valueOf(
      await ownerRpc.call('matterNotifications', 'list', {
        request: { limit: 1, cursor: paginated1.next },
      }),
      'matterNotifications/list page 2',
    )
    record.notifications.pagination = {
      page1Ids: paginated1.notifications?.map((notification) => notification.id),
      page1Next: paginated1.next,
      page2Ids: paginated2.notifications?.map((notification) => notification.id),
    }
    out(`pagination: ${JSON.stringify(record.notifications.pagination)}`)
    check(
      'listPaginatesInOrder',
      paginated1.notifications?.length === 1
        && paginated1.notifications[0]?.id === firstRecords[0]?.id
        && typeof paginated1.next === 'string'
        && paginated2.notifications?.length === 1
        && paginated2.notifications[0]?.id === secondRecords[0]?.id
        && paginated2.next === undefined,
      record.notifications.pagination,
    )

    const acked = ownerRpc.valueOf(
      await ownerRpc.call('matterNotifications', 'ack', { notificationId: firstRecords[0]?.id }),
      'matterNotifications/ack',
    )
    record.notifications.acked = acked
    out(`acked: ${JSON.stringify(acked)}`)
    check(
      'ackWritesAckAt',
      acked?.id === firstRecords[0]?.id && typeof acked?.ackAt === 'number',
      acked,
    )
    const ackedAgain = ownerRpc.valueOf(
      await ownerRpc.call('matterNotifications', 'ack', { notificationId: firstRecords[0]?.id }),
      'matterNotifications/ack again',
    )
    check(
      'ackIsIdempotent',
      ackedAgain?.ackAt === acked?.ackAt,
      { firstAckAt: acked?.ackAt, secondAckAt: ackedAgain?.ackAt },
    )

    const unknownAck = await ownerRpc.call('matterNotifications', 'ack', { notificationId: 'NTF-404' })
    check(
      'unknownAckMapsNotificationNotFound',
      unknownAck.ok === false
        && unknownAck.error?.code === 'notification/not-found'
        && unknownAck.error?.details?.notificationId === 'NTF-404',
      { httpStatus: unknownAck.httpStatus, error: unknownAck.error },
    )

    rawOut('')
    rawOut('## Answered decisions are not delivered and updates stay deduped')
    const item3 = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'create', { request: decisionRequest('Already Answered', 'answered') }),
      'matterItems/create answered',
    )
    record.items.answered = { id: item3.id, title: item3.title }
    await sleep(POLL_WAIT_MS)
    const afterAnswered = await listNotifications()
    const answeredRecords = afterAnswered.notifications.filter((notification) => notification.decisionItemId === item3.id)
    record.notifications.answered = answeredRecords
    check(
      'answeredDecisionIsNotDelivered',
      answeredRecords.length === 0,
      { notificationCount: afterAnswered.notifications.length, answeredRecords },
    )

    const answer1 = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'answer', { itemId: item1.id, request: { answer: 'yes' } }),
      'matterItems/answer',
    )
    record.items.firstAfterAnswer = {
      id: answer1.id,
      state: answer1.fields?.decision?.state,
      answer: answer1.fields?.decision?.answer,
    }
    ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'update', {
        id: item1.id,
        request: { title: 'Answered Decision Updated' },
      }),
      'matterItems/update answered',
    )
    await sleep(POLL_WAIT_MS)
    const afterAnswerUpdate = await listNotifications()
    const item1AfterAnswer = afterAnswerUpdate.notifications.filter(
      (notification) => notification.decisionItemId === item1.id,
    )
    record.notifications.afterAnswerUpdate = item1AfterAnswer
    check(
      'answerThenUpdateDoesNotDeliverAgain',
      answer1.fields?.decision?.state === 'answered'
        && answer1.fields?.decision?.answer === 'yes'
        && item1AfterAnswer.length === 1,
      { state: answer1.fields?.decision?.state, item1Notifications: item1AfterAnswer.length },
    )

    rawOut('')
    rawOut('## Notifications do not write kernel events or mutate decisions')
    const item4 = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'create', { request: decisionRequest('Notification Decision 4') }),
      'matterItems/create',
    )
    record.items.fourth = { id: item4.id, title: item4.title }
    await waitForNotification((notifications) =>
      notifications.some((notification) => notification.decisionItemId === item4.id))
    const item4Events = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'events', { request: { itemId: item4.id, since: 0, limit: 100 } }),
      'matterItems/events',
    )
    const item4Snapshot = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'get', { id: item4.id }),
      'matterItems/get',
    )
    record.notifications.kernelIsolation = {
      eventKinds: item4Events.events?.map((event) => event.kind),
      decisionState: item4Snapshot.fields?.decision?.state,
      rev: item4Snapshot.rev,
    }
    check(
      'notificationsAreReadOnly',
      item4Events.events?.length === 1
        && item4Events.events[0]?.kind === 'item/created'
        && item4Snapshot.fields?.decision?.state === 'open'
        && item4Snapshot.rev === item4.rev,
      record.notifications.kernelIsolation,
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
    out(`M6 WP4 smoke summary: ${String(passed)}/${String(total)} checks passed, ok=${String(passed === total)}`)
    let evidenceText = `${redact(lines.join('\n'))}\n`
    const leakScan = {
      bearer: /Bearer\s+(?!<redacted>)[A-Za-z0-9._~+\/=-]+/.test(evidenceText),
      cookie: /dsh-auth-[A-Za-z0-9]/.test(evidenceText),
      token: /token=(?!<redacted>)[A-Za-z0-9._~-]+/.test(evidenceText),
    }
    const leakFree = !leakScan.bearer && !leakScan.cookie && !leakScan.token
    out(`redaction scan: ${JSON.stringify(leakScan)} leakFree=${String(leakFree)}`)
    evidenceText = `${redact(lines.join('\n'))}\n`
    mkdirSync(options.evidence, { recursive: true })
    const evidencePath = join(options.evidence, 'wp4-notifications-smoke.txt')
    writeFileSync(evidencePath, evidenceText)
    const reread = readFileSync(evidencePath, 'utf8')
    const rereadClean = !/dsh-auth-[A-Za-z0-9]/.test(reread)
      && !/Bearer\s+(?!<redacted>)[A-Za-z0-9._~+\/=-]+/.test(reread)
      && !/token=(?!<redacted>)[A-Za-z0-9._~-]+/.test(reread)
    process.stdout.write(`evidence: ${evidencePath}\n`)
    if (passed !== total || !leakFree || !rereadClean) process.exitCode = 1
  }
}

main().catch((error) => {
  process.stderr.write(`M6 WP4 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
