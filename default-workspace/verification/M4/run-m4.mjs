/**
 * M4 WP3: isolated-host Node verification for bots.
 *
 * Assembles a disposable HOME / DSH_HOME / profile, mounts
 * `@matter/item-controller/host`, `@matter/bot-controller/host`, and the
 * verification-only `matter-scripted` LLM adapter plugin, then drives the real
 * DSH agent loop over the `matterBots` and `matterItems` Remote surfaces. The
 * runner covers scenario A (success), B (retry after one simulated failure),
 * C (escalation to a decision Item and answer), and D (actor spoofing), reads
 * real DSH session events through `session/events`, and writes the evidence
 * files even on failure. It stops the host and removes the temporary root when
 * finished.
 *
 * Usage: node default-workspace/verification/M4/run-m4.mjs
 *   [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--keep]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { assembleHost, isolatedEnv, PROFILE_NAME } from '../../../packages/api/item-controller/scripts/m2a-host/assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm4-host')
const DEFAULT_EVIDENCE = SCRIPTS_DIR
const STARTUP_TIMEOUT_MS = 90_000
const RUN_TIMEOUT_MS = 60_000
const ACTOR = 'user:owner'
const SCRIPTED_PROVIDER = 'matter-scripted'
const SCRIPTED_MODEL = 'scripted'
const SCRIPTED_REPLY = 'M4 scripted run complete'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

/** Redact launch tokens, bearer credentials, and cookies from captured text. */
function redact(text) {
  return String(text)
    .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer <redacted>')
    .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
}

