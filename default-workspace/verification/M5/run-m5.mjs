/**
 * M5 WP3: isolated-host Node verification for external executors.
 *
 * Assembles a disposable HOME / DSH_HOME / profile with
 * `assembleHost({ withBots: true, withExternal: true })`, boots the real DSH
 * host, and drives owner RPC through `matterExternal` / `matterItems`. A
 * separate Node process (`fake-external-system.mjs`) acts as the external
 * system and posts receipts over real loopback HTTP to
 * `POST /api/matterExternal/callback` with no DSH cookie, authenticating only
 * with the per-task Bearer receipt token.
 *
 * Scenarios: A success with two evidence refs, B rejected/failed escalation to
 * decision Items answered from the Needs-you queue, C overdue escalation by
 * sweeper and by late receipt, D idempotency / out-of-order / illegal
 * transition / terminal rejection, E spoofing and isolation (auth, token
 * mismatch, strict body, oversize, method, RPC isolation, actor audit, token
 * leak scan). Evidence files are written even on failure; tokens, cookies, and
 * launch tokens are redacted.
 *
 * Usage: node default-workspace/verification/M5/run-m5.mjs
 *   [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--keep]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { assembleHost, isolatedEnv, PROFILE_NAME } from '../../../packages/api/item-controller/scripts/m2a-host/assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const FAKE_SCRIPT = join(SCRIPTS_DIR, 'fake-external-system.mjs')
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm5-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const STARTUP_TIMEOUT_MS = 90_000
const TASK_WAIT_TIMEOUT_MS = 5_000
const ACTOR = 'user:owner'
const EXTERNAL_ACTOR = 'external:EXT-1'
const SYSTEM_ACTOR = 'system'
const CALLBACK_PATH = '/api/matterExternal/callback'
const ALLOWED_ACTORS = [ACTOR, EXTERNAL_ACTOR, SYSTEM_ACTOR]
const CONTRACT_URL = 'https://external.example/contract-42.pdf'
const REPORT_TEXT = '验收报告：合同条款核对完成，交付满足要求。'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

/** Redact launch tokens, bearer credentials, cookies, and known secrets. */
function redact(text, secrets = []) {
  let out = String(text)
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 6) out = out.split(secret).join('<redacted>')
  }
  return out
    .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/g, 'Bearer <redacted>')
    .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
}

/** Count occurrences of each known secret in one text. */
function countSecrets(text, secrets) {
  let total = 0
  const details = []
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length < 6) continue
    let occurrences = 0
    let index = text.indexOf(secret)
    while (index !== -1) {
      occurrences += 1
      index = text.indexOf(secret, index + secret.length)
    }
    if (occurrences > 0) {
      total += occurrences
      details.push({ length: secret.length, occurrences })
    }
  }
  return { total, details }
}

/** Parse optional CLI flags. */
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

/** Whether numeric sequences are strictly ascending. */
function isAscending(values) {
  return values.every((value, index) => index === 0 || value > values[index - 1])
}

/** Build one concise summary value. */
function truncateSummary(text, max = 220) {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/** RPC helper for a DSH Web host; args is the object keyed by parameter name. */
function createRpc(base, cookie) {
  let counter = 0
  const calls = []
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `m5-${String(counter)}`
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
    } catch (_error) {
      json = { parseError: text }
    }
    const result = json?.result ?? null
    calls.push({
      namespace,
      method,
      rpcId,
      httpStatus: response.status,
      ok: result?.ok === true,
      ...(result?.ok === true ? {} : { error: result?.error ?? json }),
    })
    return result ?? { ok: false, error: { code: 'client/invalid-response', message: 'response has no result' } }
  }
  const valueOf = (result, label) => {
    if (result?.ok !== true) {
      throw new Error(`RPC ${label} failed: ${JSON.stringify(result?.error ?? result)}`)
    }
    return result.value
  }
  return { call, valueOf, calls }
}