/** Parse optional CLI flags. */
function parseArgs(argv) {
  const options = {
    root: join(tmpdir(), 'm4-host'),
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

/** Concatenate text blocks from a DSH message content array. */
function textOfContent(content) {
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') text += block.text
  }
  return text
}

/** Whether numeric sequences are strictly ascending. */
function isAscending(values) {
  return values.every((value, index) => index === 0 || value > values[index - 1])
}

/** RPC helper for a DSH Web host; args is the object keyed by parameter name. */
function createRpc(base, cookie) {
  let counter = 0
  const calls = []
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `m4-${String(counter)}`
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

/** Poll `matterBots/getRun` until the Run reaches a terminal status. */
async function waitRun(rpc, runId, timeoutMs = RUN_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const result = await rpc.call('matterBots', 'getRun', { runId })
    const run = rpc.valueOf(result, `matterBots/getRun(${runId})`)
    last = run
    if (run !== null && ['succeeded', 'failed', 'escalated'].includes(run.status)) return run
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${runId}: ${JSON.stringify(last)}`)
}

/** Read durable DSH session events through the existing `session/events` Remote. */
async function readSessionEvents(rpc, sessionId) {
  const result = await rpc.call('session', 'events', {
    request: { address: { kind: 'session', sessionId } },
  })
  const page = rpc.valueOf(result, `session/events(${sessionId})`)
  if (!Array.isArray(page.records)) throw new Error(`session/events(${sessionId}) returned no records`)
  return page.records.map((record) => record.event)
}

/** Recursively list files under a directory. */
function walkFiles(dir, base = dir, acc = []) {
  if (!existsSync(dir)) return acc
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, base, acc)
    else if (entry.isFile()) acc.push({ full, rel: relative(base, full).split('\\').join('/') })
  }
  return acc
}

/** Locate persisted non-empty session files for one session id. */
function persistedSessionFiles(dshHome, sessionId) {
  const root = join(dshHome, 'sessions')
  return walkFiles(root)
    .filter((entry) => entry.rel.split('/').includes(sessionId))
    .map((entry) => ({ file: entry.rel, bytes: statSync(entry.full).size }))
    .filter((entry) => entry.bytes > 0)
}

/** Extract the terminal finish reason embedded in an `assistant/attempt` stream. */
function finishOfAttempt(event) {
  const stream = event?.data?.stream
  if (!Array.isArray(stream)) return null
  for (const entry of stream) {
    const chunk = entry?.chunk ?? entry
    if (chunk?.type !== 'finish') continue
    return {
      kind: chunk.reason?.kind ?? null,
      ...(chunk.reason?.failure?.code === undefined ? {} : { code: chunk.reason.failure.code }),
      ...(chunk.reason?.failure?.message === undefined ? {} : { message: chunk.reason.failure.message }),
    }
  }
  return null
}

/** Summarize real DSH session events for evidence and assertions. */
function digestSession(sessionId, events, dshHome) {
  const types = events.map((event) => event.type)
  const userMessages = events
    .filter((event) => event.type === 'user/message')
    .map((event) => ({
      seq: event.seq,
      time: event.time,
      text: textOfContent(event.data?.content ?? event.data?.message?.content).slice(0, 400),
    }))
  const assistantMessages = events
    .filter((event) => event.type === 'assistant/message')
    .map((event) => ({
      seq: event.seq,
      time: event.time,
      text: textOfContent(event.data?.message?.content).slice(0, 400),
      provider: event.data?.message?.source?.provider ?? null,
      model: event.data?.message?.source?.model ?? null,
    }))
  const assistantAttempts = events
    .filter((event) => event.type === 'assistant/attempt')
    .map((event) => ({
      seq: event.seq,
      time: event.time,
      finish: finishOfAttempt(event),
    }))
  const turnEnds = events
    .filter((event) => event.type === 'turn/end')
    .map((event) => ({
      seq: event.seq,
      reason: event.data?.reason?.kind ?? null,
      error: event.data?.reason?.error ?? null,
    }))
  return {
    sessionId,
    eventCount: events.length,
    lastSeq: events.length === 0 ? null : events[events.length - 1].seq,
    types,
    userMessages,
    assistantMessages,
    assistantAttempts,
    turnEnds,
    persistedFiles: persistedSessionFiles(dshHome, sessionId),
  }
}

/** Build one concise timeline summary value. */
function truncateSummary(text, max = 220) {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function itemSummary(event) {
  const payload = event.payload ?? {}
  if (event.kind === 'item/created' || event.kind === 'item/updated') {
    const changed = Array.isArray(payload.changed) ? ` changed=${payload.changed.join(',')}` : ''
    return `status=${payload.item?.status ?? '?'} rev=${payload.item?.rev ?? '?'}${changed}`
  }
  if (event.kind === 'capability/attached') return `capability=${payload.capabilityId ?? '?'}`
  return event.kind
}

function runSummary(event) {
  const payload = event.payload ?? {}
  if (event.kind === 'run/queued') return `attempt=${payload.attempt}`
  if (event.kind === 'run/started') return `attempt=${payload.attempt} session=${payload.sessionId}`
  if (event.kind === 'run/failed') {
    return `attempt=${payload.attempt} code=${payload.error?.code} willRetry=${String(payload.willRetry)} session=${payload.sessionId}`
  }
  if (event.kind === 'run/succeeded') {
    return `attempt=${payload.attempt} session=${payload.sessionId} evidence=${(payload.evidence ?? []).length}`
  }
  if (event.kind === 'run/escalated') return `decision=${payload.decisionItemId}`
  return event.kind
}

function sessionSummary(event) {
  if (event.type === 'user/message') {
    return truncateSummary(textOfContent(event.data?.content ?? event.data?.message?.content))
  }
  if (event.type === 'assistant/message') {
    return truncateSummary(textOfContent(event.data?.message?.content))
  }
  if (event.type === 'assistant/attempt') {
    const finish = finishOfAttempt(event)
    return `failed attempt finish=${finish?.kind ?? '?'} code=${finish?.code ?? '?'}`
  }
  if (event.type === 'turn/start') return `turn=${event.data?.turn ?? '?'}`
  if (event.type === 'step/start' || event.type === 'step/end') {
    return `turn=${event.data?.turn ?? '?'} step=${event.data?.step ?? '?'}`
  }
  if (event.type === 'turn/end') {
    return `reason=${event.data?.reason?.kind ?? '?'}`
  }
  if (event.type === 'system/message') return 'system prompt'
  return event.type
}

/** Merge Item, Run, and DSH session events into one timeline (item -> run -> session on ties). */
function mergeTimeline(itemEvents, runEvents, sessionEvents) {
  const rank = { item: 0, run: 1, session: 2 }
  const entries = []
  for (const event of itemEvents) {
    entries.push({
      source: 'item',
      kind: event.kind,
      seq: event.seq,
      time: typeof event.payload?.at === 'number' ? event.payload.at : 0,
      title: event.kind,
      summary: truncateSummary(itemSummary(event)),
      actor: event.payload?.actor ?? null,
      sessionId: null,
    })
  }
  for (const event of runEvents) {
    entries.push({
      source: 'run',
      kind: event.kind,
      seq: event.seq,
      time: typeof event.payload?.at === 'number' ? event.payload.at : 0,
      title: event.kind,
      summary: truncateSummary(runSummary(event)),
      actor: event.payload?.actor ?? null,
      sessionId: event.payload?.sessionId ?? null,
    })
  }
  for (const event of sessionEvents) {
    entries.push({
      source: 'session',
      kind: event.type,
      seq: event.seq,
      time: typeof event.time === 'number' ? event.time : 0,
      title: event.type,
      summary: truncateSummary(sessionSummary(event)),
      actor: null,
      sessionId: event.sessionId ?? null,
    })
  }
  return entries.sort((left, right) =>
    left.time - right.time
    || rank[left.source] - rank[right.source]
    || left.seq - right.seq)
}

/** Check timeline ordering and three-source coverage. */
function timelineShapeValid(entries, expectedCounts) {
  if (entries.length !== expectedCounts.item + expectedCounts.run + expectedCounts.session) return false
  const counts = { item: 0, run: 0, session: 0 }
  const rank = { item: 0, run: 1, session: 2 }
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    counts[entry.source] += 1
    if (index === 0) continue
    const previous = entries[index - 1]
    if (entry.time < previous.time) return false
    if (entry.time === previous.time && rank[entry.source] < rank[previous.source]) return false
  }
  return counts.item === expectedCounts.item
    && counts.run === expectedCounts.run
    && counts.session === expectedCounts.session
    && counts.item > 0
    && counts.run > 0
    && counts.session > 0
}

/** Stop the host process, escalating to SIGKILL if needed. */
async function stopHost(host) {
  if (host === null || host.exited) return
  host.child.kill('SIGTERM')
  const deadline = Date.now() + 10_000
  while (!host.exited && Date.now() < deadline) await sleep(50)
  if (!host.exited) {
    host.child.kill('SIGKILL')
    const killDeadline = Date.now() + 5000
    while (!host.exited && Date.now() < killDeadline) await sleep(50)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const lines = []
  const checks = {}
  const record = {
    phase: 'M4-WP3',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      root: options.root,
      dshBin: options.dsh,
      profile: PROFILE_NAME,
      scriptedProvider: SCRIPTED_PROVIDER,
      scriptedModel: SCRIPTED_MODEL,
    },
    capabilities: [],
    bots: {},
    scenarios: { a: {}, b: {}, c: {}, d: {} },
    sessions: {},
    timeline: {},
    spoofingAudit: {},
    rpcCalls: [],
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

  try {
    if (!existsSync(options.dsh)) {
      throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.environment.dshVersion = (version.stdout ?? '').trim()
    out('# M4 WP3 isolated host bots verification (scenarios A-D)')
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    const paths = assembleHost({
      root: options.root,
      repo: REPO,
      withBots: true,
      withScriptedLlm: true,
    })
    record.environment.profilePath = paths.profile
    record.environment.scriptedLlmDir = paths.scriptedLlmDir
    const env = isolatedEnv(paths)
    out(`profile: ${paths.profile}`)
    out(`scripted adapter: ${paths.scriptedLlmDir}`)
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
      'assignmentCapabilityListed',
      capabilities.some((entry) => entry.id === 'assignment' && entry.version === 1),
      { count: capabilities.length, last: capabilities[capabilities.length - 1]?.id },
    )

    // ── Scenario A: success through a real DSH agent ─────────────────────────
    const botA = rpc.valueOf(await rpc.call('matterBots', 'createBot', {
      request: {
        name: '店员 Bot',
        description: 'M4 WP3 verification bot',
        folder: 'clerk',
        provider: SCRIPTED_PROVIDER,
        model: SCRIPTED_MODEL,
      },
    }), 'matterBots/createBot(A)')
    record.bots.a = botA
    check(
      'scenarioA_createBot',
      botA.id === 'BOT-1'
        && botA.owner === ACTOR
        && botA.folder === 'clerk'
        && botA.preset === 'default'
        && botA.provider === SCRIPTED_PROVIDER
        && botA.model === SCRIPTED_MODEL,
      botA,
    )
    const itemACreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: 'M4 scenario A: bot completes an Item', capabilities: [] },
    }), 'matterItems/create(A)')
    const itemAId = itemACreated.id
    const itemAAssigned = rpc.valueOf(await rpc.call('matterBots', 'assign', {
      itemId: itemAId,
      request: { botId: botA.id },
    }), 'matterBots/assign(A)')
    const runACreated = rpc.valueOf(await rpc.call('matterBots', 'dispatch', {
      itemId: itemAId,
      request: { instructions: 'Complete the scenario A verification task.' },
    }), 'matterBots/dispatch(A)')
    const runA = await waitRun(rpc, runACreated.id)
    const itemAAfter = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemAId }), 'matterItems/get(A)')
    const itemEventsA = rpc.valueOf(await rpc.call('matterItems', 'events', {
      request: { itemId: itemAId },
    }), 'matterItems/events(A)').events
    const runEventsA = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: { itemId: itemAId },
    }), 'matterBots/events(A)').events
    const sessionAEvents = await readSessionEvents(rpc, 'matter-RUN-1-1')
    const sessionA = digestSession('matter-RUN-1-1', sessionAEvents, paths.dshHome)
    record.sessions.a = sessionA
    record.scenarios.a = {
      botId: botA.id,
      itemId: itemAId,
      assigned: itemAAssigned,
      runCreated: runACreated,
      run: runA,
      itemAfter: itemAAfter,
      itemEvents: itemEventsA,
      runEvents: runEventsA,
      session: sessionA,
    }
    check(
      'scenarioA_dispatchQueued',
      runACreated.id === 'RUN-1'
        && runACreated.status === 'queued'
        && runACreated.attempts === 0
        && runACreated.maxAttempts === 2
        && itemACreated.status === 'open'
        && itemAAssigned.capabilities.includes('assignment')
        && itemAAssigned.fields.assignment?.assignee === botA.id,
      { runCreated: runACreated, itemCreatedStatus: itemACreated.status },
    )
    check(
      'scenarioA_runSucceeded',
      runA.id === 'RUN-1'
        && runA.status === 'succeeded'
        && runA.attempts === 1
        && runA.maxAttempts === 2
        && runA.sessionId === 'matter-RUN-1-1'
        && typeof runA.summary === 'string'
        && runA.summary.includes(SCRIPTED_REPLY)
        && Array.isArray(runA.evidence)
        && runA.evidence.length > 0
        && runA.evidence.some((entry) => entry.kind === 'session' && entry.value === 'matter-RUN-1-1'),
      runA,
    )
    const itemStatusesA = itemEventsA
      .filter((event) => event.kind === 'item/created' || event.kind === 'item/updated')
      .map((event) => event.payload?.item?.status)
    const statusUpdatesA = itemEventsA.filter((event) =>
      event.kind === 'item/updated' && Array.isArray(event.payload?.changed) && event.payload.changed.includes('status'))
    check(
      'scenarioA_itemLifecycle',
      itemAAfter.status === 'done'
        && isDeepStrictEqual(itemStatusesA, ['open', 'in_progress', 'done'])
        && statusUpdatesA.length === 2
        && statusUpdatesA[0].payload.item.status === 'in_progress'
        && statusUpdatesA[0].payload.actor === 'bot:BOT-1'
        && statusUpdatesA[1].payload.item.status === 'done'
        && statusUpdatesA[1].payload.actor === 'bot:BOT-1',
      { statuses: itemStatusesA, actors: statusUpdatesA.map((event) => event.payload?.actor) },
    )
    const createdA = itemEventsA.find((event) => event.kind === 'item/created')
    const attachedA = itemEventsA.find((event) => event.kind === 'capability/attached')
    check(
      'scenarioA_itemEventActors',
      createdA?.payload?.actor === ACTOR
        && attachedA?.payload?.actor === ACTOR
        && attachedA?.payload?.capabilityId === 'assignment'
        && isAscending(itemEventsA.map((event) => event.seq)),
      {
        createdActor: createdA?.payload?.actor,
        attachedActor: attachedA?.payload?.actor,
        seqs: itemEventsA.map((event) => event.seq),
      },
    )
    const queuedA = runEventsA.find((event) => event.kind === 'run/queued')
    const startedA = runEventsA.find((event) => event.kind === 'run/started')
    const succeededA = runEventsA.find((event) => event.kind === 'run/succeeded')
    check(
      'scenarioA_runEventSequence',
      isDeepStrictEqual(runEventsA.map((event) => event.kind), ['run/queued', 'run/started', 'run/succeeded'])
        && isAscending(runEventsA.map((event) => event.seq))
        && queuedA?.payload?.actor === ACTOR
        && queuedA?.payload?.attempt === 1
        && startedA?.payload?.actor === 'bot:BOT-1'
        && startedA?.payload?.attempt === 1
        && startedA?.payload?.sessionId === 'matter-RUN-1-1'
        && succeededA?.payload?.actor === 'bot:BOT-1'
        && succeededA?.payload?.attempt === 1
        && succeededA?.payload?.sessionId === 'matter-RUN-1-1'
        && succeededA?.payload?.summary === runA.summary
        && isDeepStrictEqual(succeededA?.payload?.evidence, runA.evidence),
      { kinds: runEventsA.map((event) => event.kind), actors: runEventsA.map((event) => event.payload?.actor) },
    )
    check(
      'scenarioA_realDshSessionEvents',
      sessionA.types.includes('turn/start')
        && sessionA.types.includes('step/start')
        && sessionA.types.includes('user/message')
        && sessionA.types.includes('assistant/message')
        && sessionA.types.includes('turn/end')
        && sessionA.userMessages.some((message) => message.text.includes(itemAId) && message.text.includes('M4 scenario A'))
        && sessionA.assistantMessages.length === 1
        && sessionA.assistantMessages[0].text.includes(SCRIPTED_REPLY)
        && sessionA.assistantMessages[0].provider === SCRIPTED_PROVIDER
        && sessionA.assistantMessages[0].model === SCRIPTED_MODEL
        && sessionA.turnEnds.length === 1
        && sessionA.turnEnds[0].reason === 'completed'
        && sessionA.persistedFiles.length > 0
        && sessionA.persistedFiles.every((file) => file.bytes > 0),
      { types: sessionA.types, userCount: sessionA.userMessages.length, persisted: sessionA.persistedFiles },
    )
    const timelineA = mergeTimeline(
      itemEventsA,
      runEventsA,
      sessionAEvents.map((event) => ({ ...event, sessionId: 'matter-RUN-1-1' })),
    )
    record.timeline.a = { itemId: itemAId, runId: runA.id, entryCount: timelineA.length, entries: timelineA }
    check(
      'scenarioA_timelineThreeSources',
      timelineShapeValid(timelineA, {
        item: itemEventsA.length,
        run: runEventsA.length,
        session: sessionAEvents.length,
      })
        && timelineA.some((entry) => entry.source === 'run' && entry.actor === 'bot:BOT-1')
        && timelineA.some((entry) => entry.source === 'session' && entry.sessionId === 'matter-RUN-1-1')
        && timelineA.some((entry) => entry.source === 'item' && entry.actor === 'bot:BOT-1'),
      {
        entryCount: timelineA.length,
        counts: {
          item: timelineA.filter((entry) => entry.source === 'item').length,
          run: timelineA.filter((entry) => entry.source === 'run').length,
          session: timelineA.filter((entry) => entry.source === 'session').length,
        },
      },
    )
    out('')

    // ── Scenario B: fail once, retry in a fresh session, then succeed ────────
    const itemBCreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: 'M4 scenario B: retry after one failure', capabilities: [] },
    }), 'matterItems/create(B)')
    const itemBId = itemBCreated.id
    rpc.valueOf(await rpc.call('matterBots', 'assign', {
      itemId: itemBId,
      request: { botId: botA.id },
    }), 'matterBots/assign(B)')
    const runBCreated = rpc.valueOf(await rpc.call('matterBots', 'dispatch', {
      itemId: itemBId,
      request: { instructions: 'Complete this task [m4:fail-once]', maxAttempts: 2 },
    }), 'matterBots/dispatch(B)')
    const runB = await waitRun(rpc, runBCreated.id)
    const itemBAfter = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemBId }), 'matterItems/get(B)')
    const itemEventsB = rpc.valueOf(await rpc.call('matterItems', 'events', {
      request: { itemId: itemBId },
    }), 'matterItems/events(B)').events
    const runEventsB = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: { itemId: itemBId },
    }), 'matterBots/events(B)').events
    const sessionB1Events = await readSessionEvents(rpc, 'matter-RUN-2-1')
    const sessionB2Events = await readSessionEvents(rpc, 'matter-RUN-2-2')
    const sessionB1 = digestSession('matter-RUN-2-1', sessionB1Events, paths.dshHome)
    const sessionB2 = digestSession('matter-RUN-2-2', sessionB2Events, paths.dshHome)
    record.sessions.b1 = sessionB1
    record.sessions.b2 = sessionB2
    record.scenarios.b = {
      itemId: itemBId,
      runCreated: runBCreated,
      run: runB,
      itemAfter: itemBAfter,
      itemEvents: itemEventsB,
      runEvents: runEventsB,
      sessions: { first: sessionB1, second: sessionB2 },
    }
    const statusUpdatesB = itemEventsB.filter((event) =>
      event.kind === 'item/updated' && Array.isArray(event.payload?.changed) && event.payload.changed.includes('status'))
    check(
      'scenarioB_retrySucceeded',
      runBCreated.id === 'RUN-2'
        && runBCreated.status === 'queued'
        && runBCreated.attempts === 0
        && runB.id === 'RUN-2'
        && runB.status === 'succeeded'
        && runB.attempts === 2
        && runB.maxAttempts === 2
        && runB.sessionId === 'matter-RUN-2-2'
        && typeof runB.summary === 'string'
        && runB.summary.includes(SCRIPTED_REPLY)
        && runB.evidence.some((entry) => entry.kind === 'session' && entry.value === 'matter-RUN-2-2')
        && itemBAfter.status === 'done',
      runB,
    )
    const expectedBEventKinds = ['run/queued', 'run/started', 'run/failed', 'run/queued', 'run/started', 'run/succeeded']
    const failedB1 = runEventsB.find((event) => event.kind === 'run/failed')
    const requeuedB = runEventsB.filter((event) => event.kind === 'run/queued')[1]
    const startsB = runEventsB.filter((event) => event.kind === 'run/started')
    check(
      'scenarioB_runEventsRetry',
      isDeepStrictEqual(runEventsB.map((event) => event.kind), expectedBEventKinds)
        && isAscending(runEventsB.map((event) => event.seq))
        && runEventsB[0]?.payload?.actor === ACTOR
        && runEventsB[0]?.payload?.attempt === 1
        && failedB1?.payload?.actor === 'bot:BOT-1'
        && failedB1?.payload?.attempt === 1
        && failedB1?.payload?.sessionId === 'matter-RUN-2-1'
        && failedB1?.payload?.willRetry === true
        && failedB1?.payload?.error?.code === 'worker/failed'
        && requeuedB?.payload?.actor === 'bot:BOT-1'
        && requeuedB?.payload?.attempt === 2
        && startsB.length === 2
        && startsB[0]?.payload?.sessionId === 'matter-RUN-2-1'
        && startsB[1]?.payload?.sessionId === 'matter-RUN-2-2'
        && startsB.every((event) => event.payload?.actor === 'bot:BOT-1')
        && runEventsB[5]?.payload?.attempt === 2
        && runEventsB[5]?.payload?.sessionId === 'matter-RUN-2-2',
      {
        kinds: runEventsB.map((event) => event.kind),
        attempts: runEventsB.map((event) => event.payload?.attempt),
        failed: failedB1?.payload,
      },
    )
    check(
      'scenarioB_itemNotReopenedOnRetry',
      itemBAfter.status === 'done'
        && statusUpdatesB.length === 2
        && statusUpdatesB[0]?.payload?.item?.status === 'in_progress'
        && statusUpdatesB[0]?.payload?.actor === 'bot:BOT-1'
        && statusUpdatesB[1]?.payload?.item?.status === 'done'
        && statusUpdatesB[1]?.payload?.actor === 'bot:BOT-1',
      { statuses: statusUpdatesB.map((event) => event.payload?.item?.status) },
    )
    check(
      'scenarioB_twoSessionsPersisted',
      sessionB1.persistedFiles.length > 0
        && sessionB1.persistedFiles.every((file) => file.bytes > 0)
        && sessionB2.persistedFiles.length > 0
        && sessionB2.persistedFiles.every((file) => file.bytes > 0)
        && sessionB1.types.includes('user/message')
        && sessionB1.types.includes('assistant/attempt')
        && !sessionB1.types.includes('assistant/message')
        && sessionB1.turnEnds.length === 1
        && sessionB1.turnEnds[0]?.reason === 'error'
        && sessionB1.userMessages.some((message) => message.text.includes('[m4:fail-once]'))
        && sessionB2.types.includes('user/message')
        && sessionB2.types.includes('assistant/message')
        && sessionB2.assistantMessages.some((message) => message.text.includes(SCRIPTED_REPLY))
        && sessionB2.turnEnds.length === 1
        && sessionB2.turnEnds[0]?.reason === 'completed',
      {
        first: { types: sessionB1.types, persisted: sessionB1.persistedFiles, turnEnds: sessionB1.turnEnds },
        second: { types: sessionB2.types, persisted: sessionB2.persistedFiles, turnEnds: sessionB2.turnEnds },
      },
    )
    const timelineB = mergeTimeline(itemEventsB, runEventsB, [
      ...sessionB1Events.map((event) => ({ ...event, sessionId: 'matter-RUN-2-1' })),
      ...sessionB2Events.map((event) => ({ ...event, sessionId: 'matter-RUN-2-2' })),
    ])
    record.timeline.b = { itemId: itemBId, runId: runB.id, entryCount: timelineB.length, entries: timelineB }
    check(
      'scenarioB_timelineThreeSources',
      timelineShapeValid(timelineB, {
        item: itemEventsB.length,
        run: runEventsB.length,
        session: sessionB1Events.length + sessionB2Events.length,
      })
        && timelineB.some((entry) => entry.source === 'session' && entry.sessionId === 'matter-RUN-2-1')
        && timelineB.some((entry) => entry.source === 'session' && entry.sessionId === 'matter-RUN-2-2'),
      { entryCount: timelineB.length },
    )
    out('')

    // ── Scenario C: fail always, escalate to a decision, answer clears queue ─
    const itemCTitle = 'M4 scenario C: escalation decision'
    const itemCCreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: { title: itemCTitle, capabilities: [] },
    }), 'matterItems/create(C)')
    const itemCId = itemCCreated.id
    rpc.valueOf(await rpc.call('matterBots', 'assign', {
      itemId: itemCId,
      request: { botId: botA.id },
    }), 'matterBots/assign(C)')
    const runCCreated = rpc.valueOf(await rpc.call('matterBots', 'dispatch', {
      itemId: itemCId,
      request: { instructions: 'This task always fails [m4:fail-always]', maxAttempts: 2 },
    }), 'matterBots/dispatch(C)')
    const runC = await waitRun(rpc, runCCreated.id)
    const itemCAfter = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemCId }), 'matterItems/get(C)')
    const runEventsC = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: { itemId: itemCId },
    }), 'matterBots/events(C)').events
    const decisionId = runC.escalationItemId
    if (typeof decisionId !== 'string') throw new Error(`scenario C Run did not escalate: ${JSON.stringify(runC)}`)
    const decisionItem = rpc.valueOf(await rpc.call('matterItems', 'get', { id: decisionId }), 'matterItems/get(C decision)')
    const decisionEvents = rpc.valueOf(await rpc.call('matterItems', 'events', {
      request: { itemId: decisionId },
    }), 'matterItems/events(C decision)').events
    const openQueueC = rpc.valueOf(await rpc.call('matterItems', 'list', {
      query: {
        capability: 'decision',
        where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
        orderBy: [{ path: 'createdAt', dir: 'asc' }],
      },
    }), 'matterItems/list(C open)')
    const sessionC1Events = await readSessionEvents(rpc, 'matter-RUN-3-1')
    const sessionC2Events = await readSessionEvents(rpc, 'matter-RUN-3-2')
    const sessionC1 = digestSession('matter-RUN-3-1', sessionC1Events, paths.dshHome)
    const sessionC2 = digestSession('matter-RUN-3-2', sessionC2Events, paths.dshHome)
    record.sessions.c1 = sessionC1
    record.sessions.c2 = sessionC2
    record.scenarios.c = {
      itemId: itemCId,
      runCreated: runCCreated,
      run: runC,
      itemAfter: itemCAfter,
      runEvents: runEventsC,
      decisionItem,
      decisionEvents,
      openQueueBeforeAnswer: openQueueC.items.map((item) => item.id),
      sessions: { first: sessionC1, second: sessionC2 },
    }
    check(
      'scenarioC_escalated',
      runCCreated.id === 'RUN-3'
        && runC.id === 'RUN-3'
        && runC.status === 'escalated'
        && runC.attempts === 2
        && runC.maxAttempts === 2
        && runC.sessionId === 'matter-RUN-3-2'
        && typeof runC.escalationItemId === 'string'
        && runC.error?.code === 'worker/failed'
        && itemCAfter.status === 'in_progress',
      { run: runC, itemStatus: itemCAfter.status },
    )
    const failedC = runEventsC.filter((event) => event.kind === 'run/failed')
    const escalatedC = runEventsC.find((event) => event.kind === 'run/escalated')
    check(
      'scenarioC_runEventsEscalation',
      isDeepStrictEqual(runEventsC.map((event) => event.kind), [
        'run/queued', 'run/started', 'run/failed', 'run/queued', 'run/started', 'run/failed', 'run/escalated',
      ])
        && failedC.length === 2
        && failedC[0]?.payload?.willRetry === true
        && failedC[0]?.payload?.sessionId === 'matter-RUN-3-1'
        && failedC[1]?.payload?.willRetry === false
        && failedC[1]?.payload?.sessionId === 'matter-RUN-3-2'
        && failedC[1]?.payload?.actor === 'bot:BOT-1'
        && escalatedC?.payload?.actor === 'bot:BOT-1'
        && escalatedC?.payload?.decisionItemId === decisionId,
      { kinds: runEventsC.map((event) => event.kind), failed: failedC.map((event) => event.payload) },
    )
    const decisionFields = decisionItem.fields?.decision ?? {}
    check(
      'scenarioC_decisionItemShape',
      decisionItem.title === `升级：${itemCTitle}`
        && decisionItem.capabilities.includes('decision')
        && decisionItem.parentId === null
        && decisionFields.kind === 'decision'
        && decisionFields.state === 'open'
        && typeof decisionFields.prompt === 'string'
        && decisionFields.prompt.includes(itemCId)
        && decisionFields.prompt.includes('worker/failed')
        && decisionFields.prompt.includes('RUN-3')
        && decisionFields.prompt.includes('matter-RUN-3-2')
        && isDeepStrictEqual(decisionFields.options, ['retry', 'cancel'])
        && decisionFields.recommended === 'retry'
        && decisionFields.sessionId === 'matter-RUN-3-2',
      { id: decisionItem.id, title: decisionItem.title, fields: decisionFields, parentId: decisionItem.parentId },
    )
    const decisionCreated = decisionEvents.find((event) => event.kind === 'item/created')
    check(
      'scenarioC_decisionCreatedByBot',
      decisionCreated?.payload?.actor === 'bot:BOT-1'
        && decisionCreated?.payload?.item?.id === decisionId
        && decisionCreated?.payload?.item?.capabilities?.includes('decision'),
      { createdActor: decisionCreated?.payload?.actor, kinds: decisionEvents.map((event) => event.kind) },
    )
    check(
      'scenarioC_needsYouQueueBeforeAnswer',
      openQueueC.items.length === 1
        && openQueueC.items[0].id === decisionId
        && openQueueC.items[0].fields?.decision?.state === 'open',
      { ids: openQueueC.items.map((item) => item.id) },
    )
    const decisionAnswered = rpc.valueOf(await rpc.call('matterItems', 'answer', {
      itemId: decisionId,
      request: { answer: 'retry' },
    }), 'matterItems/answer(C)')
    const openQueueAfterC = rpc.valueOf(await rpc.call('matterItems', 'list', {
      query: {
        capability: 'decision',
        where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
        orderBy: [{ path: 'createdAt', dir: 'asc' }],
      },
    }), 'matterItems/list(C open after)')
    const historyQueueC = rpc.valueOf(await rpc.call('matterItems', 'list', {
      query: {
        capability: 'decision',
        where: [{ path: 'decision.state', op: 'eq', value: 'answered' }],
        orderBy: [{ path: 'createdAt', dir: 'asc' }],
      },
    }), 'matterItems/list(C history)')
    const decisionEventsAfter = rpc.valueOf(await rpc.call('matterItems', 'events', {
      request: { itemId: decisionId },
    }), 'matterItems/events(C decision after)').events
    const answerEvent = decisionEventsAfter.find((event) =>
      event.kind === 'item/updated' && event.payload?.item?.fields?.decision?.state === 'answered')
    record.scenarios.c.answer = {
      item: decisionAnswered,
      openQueueAfter: openQueueAfterC.items.map((item) => item.id),
      historyQueue: historyQueueC.items.map((item) => item.id),
      answerEvent,
    }
    check(
      'scenarioC_answerClearsQueue',
      decisionAnswered.fields?.decision?.state === 'answered'
        && decisionAnswered.fields?.decision?.answer === 'retry'
        && decisionAnswered.rev === decisionItem.rev + 1
        && openQueueAfterC.items.length === 0
        && historyQueueC.items.length === 1
        && historyQueueC.items[0].id === decisionId
        && historyQueueC.items[0].fields?.decision?.state === 'answered'
        && answerEvent?.payload?.actor === ACTOR
        && Array.isArray(answerEvent?.payload?.changed)
        && answerEvent.payload.changed.includes('fields.decision'),
      {
        answered: decisionAnswered.fields?.decision,
        openQueueAfter: openQueueAfterC.items.map((item) => item.id),
        historyQueue: historyQueueC.items.map((item) => item.id),
        answerActor: answerEvent?.payload?.actor,
      },
    )
    check(
      'scenarioC_failedSessionsPersisted',
      sessionC1.persistedFiles.length > 0
        && sessionC2.persistedFiles.length > 0
        && sessionC1.persistedFiles.every((file) => file.bytes > 0)
        && sessionC2.persistedFiles.every((file) => file.bytes > 0)
        && sessionC1.turnEnds.every((turn) => turn.reason === 'error')
        && sessionC2.turnEnds.every((turn) => turn.reason === 'error')
        && sessionC1.types.includes('assistant/attempt')
        && sessionC2.types.includes('assistant/attempt')
        && !sessionC2.types.includes('assistant/message')
        && decisionFields.sessionId === 'matter-RUN-3-2',
      {
        first: { types: sessionC1.types, persisted: sessionC1.persistedFiles },
        second: { types: sessionC2.types, persisted: sessionC2.persistedFiles },
      },
    )
    const timelineC = mergeTimeline(
      rpc.valueOf(await rpc.call('matterItems', 'events', {
        request: { itemId: itemCId },
      }), 'matterItems/events(C timeline)').events,
      runEventsC,
      [
        ...sessionC1Events.map((event) => ({ ...event, sessionId: 'matter-RUN-3-1' })),
        ...sessionC2Events.map((event) => ({ ...event, sessionId: 'matter-RUN-3-2' })),
      ],
    )
    record.timeline.c = { itemId: itemCId, runId: runC.id, entryCount: timelineC.length, entries: timelineC }
    check(
      'scenarioC_timelineThreeSources',
      timelineC.some((entry) => entry.source === 'item')
        && timelineC.some((entry) => entry.source === 'run')
        && timelineC.some((entry) => entry.source === 'session')
        && timelineC.some((entry) => entry.source === 'run' && entry.kind === 'run/escalated')
        && timelineC.every((entry, index) => index === 0 || entry.time >= timelineC[index - 1].time),
      { entryCount: timelineC.length },
    )
    out('')

    // ── Scenario D: actor spoofing is stripped on every path ─────────────────
    const botB = rpc.valueOf(await rpc.call('matterBots', 'createBot', {
      request: {
        name: 'Spoof target Bot',
        folder: 'spoof-target',
        provider: SCRIPTED_PROVIDER,
        model: SCRIPTED_MODEL,
        actor: 'bot:BOT-1',
        owner: 'bot:BOT-1',
      },
    }), 'matterBots/createBot(D)')
    record.bots.b = botB
    const botBCreatedEvents = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: { botId: botB.id },
    }), 'matterBots/events(D bot)').events
    const botBCreated = botBCreatedEvents.find((event) => event.kind === 'bot/created')
    check(
      'scenarioD_createBotActorStripped',
      botB.id === 'BOT-2'
        && botB.owner === ACTOR
        && botB.folder === 'spoof-target'
        && botBCreated?.payload?.actor === ACTOR
        && botBCreated?.payload?.name === 'Spoof target Bot'
        && botBCreated?.payload?.folder === 'spoof-target'
        && botBCreated?.payload?.preset === 'default',
      { bot: botB, created: botBCreated?.payload },
    )
    const itemDCreated = rpc.valueOf(await rpc.call('matterItems', 'create', {
      request: {
        title: 'M4 scenario D: spoof resistance',
        capabilities: [],
        actor: 'bot:BOT-2',
      },
    }), 'matterItems/create(D)')
    const itemDId = itemDCreated.id
    const itemDAssigned = rpc.valueOf(await rpc.call('matterBots', 'assign', {
      itemId: itemDId,
      request: { botId: botA.id, actor: 'bot:BOT-2' },
    }), 'matterBots/assign(D)')
    const runDCreated = rpc.valueOf(await rpc.call('matterBots', 'dispatch', {
      itemId: itemDId,
      request: {
        instructions: 'Complete the scenario D task.',
        actor: 'bot:BOT-2',
        botId: botB.id,
      },
    }), 'matterBots/dispatch(D)')
    const runD = await waitRun(rpc, runDCreated.id)
    const itemDAfter = rpc.valueOf(await rpc.call('matterItems', 'get', { id: itemDId }), 'matterItems/get(D)')
    const itemEventsD = rpc.valueOf(await rpc.call('matterItems', 'events', {
      request: { itemId: itemDId },
    }), 'matterItems/events(D)').events
    const runEventsD = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: { itemId: itemDId },
    }), 'matterBots/events(D)').events
    const sessionDEvents = await readSessionEvents(rpc, 'matter-RUN-4-1')
    const sessionD = digestSession('matter-RUN-4-1', sessionDEvents, paths.dshHome)
    record.sessions.d = sessionD
    record.scenarios.d = {
      botB,
      botBCreatedEvent: botBCreated,
      itemId: itemDId,
      itemCreated: itemDCreated,
      assigned: itemDAssigned,
      runCreated: runDCreated,
      run: runD,
      itemAfter: itemDAfter,
      itemEvents: itemEventsD,
      runEvents: runEventsD,
      session: sessionD,
    }
    check(
      'scenarioD_assignAndDispatchStripActor',
      itemDAssigned.fields?.assignment?.assignee === botA.id
        && runDCreated.botId === botA.id
        && runDCreated.status === 'queued'
        && runD.id === 'RUN-4'
        && runD.botId === botA.id
        && runD.status === 'succeeded'
        && runD.sessionId === 'matter-RUN-4-1'
        && itemDAfter.status === 'done',
      {
        assignee: itemDAssigned.fields?.assignment?.assignee,
        runCreatedBotId: runDCreated.botId,
        runBotId: runD.botId,
        sessionId: runD.sessionId,
      },
    )
    const createdD = itemEventsD.find((event) => event.kind === 'item/created')
    const attachedD = itemEventsD.find((event) => event.kind === 'capability/attached')
    const queuedD = runEventsD.find((event) => event.kind === 'run/queued')
    const startedD = runEventsD.find((event) => event.kind === 'run/started')
    const succeededD = runEventsD.find((event) => event.kind === 'run/succeeded')
    check(
      'scenarioD_eventActorsAreServerDerived',
      createdD?.payload?.actor === ACTOR
        && attachedD?.payload?.actor === ACTOR
        && queuedD?.payload?.actor === ACTOR
        && startedD?.payload?.actor === 'bot:BOT-1'
        && succeededD?.payload?.actor === 'bot:BOT-1'
        && queuedD?.payload?.attempt === 1
        && startedD?.payload?.sessionId === 'matter-RUN-4-1'
        && sessionD.persistedFiles.length > 0
        && sessionD.assistantMessages.some((message) => message.text.includes(SCRIPTED_REPLY)),
      {
        created: createdD?.payload?.actor,
        attached: attachedD?.payload?.actor,
        queued: queuedD?.payload?.actor,
        started: startedD?.payload?.actor,
        succeeded: succeededD?.payload?.actor,
      },
    )
    // Audit every stored Bot and Item event: bot:* actors may only appear on
    // runtime-driven events, never on human-initiated writes.
    const allBotEvents = rpc.valueOf(await rpc.call('matterBots', 'events', {
      request: {},
    }), 'matterBots/events(all)').events
    const allItemEvents = rpc.valueOf(await rpc.call('matterItems', 'events', {
      request: {},
    }), 'matterItems/events(all)').events
    const escalationId = decisionId
    const botActorViolations = []
    for (const event of allBotEvents) {
      const actor = event.payload?.actor
      if (typeof actor !== 'string' || !actor.startsWith('bot:')) continue
      const isRuntimeKind = ['run/started', 'run/failed', 'run/succeeded', 'run/escalated'].includes(event.kind)
        || (event.kind === 'run/queued' && event.payload?.attempt > 1)
      if (!isRuntimeKind || actor !== `bot:${event.botId}`) {
        botActorViolations.push({ stream: 'run', seq: event.seq, kind: event.kind, actor, botId: event.botId })
      }
    }
    for (const event of allItemEvents) {
      const actor = event.payload?.actor
      if (typeof actor !== 'string' || !actor.startsWith('bot:')) continue
      const isRuntimeStatus = event.kind === 'item/updated'
        && Array.isArray(event.payload?.changed)
        && event.payload.changed.includes('status')
      const isEscalationCreate = event.kind === 'item/created' && event.itemId === escalationId
      const isBotActor = actor === 'bot:BOT-1'
      if (!(isRuntimeStatus || isEscalationCreate) || !isBotActor) {
        botActorViolations.push({ stream: 'item', seq: event.seq, kind: event.kind, itemId: event.itemId, actor })
      }
    }
    const bot2Actors = [
      ...allBotEvents.filter((event) => event.payload?.actor === 'bot:BOT-2'),
      ...allItemEvents.filter((event) => event.payload?.actor === 'bot:BOT-2'),
    ]
    record.spoofingAudit = {
      botEventKinds: allBotEvents.map((event) => ({ seq: event.seq, kind: event.kind, actor: event.payload?.actor })),
      itemEventKinds: allItemEvents.map((event) => ({ seq: event.seq, kind: event.kind, actor: event.payload?.actor })),
      violations: botActorViolations,
      bot2ActorCount: bot2Actors.length,
    }
    check(
      'scenarioD_noNonBotPathProducesBotActor',
      botActorViolations.length === 0 && bot2Actors.length === 0,
      { violations: botActorViolations, bot2ActorCount: bot2Actors.length },
    )
    const timelineD = mergeTimeline(
      itemEventsD,
      runEventsD,
      sessionDEvents.map((event) => ({ ...event, sessionId: 'matter-RUN-4-1' })),
    )
    record.timeline.d = { itemId: itemDId, runId: runD.id, entryCount: timelineD.length, entries: timelineD }
    check(
      'scenarioD_timelineThreeSources',
      timelineShapeValid(timelineD, {
        item: itemEventsD.length,
        run: runEventsD.length,
        session: sessionDEvents.length,
      }),
      { entryCount: timelineD.length },
    )

    record.environment.hostAliveAtEnd = !host.exited
    check('hostAliveAtEnd', !host.exited, host.exit ?? {})
  } catch (error) {
    record.fatal = { name: error?.name ?? 'Error', message: String(error?.message ?? error) }
    out(`FAIL noFatalError :: ${JSON.stringify(record.fatal)}`)
  } finally {
    await stopHost(host)
    record.environment.hostStopped = host === null ? false : host.exited === true
    if (host !== null) check('hostStopped', host.exited === true, host.exit ?? {})
    if (!options.keep) rmSync(options.root, { recursive: true, force: true })
    const rootCleaned = !existsSync(options.root)
    record.environment.isolatedRootCleaned = rootCleaned
    if (!options.keep) check('isolatedRootCleaned', rootCleaned, { root: options.root })
    if (rpc !== null) record.rpcCalls = rpc.calls
    record.finishedAt = new Date().toISOString()
    const allPassed = record.fatal === null && Object.values(checks).every(Boolean)
    record.ok = allPassed
    const passedCount = Object.values(checks).filter(Boolean).length
    const totalCount = Object.keys(checks).length
    out('')
    out(`M4 summary: ${String(passedCount)}/${String(totalCount)} checks passed, ok=${String(allPassed)}`)

    mkdirSync(options.evidence, { recursive: true })
    const generatedAt = record.finishedAt
    writeFileSync(
      join(options.evidence, 'transcript.json'),
      `${redact(JSON.stringify(record, null, 2))}\n`,
    )
    writeFileSync(
      join(options.evidence, 'session-records.json'),
      `${redact(JSON.stringify({ generatedAt, sessions: record.sessions }, null, 2))}\n`,
    )
    writeFileSync(
      join(options.evidence, 'timeline.json'),
      `${redact(JSON.stringify({ generatedAt, scenarios: record.timeline }, null, 2))}\n`,
    )
    writeFileSync(
      join(options.evidence, 'host-log.txt'),
      [
        '# M4 WP3 isolated host log (launch token redacted)',
        `# generated: ${generatedAt}`,
        `# dsh: ${options.dsh} (${record.environment.dshVersion ?? 'unknown'})`,
        `# stopped: ${String(record.environment.hostStopped)}`,
        '',
        redact(host?.log ?? '').trimEnd(),
        '',
      ].join('\n'),
    )
    writeFileSync(
      join(options.evidence, 'wp-m4-output.txt'),
      `${lines.join('\n')}\n`,
    )
    process.exitCode = allPassed ? 0 : 1
  }
}

main().catch((error) => {
  process.stderr.write(`M4 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})