/** Start the independent fake external system process with a line protocol. */
function startFakeExternalSystem(scriptPath, base) {
  const child = spawn(process.execPath, [scriptPath, '--base', base], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const state = { child, stderr: '', calls: [], exited: false, exit: null }
  let buffer = ''
  let readyResolve
  let readyReject
  const ready = new Promise((resolveReady, rejectReady) => {
    readyResolve = resolveReady
    readyReject = rejectReady
  })
  const pending = new Map()
  let counter = 0
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (;;) {
      const index = buffer.indexOf('\n')
      if (index < 0) break
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      if (line.trim().length === 0) continue
      let message
      try {
        message = JSON.parse(line)
      } catch (_error) {
        continue
      }
      if (message.ready === true) {
        readyResolve(message)
        continue
      }
      const resolver = pending.get(message.id)
      if (resolver !== undefined) {
        pending.delete(message.id)
        resolver(message)
      }
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => { state.stderr += chunk })
  child.once('exit', (code, signal) => {
    state.exited = true
    state.exit = { code, signal }
    readyReject(new Error(`fake external system exited early: ${JSON.stringify(state.exit)} ${state.stderr}`))
    for (const resolver of pending.values()) resolver({ id: null, error: 'fake external system exited' })
    pending.clear()
  })
  const send = async (command, options = {}) => {
    await ready
    const id = command.id ?? `ext-${++counter}`
    const sanitized = { ...command }
    delete sanitized.token
    const promise = new Promise((resolveResponse) => pending.set(id, resolveResponse))
    child.stdin.write(`${JSON.stringify({ ...command, id })}\n`)
    const timeoutMs = options.timeoutMs ?? 15_000
    const timeout = new Promise((resolveTimeout) => {
      setTimeout(() => resolveTimeout({ id, error: 'timed out waiting for fake external system' }), timeoutMs)
    })
    const result = await Promise.race([promise, timeout])
    state.calls.push({
      id,
      command: sanitized,
      ...(result.error !== undefined
        ? { error: result.error }
        : {
            status: result.status ?? (Array.isArray(result.results) ? result.results.map((entry) => entry.status) : null),
            ...(Array.isArray(result.results) ? { body: result.results.map((entry) => entry.body) } : { body: result.body ?? null }),
          }),
    })
    return result
  }
  const callback = (token, body, extra = {}) => send({
    method: 'POST',
    path: CALLBACK_PATH,
    ...(token === null || token === undefined ? {} : { token }),
    body,
    ...extra,
  })
  const sequence = (token, taskId, steps, extra = {}) => send({
    action: 'sequence',
    token,
    taskId,
    steps,
    ...extra,
  })
  const stop = async () => {
    if (state.exited) return
    child.kill('SIGTERM')
    const deadline = Date.now() + 5_000
    while (!state.exited && Date.now() < deadline) await sleep(50)
    if (!state.exited) child.kill('SIGKILL')
  }
  return { send, callback, sequence, ready, stop, state }
}

/** Poll `matterExternal/getTask` until the predicate holds or the timeout elapses. */
async function waitTask(rpc, taskId, predicate, timeoutMs = TASK_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const result = await rpc.call('matterExternal', 'getTask', { taskId })
    const task = rpc.valueOf(result, `matterExternal/getTask(${taskId})`)
    last = task
    if (task !== null && predicate(task)) return task
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${taskId}: ${JSON.stringify(last)}`)
}

/** Read one decision Item and its Item events. */
async function readDecision(rpc, decisionId, label) {
  const decisionItem = rpc.valueOf(await rpc.call('matterItems', 'get', { id: decisionId }), `matterItems/get(${label})`)
  const decisionEvents = rpc.valueOf(await rpc.call('matterItems', 'events', {
    request: { itemId: decisionId },
  }), `matterItems/events(${label})`).events
  return { decisionItem, decisionEvents }
}

/** Validate the escalation decision Item shape and return violation labels. */
function decisionViolations(decisionItem, decisionEvents, expected) {
  const fields = decisionItem.fields?.decision ?? {}
  const created = decisionEvents.find((event) => event.kind === 'item/created')
  const violations = []
  const expect = (condition, label) => { if (!condition) violations.push(label) }
  expect(decisionItem.id === expected.decisionId, 'id')
  expect(decisionItem.title === `升级：${expected.itemTitle}`, 'title')
  expect(Array.isArray(decisionItem.capabilities) && decisionItem.capabilities.includes('decision'), 'capability')
  expect(decisionItem.parentId === null, 'parentId')
  expect(fields.kind === 'decision', 'kind')
  expect(fields.state === 'open', 'state')
  expect(typeof fields.prompt === 'string' && fields.prompt.includes(expected.itemId), 'prompt-item')
  expect(typeof fields.prompt === 'string' && fields.prompt.includes(expected.taskId), 'prompt-task')
  expect(typeof fields.prompt === 'string' && fields.prompt.includes(expected.executorId), 'prompt-executor')
  expect(typeof fields.prompt === 'string' && fields.prompt.includes(expected.reasonLabel), 'prompt-reason')
  expect(isDeepStrictEqual(fields.options, ['retry', 'cancel']), 'options')
  expect(fields.recommended === 'retry', 'recommended')
  expect(!('sessionId' in fields), 'no-sessionId')
  expect(!('parentId' in fields), 'no-fields-parentId')
  expect(created?.payload?.actor === SYSTEM_ACTOR, 'created-actor-system')
  return violations
}

/** Read the decision queue for one state. */
async function decisionQueue(rpc, state) {
  const result = rpc.valueOf(await rpc.call('matterItems', 'list', {
    query: {
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: state }],
      orderBy: [{ path: 'createdAt', dir: 'asc' }],
    },
  }), `matterItems/list(decision ${state})`)
  return result.items
}

/** Read external events for one query. */
async function externalEvents(rpc, query = {}) {
  return rpc.valueOf(await rpc.call('matterExternal', 'events', {
    request: { limit: 500, ...query },
  }), 'matterExternal/events').events
}

/** Read Item events for one query. */
async function itemEvents(rpc, query = {}) {
  return rpc.valueOf(await rpc.call('matterItems', 'events', {
    request: query,
  }), 'matterItems/events').events
}

/** Build one external timeline summary. */
function externalSummary(event) {
  const payload = event.payload ?? {}
  switch (event.kind) {
    case 'external/dispatched':
      return `executor=${payload.executorId ?? event.executorId} deadline=${payload.deadlineAt}`
    case 'external/accepted':
      return `receiptSeq=${payload.receiptSeq}`
    case 'external/progress':
      return `receiptSeq=${payload.receiptSeq}${payload.summary === undefined ? '' : ` summary=${truncateSummary(payload.summary)}`}`
    case 'external/completed':
      return `receiptSeq=${payload.receiptSeq} evidence=${(payload.evidence ?? []).length}${payload.summary === undefined ? '' : ` summary=${truncateSummary(payload.summary)}`}`
    case 'external/rejected':
    case 'external/failed':
      return `receiptSeq=${payload.receiptSeq}${payload.summary === undefined ? '' : ` summary=${truncateSummary(payload.summary)}`}`
    case 'external/overdue':
      return `deadlineAt=${payload.deadlineAt}`
    case 'external/escalated':
      return `decision=${payload.decisionItemId} reason=${payload.reason}`
    default:
      return event.kind
  }
}

/**
 * Merge Item, Run, external, and DSH session events into one ascending
 * timeline. Ties sort `item → run → external → session`, then ascending seq.
 */
function mergeTimelineFourSources({
  itemEvents: itemSource = [],
  runEvents = [],
  externalEvents: externalSource = [],
  sessionEvents = [],
}) {
  const rank = { item: 0, run: 1, external: 2, session: 3 }
  const entries = []
  for (const event of itemSource) {
    entries.push({
      source: 'item',
      kind: event.kind,
      seq: event.seq,
      time: typeof event.payload?.at === 'number' ? event.payload.at : 0,
      title: event.kind,
      summary: truncateSummary(`status=${event.payload?.item?.status ?? '?'} actor=${event.payload?.actor ?? '?'}`),
      actor: event.payload?.actor ?? null,
      itemId: event.itemId,
    })
  }
  for (const event of runEvents) {
    entries.push({
      source: 'run',
      kind: event.kind,
      seq: event.seq,
      time: typeof event.payload?.at === 'number' ? event.payload.at : 0,
      title: event.kind,
      summary: event.kind,
      actor: event.payload?.actor ?? null,
      runId: event.runId,
    })
  }
  for (const event of externalSource) {
    entries.push({
      source: 'external',
      kind: event.kind,
      seq: event.seq,
      time: typeof event.payload?.at === 'number' ? event.payload.at : 0,
      title: event.kind,
      summary: truncateSummary(externalSummary(event)),
      actor: event.payload?.actor ?? null,
      taskId: event.taskId,
      executorId: event.executorId,
      receiptSeq: typeof event.payload?.receiptSeq === 'number' ? event.payload.receiptSeq : null,
      evidence: Array.isArray(event.payload?.evidence) ? event.payload.evidence : [],
    })
  }
  for (const event of sessionEvents) {
    entries.push({
      source: 'session',
      kind: event.type,
      seq: event.seq,
      time: typeof event.time === 'number' ? event.time : 0,
      title: event.type,
      summary: event.type,
      actor: null,
      sessionId: event.sessionId ?? null,
    })
  }
  return entries.sort((left, right) =>
    left.time - right.time
    || rank[left.source] - rank[right.source]
    || left.seq - right.seq)
}

/** Check timeline ordering and four-source coverage. */
function timelineShapeValid(entries, expectedCounts) {
  const rank = { item: 0, run: 1, external: 2, session: 3 }
  const total = expectedCounts.item + expectedCounts.run + expectedCounts.external + expectedCounts.session
  if (entries.length !== total) return false
  const counts = { item: 0, run: 0, external: 0, session: 0 }
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    counts[entry.source] += 1
    if (index === 0) continue
    const previous = entries[index - 1]
    if (entry.time < previous.time) return false
    if (entry.time === previous.time && rank[entry.source] < rank[previous.source]) return false
    if (entry.source === previous.source && entry.seq < previous.seq) return false
  }
  return counts.item === expectedCounts.item
    && counts.run === expectedCounts.run
    && counts.external === expectedCounts.external
    && counts.session === expectedCounts.session
}

/** Stop a child process, escalating to SIGKILL if needed. */
async function stopHost(host) {
  if (host === null || host.exited) return
  host.child.kill('SIGTERM')
  const deadline = Date.now() + 10_000
  while (!host.exited && Date.now() < deadline) await sleep(50)
  if (!host.exited) {
    host.child.kill('SIGKILL')
    const killDeadline = Date.now() + 5_000
    while (!host.exited && Date.now() < killDeadline) await sleep(50)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const lines = []
  const checks = {}
  const secrets = []
  const record = {
    phase: 'M5-WP3',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      root: options.root,
      dshBin: options.dsh,
      profile: PROFILE_NAME,
      withBots: true,
      withExternal: true,
    },
    executor: {},
    scenarios: { a: {}, b: {}, c: {}, d: {}, e: {} },
    timeline: {},
    audit: {},
    externalProcess: {},
    rpcCalls: [],
    leakScan: {},
    checks,
    fatal: null,
  }
  const out = (line) => {
    lines.push(line)
    process.stdout.write(`${line}\n`)
  }
  const check = (name, condition, detail) => {
    const passed = Boolean(condition)
    checks[name] = passed
    const suffix = detail === undefined ? '' : ` :: ${JSON.stringify(detail).slice(0, 1200)}`
    out(`${passed ? 'PASS' : 'FAIL'} ${name}${suffix}`)
    return passed
  }
  let host = null
  let rpc = null
  let fake = null

  try {
    if (!existsSync(FAKE_SCRIPT)) throw new Error(`missing ${FAKE_SCRIPT}`)
    if (!existsSync(options.dsh)) {
      throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.environment.dshVersion = (version.stdout ?? '').trim()
    out('# M5 WP3 isolated host external executor verification (scenarios A-E)')
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    rmSync(options.root, { recursive: true, force: true })
    const paths = assembleHost({
      root: options.root,
      repo: REPO,
      withBots: true,
      withExternal: true,
    })
    record.environment.profilePath = paths.profile
    const env = isolatedEnv(paths)
    out(`profile: ${paths.profile}`)
    out('')

    // ── 0. boot isolated host and exchange token for cookie ──────────────────
    const child = spawn(options.dsh, ['--profile', PROFILE_NAME, '--no-open', '--port', '0'], {
      env,
      cwd: paths.workspace,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    host = { child, log: '', exited: false, exit: null }
    child.stdout.on('data', (chunk) => { host.log += String(chunk) })
    child.stderr.on('data', (chunk) => { host.log += String(chunk) })
    child.once('exit', (code, signal) => {
      host.exited = true
      host.exit = { code, signal }
    })
    child.once('error', (error) => {
      host.exited = true
      host.exit = { error: String(error?.message ?? error) }
    })
    const startedAt = Date.now()
    let launched = null
    while (Date.now() - startedAt < STARTUP_TIMEOUT_MS) {
      if (host.exited) throw new Error(`dsh exited before printing a URL: ${redact(host.log).slice(-2000)}`)
      const match = URL_PATTERN.exec(host.log)
      if (match !== null) {
        launched = { port: Number(match[1]), token: match[2] }
        break
      }
      await sleep(50)
    }
    if (launched === null) throw new Error('timed out waiting for the dsh web URL')
    secrets.push(launched.token)
    const startupMs = Date.now() - startedAt
    const base = `http://127.0.0.1:${String(launched.port)}`
    record.environment.port = launched.port
    record.environment.startupMs = startupMs
    out(`# host booted on ${base} in ${String(startupMs)}ms (launch token redacted)`)
    check('hostStartup', launched.port > 0 && startupMs < STARTUP_TIMEOUT_MS, { port: launched.port, startupMs })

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
    record.environment.connectStatus = connect.status
    record.environment.setCookieCount = setCookies.length
    check(
      'connectExchangesCookie',
      connect.status >= 300 && connect.status < 400 && setCookies.length > 0 && cookie.length > 0,
      { status: connect.status, setCookieCount: setCookies.length },
    )
    out('')

    rpc = createRpc(base, cookie)
    const capabilities = rpc.valueOf(await rpc.call('matterItems', 'capabilities'), 'matterItems/capabilities')
    record.capabilities = capabilities.map((entry) => entry.id)
    check(
      'capabilitiesIncludeAssignmentUnchanged',
      capabilities.length === 12 && capabilities.some((entry) => entry.id === 'assignment' && entry.version === 1),
      { count: capabilities.length, ids: record.capabilities },
    )

    // ── independent simulated external system process ────────────────────────
    fake = startFakeExternalSystem(FAKE_SCRIPT, base)
    const ready = await fake.ready
    record.externalProcess = {
      script: 'fake-external-system.mjs',
      pid: ready.pid ?? fake.state.child.pid,
      protocol: 'ndjson-over-stdio',
      transport: 'loopback-http-no-cookie',
    }
    check(
      'fakeExternalSystemProcessStarted',
      typeof ready.pid === 'number' && ready.pid > 0 && ready.pid !== process.pid && !fake.state.exited,
      { pid: ready.pid },
    )

    // ── Scenario A: success with summary and two evidence refs ───────────────
    const executorA = rpc.valueOf(await rpc.call('matterExternal', 'createExecutor', {
      request: {
        name: 'M5 verification system',
        type: 'system',
        description: 'Simulated external system for M5 isolated verification',
        endpoint: 'https://external.example/hooks/m5',
      },
    }), 'matterExternal/createExecutor(A)')
    record.executor = executorA
    check(
      'scenarioA_createExecutor',
      executorA.id === 'EXT-1'
        && executorA.name === 'M5 verification system'
        && executorA.type === 'system'
        && executorA.owner === ACTOR
        && executorA.description === 'Simulated external system for M5 isolated verification'
        && executorA.endpoint === 'https://external.example/hooks/m5'
        && typeof executorA.createdAt === 'number'
        && typeof executorA.updatedAt === 'number',
      executorA,
    )
    const itemATitle = 'M5 scenario A: external executor completes'
    const itemACreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemATitle, capabilities: [] },
    }), 'matterItems/create(A)')
    const itemAId = itemACreated.id
    const dispatchA = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemAId,
      request: { executorId: executorA.id, instructions: 'Deliver the signed contract and acceptance report.' },
    }), 'matterExternal/dispatch(A)')
    const taskAId = dispatchA.task.id
    const tokenA = dispatchA.receiptToken
    secrets.push(tokenA)
    record.scenarios.a.executorId = executorA.id
    record.scenarios.a.itemId = itemAId
    record.scenarios.a.taskId = taskAId
    record.scenarios.a.receiptToken = { length: tokenA.length, base64url: /^[A-Za-z0-9_-]{43}$/.test(tokenA) }
    check(
      'scenarioA_dispatchReturnsTaskAndToken',
      itemACreated.status === 'open'
        && dispatchA.task.id === 'TASK-1'
        && dispatchA.task.itemId === itemAId
        && dispatchA.task.executorId === 'EXT-1'
        && dispatchA.task.status === 'dispatched'
        && dispatchA.task.lastReceiptSeq === 0
        && dispatchA.task.instructions === 'Deliver the signed contract and acceptance report.'
        && dispatchA.task.deadlineAt > dispatchA.task.createdAt
        && Array.isArray(dispatchA.task.evidence)
        && dispatchA.task.evidence.length === 0
        && tokenA.length === 43
        && /^[A-Za-z0-9_-]{43}$/.test(tokenA),
      {
        task: dispatchA.task,
        tokenLength: tokenA.length,
        tokenShapeValid: /^[A-Za-z0-9_-]{43}$/.test(tokenA),
      },
    )
    const itemAAfterDispatch = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemAId }), 'matterItems/get(A after dispatch)')
    check(
      'scenarioA_dispatchAdvancesItemToInProgress',
      itemAAfterDispatch.status === 'in_progress'
        && itemAAfterDispatch.fields?.assignment === undefined
        && !itemAAfterDispatch.capabilities.includes('assignment'),
      { status: itemAAfterDispatch.status, fields: itemAAfterDispatch.fields },
    )
    const summaryA = '合同与验收报告已交付。'
    const evidenceA = [
      { kind: 'deliverable', label: '合同', value: CONTRACT_URL },
      { kind: 'text', label: '验收报告', value: REPORT_TEXT },
    ]
    const seqA = await fake.sequence(tokenA, taskAId, [
      { seq: 1, status: 'accepted' },
      { seq: 2, status: 'in_progress', summary: '外部系统开始处理派单。' },
      { seq: 3, status: 'completed', summary: summaryA, evidence: evidenceA },
    ])
    const resultsA = seqA.results ?? []
    record.scenarios.a.receipts = resultsA.map((entry) => ({
      status: entry.status,
      taskStatus: entry.body?.task?.status ?? null,
      lastReceiptSeq: entry.body?.task?.lastReceiptSeq ?? null,
      headers: entry.headers,
    }))
    check(
      'scenarioA_receiptSequenceHttp200',
      resultsA.length === 3
        && resultsA.every((entry) => entry.status === 200 && entry.headers?.['cache-control'] === 'no-store')
        && resultsA[0]?.body?.task?.status === 'accepted'
        && resultsA[0]?.body?.task?.lastReceiptSeq === 1
        && resultsA[1]?.body?.task?.status === 'in_progress'
        && resultsA[1]?.body?.task?.lastReceiptSeq === 2
        && resultsA[2]?.body?.task?.status === 'completed'
        && resultsA[2]?.body?.task?.lastReceiptSeq === 3,
      record.scenarios.a.receipts,
    )
    const taskAAfter = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskAId }), 'matterExternal/getTask(A)')
    record.scenarios.a.task = taskAAfter
    check(
      'scenarioA_taskCompletedWithEvidence',
      taskAAfter.status === 'completed'
        && taskAAfter.lastReceiptSeq === 3
        && taskAAfter.summary === summaryA
        && Array.isArray(taskAAfter.evidence)
        && taskAAfter.evidence.length === 2
        && isDeepStrictEqual(taskAAfter.evidence[0], evidenceA[0])
        && isDeepStrictEqual(taskAAfter.evidence[1], evidenceA[1]),
      { task: taskAAfter },
    )
    const itemAAfter = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemAId }), 'matterItems/get(A)')
    const itemEventsA = await itemEvents(rpc, { itemId: itemAId })
    const itemStatusesA = itemEventsA
      .filter((event) => event.kind === 'item/created' || event.kind === 'item/updated')
      .map((event) => event.payload?.item?.status)
    const statusUpdatesA = itemEventsA.filter((event) =>
      event.kind === 'item/updated' && Array.isArray(event.payload?.changed) && event.payload.changed.includes('status'))
    const createdA = itemEventsA.find((event) => event.kind === 'item/created')
    record.scenarios.a.itemAfter = itemAAfter
    record.scenarios.a.itemEvents = itemEventsA
    check(
      'scenarioA_itemLifecycle',
      itemAAfter.status === 'done'
        && itemAAfter.fields?.assignment === undefined
        && isDeepStrictEqual(itemStatusesA, ['open', 'in_progress', 'done'])
        && statusUpdatesA.length === 2
        && statusUpdatesA[0]?.payload?.item?.status === 'in_progress'
        && statusUpdatesA[0]?.payload?.actor === ACTOR
        && statusUpdatesA[1]?.payload?.item?.status === 'done'
        && statusUpdatesA[1]?.payload?.actor === EXTERNAL_ACTOR
        && createdA?.payload?.actor === ACTOR,
      { statuses: itemStatusesA, actors: statusUpdatesA.map((event) => event.payload?.actor) },
    )
    const eventsA = await externalEvents(rpc, { itemId: itemAId })
    record.scenarios.a.externalEvents = eventsA
    const acceptedA = eventsA.find((event) => event.kind === 'external/accepted')
    const progressA = eventsA.find((event) => event.kind === 'external/progress')
    const completedA = eventsA.find((event) => event.kind === 'external/completed')
    check(
      'scenarioA_externalEventSequence',
      isDeepStrictEqual(eventsA.map((event) => event.kind), [
        'external/dispatched', 'external/accepted', 'external/progress', 'external/completed',
      ])
        && isAscending(eventsA.map((event) => event.seq))
        && eventsA.every((event) => event.taskId === taskAId && event.itemId === itemAId && event.executorId === 'EXT-1')
        && eventsA.every((event) => event.payload?.actor === (event.kind === 'external/dispatched' ? ACTOR : EXTERNAL_ACTOR))
        && eventsA[0]?.payload?.executorId === 'EXT-1'
        && eventsA[0]?.payload?.deadlineAt === dispatchA.task.deadlineAt
        && eventsA[0]?.payload?.instructions === 'Deliver the signed contract and acceptance report.'
        && acceptedA?.payload?.receiptSeq === 1
        && progressA?.payload?.receiptSeq === 2
        && completedA?.payload?.receiptSeq === 3
        && completedA?.payload?.summary === summaryA
        && isDeepStrictEqual(completedA?.payload?.evidence, evidenceA),
      {
        kinds: eventsA.map((event) => event.kind),
        actors: eventsA.map((event) => event.payload?.actor),
        seqs: eventsA.map((event) => event.seq),
      },
    )
    const runEventsA = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: { itemId: itemAId },
    }), 'matterBots/events(A)').events
    check(
      'scenarioA_noBotRunOrAssignment',
      runEventsA.length === 0 && itemAAfter.status === 'done' && itemAAfter.fields?.assignment === undefined,
      { runEvents: runEventsA.length },
    )
    const timelineA = mergeTimelineFourSources({
      itemEvents: itemEventsA,
      runEvents: runEventsA,
      externalEvents: eventsA,
      sessionEvents: [],
    })
    record.timeline.a = {
      itemId: itemAId,
      taskId: taskAId,
      sources: {
        item: itemEventsA.length,
        run: runEventsA.length,
        external: eventsA.length,
        session: 0,
      },
      entryCount: timelineA.length,
      entries: timelineA,
    }
    const timelineCompletedA = timelineA.find((entry) => entry.source === 'external' && entry.kind === 'external/completed')
    check(
      'scenarioA_timelineFourSources',
      timelineShapeValid(timelineA, {
        item: itemEventsA.length,
        run: runEventsA.length,
        external: eventsA.length,
        session: 0,
      })
        && timelineA.some((entry) => entry.source === 'item' && entry.actor === EXTERNAL_ACTOR)
        && timelineA.some((entry) => entry.source === 'external' && entry.kind === 'external/accepted' && entry.actor === EXTERNAL_ACTOR)
        && timelineCompletedA?.taskId === taskAId
        && timelineCompletedA?.executorId === 'EXT-1'
        && timelineCompletedA?.receiptSeq === 3
        && timelineCompletedA?.evidence?.length === 2
        && isDeepStrictEqual(timelineCompletedA?.evidence, evidenceA)
        && timelineA.every((entry) => !String(entry.actor ?? '').startsWith('bot:')),
      {
        entryCount: timelineA.length,
        sources: record.timeline.a.sources,
        externalKinds: timelineA.filter((entry) => entry.source === 'external').map((entry) => entry.kind),
      },
    )
    out('')

    // ── Scenario B: rejected and failed escalate to decision Items ───────────
    const itemB1Title = 'M5 scenario B1: rejected escalation'
    const itemB1Created = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemB1Title, capabilities: [] },
    }), 'matterItems/create(B1)')
    const itemB1Id = itemB1Created.id
    const dispatchB1 = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemB1Id,
      request: { executorId: 'EXT-1', instructions: 'Attempt scenario B1.' },
    }), 'matterExternal/dispatch(B1)')
    const taskB1Id = dispatchB1.task.id
    const tokenB1 = dispatchB1.receiptToken
    secrets.push(tokenB1)
    const rejectSummary = '外部系统拒绝：资源不足'
    const receiptB1 = await fake.sequence(tokenB1, taskB1Id, [
      { seq: 1, status: 'rejected', summary: rejectSummary },
    ])
    const resultB1 = receiptB1.results?.[0]
    const taskB1 = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskB1Id }), 'matterExternal/getTask(B1)')
    const itemB1After = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemB1Id }), 'matterItems/get(B1)')
    const eventsB1 = await externalEvents(rpc, { itemId: itemB1Id })
    const decisionB1Id = taskB1.escalationItemId
    record.scenarios.b = {
      rejected: {
        itemId: itemB1Id,
        taskId: taskB1Id,
        receiptStatus: resultB1?.status ?? null,
        task: taskB1,
        itemAfter: itemB1After,
        externalEvents: eventsB1,
        decisionItemId: decisionB1Id,
      },
    }
    check(
      'scenarioB1_rejectedTerminal',
      dispatchB1.task.id === 'TASK-2'
        && resultB1?.status === 200
        && resultB1?.body?.task?.status === 'rejected'
        && resultB1?.body?.task?.lastReceiptSeq === 1
        && taskB1.status === 'rejected'
        && taskB1.lastReceiptSeq === 1
        && taskB1.summary === rejectSummary
        && typeof decisionB1Id === 'string'
        && itemB1After.status === 'in_progress',
      { status: resultB1?.status, body: resultB1?.body, task: taskB1 },
    )
    const rejectedB1 = eventsB1.find((event) => event.kind === 'external/rejected')
    const escalatedB1 = eventsB1.find((event) => event.kind === 'external/escalated')
    check(
      'scenarioB1_externalEventsEscalated',
      isDeepStrictEqual(eventsB1.map((event) => event.kind), [
        'external/dispatched', 'external/rejected', 'external/escalated',
      ])
        && isAscending(eventsB1.map((event) => event.seq))
        && eventsB1[0]?.payload?.actor === ACTOR
        && rejectedB1?.payload?.actor === EXTERNAL_ACTOR
        && rejectedB1?.payload?.receiptSeq === 1
        && rejectedB1?.payload?.summary === rejectSummary
        && rejectedB1?.payload?.escalationError === undefined
        && escalatedB1?.payload?.actor === SYSTEM_ACTOR
        && escalatedB1?.payload?.decisionItemId === decisionB1Id
        && escalatedB1?.payload?.reason === 'rejected',
      { events: eventsB1.map((event) => ({ kind: event.kind, actor: event.payload?.actor })) },
    )
    const decisionB1 = await readDecision(rpc, decisionB1Id, 'B1 decision')
    const violationsB1 = decisionViolations(decisionB1.decisionItem, decisionB1.decisionEvents, {
      decisionId: decisionB1Id,
      itemId: itemB1Id,
      itemTitle: itemB1Title,
      taskId: taskB1Id,
      executorId: 'EXT-1',
      reasonLabel: '拒绝',
    })
    record.scenarios.b.rejected.decision = decisionB1.decisionItem
    record.scenarios.b.rejected.decisionViolations = violationsB1
    check('scenarioB1_decisionItemShape', violationsB1.length === 0, {
      violations: violationsB1,
      title: decisionB1.decisionItem.title,
      fields: decisionB1.decisionItem.fields?.decision,
      parentId: decisionB1.decisionItem.parentId,
    })
    const openB1 = await decisionQueue(rpc, 'open')
    check(
      'scenarioB1_needsYouQueueVisible',
      openB1.length === 1
        && openB1[0].id === decisionB1Id
        && openB1[0].fields?.decision?.state === 'open',
      { openQueue: openB1.map((item) => item.id) },
    )
    const answeredB1 = rpc.valueOf(await rpc.call('matterItems', 'answer', {
      itemId: decisionB1Id,
      request: { answer: 'retry' },
    }), 'matterItems/answer(B1)')
    const openAfterB1 = await decisionQueue(rpc, 'open')
    const historyAfterB1 = await decisionQueue(rpc, 'answered')
    const decisionB1EventsAfter = await itemEvents(rpc, { itemId: decisionB1Id })
    const answerEventB1 = decisionB1EventsAfter.find((event) =>
      event.kind === 'item/updated' && event.payload?.item?.fields?.decision?.state === 'answered')
    const tasksB1AfterAnswer = rpc.valueOf(await rpc.call('matterExternal', 'listTasks', {
      request: { itemId: itemB1Id },
    }), 'matterExternal/listTasks(B1)').tasks
    check(
      'scenarioB1_answerRetryClearsQueue',
      answeredB1.fields?.decision?.state === 'answered'
        && answeredB1.fields?.decision?.answer === 'retry'
        && openAfterB1.length === 0
        && historyAfterB1.length === 1
        && historyAfterB1[0].id === decisionB1Id
        && answerEventB1?.payload?.actor === ACTOR
        && Array.isArray(answerEventB1?.payload?.changed)
        && answerEventB1.payload.changed.includes('fields.decision')
        && tasksB1AfterAnswer.length === 1,
      {
        answered: answeredB1.fields?.decision,
        openQueue: openAfterB1.map((item) => item.id),
        history: historyAfterB1.map((item) => item.id),
        answerActor: answerEventB1?.payload?.actor,
      },
    )

    const itemB2Title = 'M5 scenario B2: failed escalation'
    const itemB2Created = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemB2Title, capabilities: [] },
    }), 'matterItems/create(B2)')
    const itemB2Id = itemB2Created.id
    const dispatchB2 = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemB2Id,
      request: { executorId: 'EXT-1', instructions: 'Attempt scenario B2.' },
    }), 'matterExternal/dispatch(B2)')
    const taskB2Id = dispatchB2.task.id
    const tokenB2 = dispatchB2.receiptToken
    secrets.push(tokenB2)
    const failSummary = '执行失败：脚本错误'
    const receiptB2 = await fake.sequence(tokenB2, taskB2Id, [
      { seq: 1, status: 'failed', summary: failSummary },
    ])
    const resultB2 = receiptB2.results?.[0]
    const taskB2 = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskB2Id }), 'matterExternal/getTask(B2)')
    const itemB2After = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemB2Id }), 'matterItems/get(B2)')
    const eventsB2 = await externalEvents(rpc, { itemId: itemB2Id })
    const decisionB2Id = taskB2.escalationItemId
    const decisionB2 = await readDecision(rpc, decisionB2Id, 'B2 decision')
    const violationsB2 = decisionViolations(decisionB2.decisionItem, decisionB2.decisionEvents, {
      decisionId: decisionB2Id,
      itemId: itemB2Id,
      itemTitle: itemB2Title,
      taskId: taskB2Id,
      executorId: 'EXT-1',
      reasonLabel: '失败',
    })
    const failedB2 = eventsB2.find((event) => event.kind === 'external/failed')
    const escalatedB2 = eventsB2.find((event) => event.kind === 'external/escalated')
    record.scenarios.b.failed = {
      itemId: itemB2Id,
      taskId: taskB2Id,
      receiptStatus: resultB2?.status ?? null,
      task: taskB2,
      itemAfter: itemB2After,
      externalEvents: eventsB2,
      decisionItemId: decisionB2Id,
      decision: decisionB2.decisionItem,
      decisionViolations: violationsB2,
    }
    check(
      'scenarioB2_failedTerminalAndEscalated',
      dispatchB2.task.id === 'TASK-3'
        && resultB2?.status === 200
        && taskB2.status === 'failed'
        && taskB2.lastReceiptSeq === 1
        && taskB2.summary === failSummary
        && typeof decisionB2Id === 'string'
        && itemB2After.status === 'in_progress'
        && isDeepStrictEqual(eventsB2.map((event) => event.kind), [
          'external/dispatched', 'external/failed', 'external/escalated',
        ])
        && failedB2?.payload?.actor === EXTERNAL_ACTOR
        && failedB2?.payload?.summary === failSummary
        && escalatedB2?.payload?.actor === SYSTEM_ACTOR
        && escalatedB2?.payload?.reason === 'failed'
        && escalatedB2?.payload?.decisionItemId === decisionB2Id
        && violationsB2.length === 0,
      {
        task: taskB2,
        violations: violationsB2,
        kinds: eventsB2.map((event) => event.kind),
        actors: eventsB2.map((event) => event.payload?.actor),
      },
    )
    const openB2 = await decisionQueue(rpc, 'open')
    check(
      'scenarioB2_needsYouQueueVisible',
      openB2.length === 1
        && openB2[0].id === decisionB2Id
        && openB2[0].fields?.decision?.state === 'open',
      { openQueue: openB2.map((item) => item.id) },
    )
    const answeredB2 = rpc.valueOf(await rpc.call('matterItems', 'answer', {
      itemId: decisionB2Id,
      request: { answer: 'retry' },
    }), 'matterItems/answer(B2)')
    const openAfterB2 = await decisionQueue(rpc, 'open')
    const historyAfterB2 = await decisionQueue(rpc, 'answered')
    check(
      'scenarioB2_answerRetryClearsQueue',
      answeredB2.fields?.decision?.state === 'answered'
        && answeredB2.fields?.decision?.answer === 'retry'
        && openAfterB2.length === 0
        && historyAfterB2.length === 2
        && historyAfterB2.some((item) => item.id === decisionB1Id)
        && historyAfterB2.some((item) => item.id === decisionB2Id),
      {
        answered: answeredB2.fields?.decision,
        openQueue: openAfterB2.map((item) => item.id),
        history: historyAfterB2.map((item) => item.id),
      },
    )
    out('')

    // ── Scenario C: overdue escalation (sweeper and late receipt) ────────────
    const itemC1Title = 'M5 scenario C1: overdue by sweeper'
    const itemC1Created = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemC1Title, capabilities: [] },
    }), 'matterItems/create(C1)')
    const itemC1Id = itemC1Created.id
    const deadlineC1 = Date.now() + 150
    const dispatchC1 = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemC1Id,
      request: { executorId: 'EXT-1', instructions: 'Finish before the short deadline.', deadlineAt: deadlineC1 },
    }), 'matterExternal/dispatch(C1)')
    const taskC1Id = dispatchC1.task.id
    const tokenC1 = dispatchC1.receiptToken
    secrets.push(tokenC1)
    const taskC1 = await waitTask(rpc, taskC1Id, (task) => task.status === 'overdue')
    const itemC1After = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemC1Id }), 'matterItems/get(C1)')
    const eventsC1 = await externalEvents(rpc, { itemId: itemC1Id })
    const decisionC1Id = taskC1.escalationItemId
    const decisionC1 = await readDecision(rpc, decisionC1Id, 'C1 decision')
    const violationsC1 = decisionViolations(decisionC1.decisionItem, decisionC1.decisionEvents, {
      decisionId: decisionC1Id,
      itemId: itemC1Id,
      itemTitle: itemC1Title,
      taskId: taskC1Id,
      executorId: 'EXT-1',
      reasonLabel: '逾期',
    })
    const overdueC1 = eventsC1.find((event) => event.kind === 'external/overdue')
    const escalatedC1 = eventsC1.find((event) => event.kind === 'external/escalated')
    record.scenarios.c.sweeper = {
      itemId: itemC1Id,
      taskId: taskC1Id,
      deadlineAt: deadlineC1,
      task: taskC1,
      itemAfter: itemC1After,
      externalEvents: eventsC1,
      decisionItemId: decisionC1Id,
      decision: decisionC1.decisionItem,
      decisionViolations: violationsC1,
    }
    check(
      'scenarioC1_sweeperMarksOverdue',
      dispatchC1.task.id === 'TASK-4'
        && dispatchC1.task.deadlineAt === deadlineC1
        && taskC1.status === 'overdue'
        && taskC1.lastReceiptSeq === 0
        && taskC1.summary === undefined
        && typeof decisionC1Id === 'string'
        && itemC1After.status === 'in_progress'
        && isDeepStrictEqual(eventsC1.map((event) => event.kind), [
          'external/dispatched', 'external/overdue', 'external/escalated',
        ])
        && isAscending(eventsC1.map((event) => event.seq))
        && eventsC1[0]?.payload?.actor === ACTOR
        && overdueC1?.payload?.actor === SYSTEM_ACTOR
        && overdueC1?.payload?.deadlineAt === deadlineC1
        && overdueC1?.payload?.escalationError === undefined
        && escalatedC1?.payload?.actor === SYSTEM_ACTOR
        && escalatedC1?.payload?.reason === 'overdue'
        && escalatedC1?.payload?.decisionItemId === decisionC1Id,
      {
        task: taskC1,
        kinds: eventsC1.map((event) => event.kind),
        actors: eventsC1.map((event) => event.payload?.actor),
      },
    )
    check(
      'scenarioC1_decisionItemShape',
      violationsC1.length === 0,
      { violations: violationsC1, fields: decisionC1.decisionItem.fields?.decision, parentId: decisionC1.decisionItem.parentId },
    )
    const lateCompleted = await fake.callback(tokenC1, {
      taskId: taskC1Id,
      seq: 1,
      status: 'completed',
      summary: '迟到完成',
      evidence: [{ kind: 'text', label: '迟到报告', value: 'should not be accepted' }],
    })
    const taskC1AfterLate = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskC1Id }), 'matterExternal/getTask(C1 after)')
    const eventsC1AfterLate = await externalEvents(rpc, { itemId: itemC1Id })
    const itemC1AfterLate = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemC1Id }), 'matterItems/get(C1 after)')
    const openAfterC1 = await decisionQueue(rpc, 'open')
    record.scenarios.c.lateRejected = {
      response: lateCompleted,
      task: taskC1AfterLate,
      itemAfter: itemC1AfterLate,
      externalEvents: eventsC1AfterLate,
    }
    check(
      'scenarioC1_lateCompletedRejectedClosed',
      lateCompleted.status === 409
        && lateCompleted.body?.code === 'external/task-closed'
        && isDeepStrictEqual(lateCompleted.body?.details, { taskId: taskC1Id, status: 'overdue' })
        && lateCompleted.headers?.['cache-control'] === 'no-store'
        && taskC1AfterLate.status === 'overdue'
        && taskC1AfterLate.lastReceiptSeq === 0
        && taskC1AfterLate.summary === undefined
        && taskC1AfterLate.evidence.length === 0
        && itemC1AfterLate.status === 'in_progress'
        && eventsC1AfterLate.length === eventsC1.length
        && !eventsC1AfterLate.some((event) => event.kind === 'external/completed')
        && eventsC1AfterLate.filter((event) => event.kind === 'external/escalated').length === 1
        && openAfterC1.length === 1
        && openAfterC1[0].id === decisionC1Id,
      {
        response: { status: lateCompleted.status, body: lateCompleted.body },
        taskStatus: taskC1AfterLate.status,
        lastReceiptSeq: taskC1AfterLate.lastReceiptSeq,
        eventKinds: eventsC1AfterLate.map((event) => event.kind),
      },
    )

    const itemC2Title = 'M5 scenario C2: overdue by late receipt check'
    const itemC2Created = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemC2Title, capabilities: [] },
    }), 'matterItems/create(C2)')
    const itemC2Id = itemC2Created.id
    const deadlineC2 = Date.now() + 100
    const dispatchC2 = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemC2Id,
      request: { executorId: 'EXT-1', instructions: 'Race a very short deadline.', deadlineAt: deadlineC2 },
    }), 'matterExternal/dispatch(C2)')
    const taskC2Id = dispatchC2.task.id
    const tokenC2 = dispatchC2.receiptToken
    secrets.push(tokenC2)
    await sleep(130)
    const beforeC2 = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskC2Id }), 'matterExternal/getTask(C2 before)')
    const lateReceiptC2 = await fake.callback(tokenC2, {
      taskId: taskC2Id,
      seq: 1,
      status: 'completed',
      summary: '逾期后立即到达的完成回执',
      evidence: [{ kind: 'text', label: '报告', value: 'must be rejected without completed event' }],
    })
    const taskC2 = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskC2Id }), 'matterExternal/getTask(C2)')
    const itemC2After = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemC2Id }), 'matterItems/get(C2)')
    const eventsC2 = await externalEvents(rpc, { itemId: itemC2Id })
    const decisionC2Id = taskC2.escalationItemId
    const decisionC2 = await readDecision(rpc, decisionC2Id, 'C2 decision')
    const violationsC2 = decisionViolations(decisionC2.decisionItem, decisionC2.decisionEvents, {
      decisionId: decisionC2Id,
      itemId: itemC2Id,
      itemTitle: itemC2Title,
      taskId: taskC2Id,
      executorId: 'EXT-1',
      reasonLabel: '逾期',
    })
    record.scenarios.c.receiptCheck = {
      itemId: itemC2Id,
      taskId: taskC2Id,
      deadlineAt: deadlineC2,
      statusBeforeReceipt: beforeC2.status,
      response: lateReceiptC2,
      task: taskC2,
      itemAfter: itemC2After,
      externalEvents: eventsC2,
      decisionItemId: decisionC2Id,
      decision: decisionC2.decisionItem,
      decisionViolations: violationsC2,
    }
    check(
      'scenarioC2_lateReceiptMarksOverdueAndRejects',
      dispatchC2.task.id === 'TASK-5'
        && lateReceiptC2.status === 409
        && lateReceiptC2.body?.code === 'external/task-closed'
        && isDeepStrictEqual(lateReceiptC2.body?.details, { taskId: taskC2Id, status: 'overdue' })
        && taskC2.status === 'overdue'
        && taskC2.lastReceiptSeq === 0
        && taskC2.summary === undefined
        && taskC2.evidence.length === 0
        && typeof decisionC2Id === 'string'
        && itemC2After.status === 'in_progress'
        && isDeepStrictEqual(eventsC2.map((event) => event.kind), [
          'external/dispatched', 'external/overdue', 'external/escalated',
        ])
        && eventsC2[1]?.payload?.actor === SYSTEM_ACTOR
        && eventsC2[2]?.payload?.actor === SYSTEM_ACTOR
        && eventsC2[2]?.payload?.reason === 'overdue'
        && eventsC2[2]?.payload?.decisionItemId === decisionC2Id
        && !eventsC2.some((event) => event.kind === 'external/completed')
        && violationsC2.length === 0,
      {
        statusBeforeReceipt: beforeC2.status,
        response: { status: lateReceiptC2.status, body: lateReceiptC2.body },
        task: taskC2,
        kinds: eventsC2.map((event) => event.kind),
        violations: violationsC2,
      },
    )
    const timelineC1 = mergeTimelineFourSources({
      itemEvents: await itemEvents(rpc, { itemId: itemC1Id }),
      externalEvents: eventsC1,
    })
    record.timeline.c = {
      itemId: itemC1Id,
      taskId: taskC1Id,
      sources: {
        item: timelineC1.filter((entry) => entry.source === 'item').length,
        run: 0,
        external: eventsC1.length,
        session: 0,
      },
      entryCount: timelineC1.length,
      entries: timelineC1,
    }
    out('')

    // ── Scenario D: idempotency, out-of-order, transition, terminal closed ────
    const itemDTitle = 'M5 scenario D: idempotency and ordering'
    const itemDCreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemDTitle, capabilities: [] },
    }), 'matterItems/create(D)')
    const itemDId = itemDCreated.id
    const dispatchD = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemDId,
      request: { executorId: 'EXT-1', instructions: 'Exercise receipt sequencing.' },
    }), 'matterExternal/dispatch(D)')
    const taskDId = dispatchD.task.id
    const tokenD = dispatchD.receiptToken
    secrets.push(tokenD)
    const acceptedD = await fake.callback(tokenD, { taskId: taskDId, seq: 1, status: 'accepted' })
    const eventsD1 = await externalEvents(rpc, { itemId: itemDId })
    const repeatAcceptedD = await fake.callback(tokenD, { taskId: taskDId, seq: 1, status: 'accepted' })
    const eventsD2 = await externalEvents(rpc, { itemId: itemDId })
    check(
      'scenarioD_repeatSameSeqNoop',
      dispatchD.task.id === 'TASK-6'
        && acceptedD.status === 200
        && acceptedD.body?.task?.status === 'accepted'
        && acceptedD.body?.task?.lastReceiptSeq === 1
        && eventsD1.length === 2
        && repeatAcceptedD.status === 200
        && repeatAcceptedD.body?.task?.status === 'accepted'
        && repeatAcceptedD.body?.task?.lastReceiptSeq === 1
        && eventsD2.length === eventsD1.length
        && isDeepStrictEqual(eventsD2.map((event) => event.kind), ['external/dispatched', 'external/accepted']),
      {
        accepted: { status: acceptedD.status, task: acceptedD.body?.task },
        repeat: { status: repeatAcceptedD.status, task: repeatAcceptedD.body?.task },
        eventCounts: [eventsD1.length, eventsD2.length],
      },
    )
    const progressD = await fake.callback(tokenD, {
      taskId: taskDId,
      seq: 2,
      status: 'in_progress',
      summary: '第一阶段进度',
    })
    const oldSeqD = await fake.callback(tokenD, { taskId: taskDId, seq: 1, status: 'accepted' })
    const eventsD3 = await externalEvents(rpc, { itemId: itemDId })
    const taskDAfterOld = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskDId }), 'matterExternal/getTask(D old)')
    check(
      'scenarioD_oldSeqNoRegression',
      progressD.status === 200
        && progressD.body?.task?.status === 'in_progress'
        && progressD.body?.task?.lastReceiptSeq === 2
        && oldSeqD.status === 200
        && oldSeqD.body?.task?.status === 'in_progress'
        && oldSeqD.body?.task?.lastReceiptSeq === 2
        && taskDAfterOld.status === 'in_progress'
        && taskDAfterOld.lastReceiptSeq === 2
        && taskDAfterOld.summary === '第一阶段进度'
        && eventsD3.length === 3
        && isDeepStrictEqual(eventsD3.map((event) => event.kind), [
          'external/dispatched', 'external/accepted', 'external/progress',
        ]),
      {
        progress: { status: progressD.status, task: progressD.body?.task },
        oldSeq: { status: oldSeqD.status, task: oldSeqD.body?.task },
        eventKinds: eventsD3.map((event) => event.kind),
      },
    )
    const invalidD = await fake.callback(tokenD, { taskId: taskDId, seq: 3, status: 'accepted' })
    const eventsD4 = await externalEvents(rpc, { itemId: itemDId })
    const taskDAfterInvalid = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskDId }), 'matterExternal/getTask(D invalid)')
    const itemDAfterInvalid = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemDId }), 'matterItems/get(D invalid)')
    check(
      'scenarioD_transitionInvalidRejected',
      invalidD.status === 409
        && invalidD.body?.code === 'external/transition-invalid'
        && isDeepStrictEqual(invalidD.body?.details, {
          taskId: taskDId,
          from: 'in_progress',
          to: 'accepted',
        })
        && taskDAfterInvalid.status === 'in_progress'
        && taskDAfterInvalid.lastReceiptSeq === 2
        && itemDAfterInvalid.status === 'in_progress'
        && eventsD4.length === 3,
      {
        response: { status: invalidD.status, body: invalidD.body },
        task: taskDAfterInvalid,
        eventCount: eventsD4.length,
      },
    )
    const evidenceD = [{ kind: 'text', label: '完成说明', value: '任务 D 完成证据' }]
    const completedD = await fake.callback(tokenD, {
      taskId: taskDId,
      seq: 4,
      status: 'completed',
      summary: '任务 D 已完成',
      evidence: evidenceD,
    })
    const eventsD5 = await externalEvents(rpc, { itemId: itemDId })
    const taskDAfterCompleted = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskDId }), 'matterExternal/getTask(D completed)')
    const itemDAfterCompleted = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemDId }), 'matterItems/get(D completed)')
    const completedEventD = eventsD5.find((event) => event.kind === 'external/completed')
    check(
      'scenarioD_completedAfterProgress',
      completedD.status === 200
        && completedD.body?.task?.status === 'completed'
        && completedD.body?.task?.lastReceiptSeq === 4
        && taskDAfterCompleted.status === 'completed'
        && taskDAfterCompleted.lastReceiptSeq === 4
        && taskDAfterCompleted.summary === '任务 D 已完成'
        && isDeepStrictEqual(taskDAfterCompleted.evidence, evidenceD)
        && itemDAfterCompleted.status === 'done'
        && eventsD5.length === 4
        && isDeepStrictEqual(eventsD5.map((event) => event.kind), [
          'external/dispatched', 'external/accepted', 'external/progress', 'external/completed',
        ])
        && completedEventD?.payload?.actor === EXTERNAL_ACTOR
        && completedEventD?.payload?.receiptSeq === 4
        && isDeepStrictEqual(completedEventD?.payload?.evidence, evidenceD),
      {
        completed: { status: completedD.status, task: completedD.body?.task },
        itemStatus: itemDAfterCompleted.status,
        kinds: eventsD5.map((event) => event.kind),
      },
    )
    const closedD = await fake.callback(tokenD, { taskId: taskDId, seq: 5, status: 'accepted' })
    const repeatCompletedD = await fake.callback(tokenD, {
      taskId: taskDId,
      seq: 4,
      status: 'completed',
      summary: '任务 D 已完成',
      evidence: evidenceD,
    })
    const eventsD6 = await externalEvents(rpc, { itemId: itemDId })
    const taskDAfterClosed = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskDId }), 'matterExternal/getTask(D closed)')
    const itemDAfterClosed = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemDId }), 'matterItems/get(D closed)')
    check(
      'scenarioD_terminalClosedRejectsHigherSeq',
      closedD.status === 409
        && closedD.body?.code === 'external/task-closed'
        && isDeepStrictEqual(closedD.body?.details, { taskId: taskDId, status: 'completed' })
        && repeatCompletedD.status === 200
        && repeatCompletedD.body?.task?.status === 'completed'
        && repeatCompletedD.body?.task?.lastReceiptSeq === 4
        && taskDAfterClosed.status === 'completed'
        && taskDAfterClosed.lastReceiptSeq === 4
        && eventsD6.length === 4,
      {
        closed: { status: closedD.status, body: closedD.body },
        repeatCompleted: { status: repeatCompletedD.status, lastReceiptSeq: repeatCompletedD.body?.task?.lastReceiptSeq },
        eventCount: eventsD6.length,
      },
    )
    const timelineD = mergeTimelineFourSources({
      itemEvents: await itemEvents(rpc, { itemId: itemDId }),
      externalEvents: eventsD6,
    })
    record.timeline.d = {
      itemId: itemDId,
      taskId: taskDId,
      sources: {
        item: timelineD.filter((entry) => entry.source === 'item').length,
        run: 0,
        external: eventsD6.length,
        session: 0,
      },
      entryCount: timelineD.length,
      entries: timelineD,
    }
    record.scenarios.d = {
      itemId: itemDId,
      taskId: taskDId,
      task: taskDAfterClosed,
      itemAfter: itemDAfterClosed,
      externalEvents: eventsD6,
    }
    out('')

    // ── Scenario E: spoofing, isolation, actor audit, token leak scan ────────
    const itemETitle = 'M5 scenario E: spoofing and isolation'
    const itemECreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemETitle, capabilities: [] },
    }), 'matterItems/create(E)')
    const itemEId = itemECreated.id
    const dispatchE = rpc.valueOf(await rpc.call('matterExternal', 'dispatch', {
      itemId: itemEId,
      request: { executorId: 'EXT-1', instructions: 'Target for spoofing probes.' },
    }), 'matterExternal/dispatch(E)')
    const taskEId = dispatchE.task.id
    const tokenE = dispatchE.receiptToken
    secrets.push(tokenE)
    const validBodyE = { taskId: taskEId, seq: 1, status: 'accepted' }
    const missingToken = await fake.callback(null, validBodyE)
    check(
      'scenarioE_missingToken401',
      missingToken.status === 401
        && missingToken.body?.code === 'external/unauthorized'
        && isDeepStrictEqual(missingToken.body?.details, { reason: 'missing-token' })
        && missingToken.headers?.['cache-control'] === 'no-store',
      { status: missingToken.status, body: missingToken.body, headers: missingToken.headers },
    )
    const wrongToken = await fake.callback('not-a-valid-receipt-token-00000000000000000000', validBodyE)
    check(
      'scenarioE_wrongToken401',
      wrongToken.status === 401
        && wrongToken.body?.code === 'external/unauthorized'
        && isDeepStrictEqual(wrongToken.body?.details, { reason: 'invalid-token' })
        && wrongToken.headers?.['cache-control'] === 'no-store',
      { status: wrongToken.status, body: wrongToken.body },
    )
    const mismatch = await fake.callback(tokenA, {
      taskId: taskDId,
      seq: 1,
      status: 'accepted',
    })
    const eventsDAfterMismatch = await externalEvents(rpc, { itemId: itemDId })
    check(
      'scenarioE_tokenMismatch403',
      dispatchE.task.id === 'TASK-7'
        && mismatch.status === 403
        && mismatch.body?.code === 'external/token-mismatch'
        && isDeepStrictEqual(mismatch.body?.details, { taskId: taskDId })
        && eventsDAfterMismatch.length === 4,
      { status: mismatch.status, body: mismatch.body, taskDEventCount: eventsDAfterMismatch.length },
    )
    const actorSpoof = await fake.callback(tokenE, {
      ...validBodyE,
      actor: 'user:owner',
    })
    const executorSpoof = await fake.callback(tokenE, {
      ...validBodyE,
      executorId: 'EXT-1',
    })
    const unknownField = await fake.callback(tokenE, {
      ...validBodyE,
      extra: 'unexpected',
    })
    const eventsEAfterSpoof = await externalEvents(rpc, { itemId: itemEId })
    const taskEAfterSpoof = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskEId }), 'matterExternal/getTask(E after spoof)')
    check(
      'scenarioE_actorAndUnknownFields400',
      actorSpoof.status === 400
        && actorSpoof.body?.code === 'external/invalid'
        && actorSpoof.body?.details?.field === 'actor'
        && executorSpoof.status === 400
        && executorSpoof.body?.code === 'external/invalid'
        && executorSpoof.body?.details?.field === 'executorId'
        && unknownField.status === 400
        && unknownField.body?.code === 'external/invalid'
        && unknownField.body?.details?.field === 'extra'
        && taskEAfterSpoof.status === 'dispatched'
        && taskEAfterSpoof.lastReceiptSeq === 0
        && eventsEAfterSpoof.length === 1
        && isDeepStrictEqual(eventsEAfterSpoof.map((event) => event.kind), ['external/dispatched']),
      {
        actor: { status: actorSpoof.status, body: actorSpoof.body },
        executor: { status: executorSpoof.status, body: executorSpoof.body },
        unknown: { status: unknownField.status, body: unknownField.body },
        taskE: taskEAfterSpoof,
      },
    )
    const oversize = await fake.callback(tokenE, validBodyE, { padToBytes: 70_000 })
    check(
      'scenarioE_bodyTooLarge413',
      oversize.status === 413
        && oversize.body?.code === 'external/invalid'
        && oversize.body?.details?.field === 'body'
        && oversize.headers?.['cache-control'] === 'no-store',
      { status: oversize.status, body: oversize.body },
    )
    const getMethod = await fake.send({
      method: 'GET',
      path: CALLBACK_PATH,
      token: tokenE,
    })
    const putMethod = await fake.send({
      method: 'PUT',
      path: CALLBACK_PATH,
      token: tokenE,
      body: validBodyE,
    })
    check(
      'scenarioE_nonPost405',
      getMethod.status === 405
        && getMethod.body?.code === 'external/invalid'
        && getMethod.body?.details?.field === 'method'
        && String(getMethod.headers?.allow ?? '').toUpperCase().includes('POST')
        && putMethod.status === 405
        && putMethod.body?.code === 'external/invalid'
        && String(putMethod.headers?.allow ?? '').toUpperCase().includes('POST'),
      {
        get: { status: getMethod.status, allow: getMethod.headers?.allow, body: getMethod.body },
        put: { status: putMethod.status, allow: putMethod.headers?.allow },
      },
    )
    const rpcEnvelopeItems = {
      type: 'client-request',
      rpcId: 'spoof-items',
      method: 'matterItems/list',
      payload: { args: { query: {} } },
    }
    const rpcEnvelopeBots = {
      type: 'client-request',
      rpcId: 'spoof-bots',
      method: 'matterBots/listBots',
      payload: { args: {} },
    }
    const tokenToItems = await fake.send({
      method: 'POST',
      path: '/api/matterItems/list',
      token: tokenE,
      body: rpcEnvelopeItems,
    })
    const tokenToBots = await fake.send({
      method: 'POST',
      path: '/api/matterBots/listBots',
      token: tokenE,
      body: rpcEnvelopeBots,
    })
    const ownerBots = rpc.valueOf(await rpc.call('matterBots', 'listBots'), 'matterBots/listBots(owner)')
    const eventsEAfterAll = await externalEvents(rpc, { itemId: itemEId })
    const taskEAfterAll = rpc.valueOf(await rpc.call('matterExternal', 'getTask', { taskId: taskEId }), 'matterExternal/getTask(E after all)')
    record.scenarios.e = {
      itemId: itemEId,
      taskId: taskEId,
      missingToken: { status: missingToken.status, body: missingToken.body },
      wrongToken: { status: wrongToken.status, body: wrongToken.body },
      mismatch: { status: mismatch.status, body: mismatch.body },
      actorField: { status: actorSpoof.status, body: actorSpoof.body },
      executorField: { status: executorSpoof.status, body: executorSpoof.body },
      unknownField: { status: unknownField.status, body: unknownField.body },
      oversize: { status: oversize.status, body: oversize.body },
      method: {
        get: { status: getMethod.status, allow: getMethod.headers?.allow, body: getMethod.body },
        put: { status: putMethod.status, allow: putMethod.headers?.allow },
      },
      rpcIsolation: {
        items: { status: tokenToItems.status, body: tokenToItems.body },
        bots: { status: tokenToBots.status, body: tokenToBots.body },
        ownerBotsOk: Array.isArray(ownerBots),
      },
      taskAfterAll: taskEAfterAll,
      externalEvents: eventsEAfterAll,
    }
    check(
      'scenarioE_receiptTokenRejectedByOwnerRpc',
      [401, 403].includes(tokenToItems.status)
        && [401, 403].includes(tokenToBots.status)
        && !JSON.stringify(tokenToItems.body ?? '').includes('"ok":true')
        && !JSON.stringify(tokenToBots.body ?? '').includes('"ok":true')
        && Array.isArray(ownerBots)
        && taskEAfterAll.status === 'dispatched'
        && taskEAfterAll.lastReceiptSeq === 0
        && eventsEAfterAll.length === 1,
      {
        items: { status: tokenToItems.status, body: tokenToItems.body },
        bots: { status: tokenToBots.status, body: tokenToBots.body },
        ownerBotsCount: ownerBots.length,
      },
    )

    const allItemEvents = await itemEvents(rpc, {})
    const allExternalEvents = await externalEvents(rpc)
    const allBotEvents = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: {},
    }), 'matterBots/events(all)').events
    const allTasks = rpc.valueOf(await rpc.call('matterExternal', 'listTasks', {
      request: { limit: 500 },
    }), 'matterExternal/listTasks(all)').tasks
    const actorViolations = []
    for (const event of allItemEvents) {
      const actor = event.payload?.actor
      if (typeof actor !== 'string' || !ALLOWED_ACTORS.includes(actor) || actor.startsWith('bot:')) {
        actorViolations.push({ stream: 'item', seq: event.seq, kind: event.kind, actor })
      }
    }
    for (const event of allExternalEvents) {
      const actor = event.payload?.actor
      const expectedActor = event.kind === 'external/dispatched'
        ? ACTOR
        : event.kind === 'external/overdue' || event.kind === 'external/escalated'
          ? SYSTEM_ACTOR
          : EXTERNAL_ACTOR
      if (typeof actor !== 'string' || actor !== expectedActor || !ALLOWED_ACTORS.includes(actor) || actor.startsWith('bot:')) {
        actorViolations.push({ stream: 'external', seq: event.seq, kind: event.kind, actor, expectedActor })
      }
    }
    const distinctActors = [...new Set([
      ...allItemEvents.map((event) => event.payload?.actor).filter((actor) => typeof actor === 'string'),
      ...allExternalEvents.map((event) => event.payload?.actor).filter((actor) => typeof actor === 'string'),
    ])].sort()
    const botActorCount = [
      ...allItemEvents.filter((event) => String(event.payload?.actor ?? '').startsWith('bot:')),
      ...allExternalEvents.filter((event) => String(event.payload?.actor ?? '').startsWith('bot:')),
    ].length
    record.audit = {
      itemEventCount: allItemEvents.length,
      externalEventCount: allExternalEvents.length,
      botEventCount: allBotEvents.length,
      taskCount: allTasks.length,
      distinctActors,
      actorViolations,
      botActorCount,
    }
    check(
      'scenarioE_actorAuditAllTrusted',
      actorViolations.length === 0
        && botActorCount === 0
        && isDeepStrictEqual(distinctActors, [EXTERNAL_ACTOR, SYSTEM_ACTOR, ACTOR].sort())
        && allBotEvents.length === 0,
      {
        distinctActors,
        actorViolations,
        botActorCount,
        itemEventCount: allItemEvents.length,
        externalEventCount: allExternalEvents.length,
        botEventCount: allBotEvents.length,
        taskCount: allTasks.length,
      },
    )

    // Task and event surfaces are captured in the record; scan the record,
    // host log, and fake-process stderr for every token, cookie, launch token.
    const surfaces = {
      getTaskA: taskAAfter,
      getTaskD: taskDAfterClosed,
      listTasksAll: allTasks,
      externalEventsAll: allExternalEvents,
      itemEventsAll: allItemEvents,
      botEventsAll: allBotEvents,
    }
    record.scenarios.e.surfaces = surfaces
    record.externalProcess.calls = fake.state.calls
    const rawRecord = JSON.stringify(record)
    const recordLeak = countSecrets(rawRecord, secrets)
    const hostLogLeak = countSecrets(host.log, secrets.filter((secret) => secret !== launched.token))
    const fakeStderrLeak = countSecrets(fake.state.stderr, secrets)
    const surfaceLeak = countSecrets(JSON.stringify(surfaces), secrets)
    record.leakScan = {
      secretCount: secrets.length,
      recordOccurrences: recordLeak.total,
      hostLogOccurrences: hostLogLeak.total,
      fakeStderrOccurrences: fakeStderrLeak.total,
      surfaceOccurrences: surfaceLeak.total,
    }
    check(
      'scenarioE_receiptTokensNeverLeak',
      recordLeak.total === 0
        && hostLogLeak.total === 0
        && fakeStderrLeak.total === 0
        && surfaceLeak.total === 0,
      record.leakScan,
    )

    record.environment.hostAliveAtEnd = !host.exited
    check('hostAliveAtEnd', !host.exited, host.exit ?? {})
  } catch (error) {
    record.fatal = { name: error?.name ?? 'Error', message: String(error?.message ?? error) }
    out(`FAIL noFatalError :: ${JSON.stringify(record.fatal).slice(0, 1200)}`)
  } finally {
    if (fake !== null) await fake.stop()
    record.externalProcess = {
      ...record.externalProcess,
      ...(fake === null ? {} : { calls: fake.state.calls, stopped: fake.state.exited === true, exit: fake.state.exit ?? null }),
    }
    await stopHost(host)
    record.environment.hostStopped = host === null ? false : host.exited === true
    if (host !== null) check('hostStopped', host.exited === true, host.exit ?? {})
    if (!options.keep) rmSync(options.root, { recursive: true, force: true })
    const rootCleaned = !existsSync(options.root)
    record.environment.isolatedRootCleaned = rootCleaned
    if (!options.keep) check('isolatedRootCleaned', rootCleaned, { root: options.root })
    if (rpc !== null) record.rpcCalls = rpc.calls
    record.finishedAt = new Date().toISOString()

    // Render evidence files, scan them for secrets, then write the final set.
    const renderFiles = () => {
      const generatedAt = record.finishedAt
      return {
        'transcript.json': `${redact(JSON.stringify(record, null, 2), secrets)}\n`,
        'timeline.json': `${redact(JSON.stringify({ generatedAt, scenarios: record.timeline }, null, 2), secrets)}\n`,
        'host-log.txt': [
          '# M5 WP3 isolated host log (launch token redacted)',
          `# generated: ${generatedAt}`,
          `# dsh: ${options.dsh} (${record.environment.dshVersion ?? 'unknown'})`,
          `# stopped: ${String(record.environment.hostStopped)}`,
          '',
          redact(host?.log ?? '', secrets).trimEnd(),
          '',
        ].join('\n'),
        'wp-m5-output.txt': `${lines.join('\n')}\n`,
      }
    }
    const filesBefore = renderFiles()
    const evidenceLeakBefore = Object.values(filesBefore)
      .reduce((sum, text) => sum + countSecrets(text, secrets).total, 0)
    check(
      'scenarioE_evidenceFilesRedacted',
      evidenceLeakBefore === 0,
      { files: Object.keys(filesBefore), leakOccurrences: evidenceLeakBefore },
    )
    record.finishedAt = new Date().toISOString()
    const allPassed = record.fatal === null && Object.values(checks).every(Boolean)
    record.ok = allPassed
    const passedCount = Object.values(checks).filter(Boolean).length
    const totalCount = Object.keys(checks).length
    out('')
    out(`M5 summary: ${String(passedCount)}/${String(totalCount)} checks passed, ok=${String(allPassed)}`)

    const files = renderFiles()
    for (const [name, text] of Object.entries(files)) {
      const leak = countSecrets(text, secrets).total
      if (leak > 0) {
        process.stderr.write(`M5 secret leak detected in ${name}: ${String(leak)} occurrences\n`)
        record.ok = false
      }
      mkdirSync(options.evidence, { recursive: true })
      writeFileSync(join(options.evidence, name), text)
    }
    // Post-write read-back scan across every written evidence file.
    for (const name of Object.keys(files)) {
      const written = readFileSync(join(options.evidence, name), 'utf8')
      if (countSecrets(written, secrets).total > 0) {
        process.stderr.write(`M5 secret leak read back from ${name}\n`)
        record.ok = false
      }
    }
    process.exitCode = record.ok && allPassed ? 0 : 1
  }
}

main().catch((error) => {
  process.stderr.write(`M5 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
