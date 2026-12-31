/**
 * M2a L2 cross-process verification against an isolated DSH Web host.
 *
 * The runner assembles a disposable HOME / DSH_HOME / profile (assemble.mjs),
 * checks the composed config with `--dump-config`, boots the DSH Web host, then
 * drives it from this Node process: token-to-cookie exchange, Item RPC calls
 * (create / get / list / update / attach / derive / conflict / field error),
 * SSE replay across a disconnect, and forged `actor` attempts. The host process
 * is always stopped and the evidence files are written even on failure.
 *
 * Usage: node run-m2a.mjs [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--keep]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { assembleHost, isolatedEnv, PROFILE_NAME } from './assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..', '..', '..')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const OWNER_ACTOR = 'user:owner'
const STARTUP_TIMEOUT_MS = 90_000
const SSE_TIMEOUT_MS = 15_000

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
    root: join(tmpdir(), 'm2a-host'),
    dsh: process.env.M2A_DSH_BIN ?? DEFAULT_DSH,
    evidence: null,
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

/** Open one SSE connection and parse frames in the background. */
function openSse({ base, cookie, since }) {
  const abort = new AbortController()
  const state = { status: null, contentType: null, frames: [], raw: [], wireOk: true, error: null, closed: false }
  let resolveOpened
  let rejectOpened
  const opened = new Promise((resolvePromise, rejectPromise) => {
    resolveOpened = resolvePromise
    rejectOpened = rejectPromise
  })
  const run = async () => {
    try {
      const res = await fetch(`${base}/api/v1/events?since=${String(since)}`, {
        headers: { origin: base, cookie },
        signal: abort.signal,
      })
      state.status = res.status
      state.contentType = res.headers.get('content-type')
      resolveOpened()
      if (!res.ok || res.body === null) {
        state.bodyText = await res.text().catch(() => '')
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let index = buffer.indexOf('\n\n')
        while (index !== -1) {
          const block = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          index = buffer.indexOf('\n\n')
          if (block.trim() === '') continue
          const fields = {}
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) continue
            const colon = line.indexOf(':')
            if (colon === -1) continue
            fields[line.slice(0, colon)] = line.slice(colon + 1).replace(/^ /, '')
          }
          if (fields.data === undefined) continue
          let frame = null
          try {
            frame = JSON.parse(fields.data)
          } catch (error) {
            state.error = `invalid SSE data: ${String(error?.message ?? error)}`
            continue
          }
          const wireOk = fields.id === String(frame.seq) && fields.event === frame.type
          if (!wireOk) state.wireOk = false
          state.frames.push({ frame, id: fields.id, event: fields.event, wireOk })
          state.raw.push({ id: fields.id, event: fields.event, data: fields.data })
        }
      }
    } catch (error) {
      if (error?.name !== 'AbortError') state.error = String(error?.message ?? error)
      rejectOpened(error)
    }
  }
  void run()
  return {
    opened,
    state,
    async waitForSeq(target, timeoutMs = SSE_TIMEOUT_MS) {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (state.frames.some((entry) => entry.frame.seq >= target)) return true
        await sleep(50)
      }
      return state.frames.some((entry) => entry.frame.seq >= target)
    },
    async close() {
      if (state.closed) return
      state.closed = true
      abort.abort()
      await sleep(150)
    },
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const lines = []
  const checks = {}
  const record = {
    phase: 'M2a',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      root: options.root,
      dshBin: options.dsh,
    },
    dumpConfig: {},
    connect: {},
    rpc: [],
    sse: {},
    forgedActor: {},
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
    const suffix = detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`
    out(`${passed ? 'PASS' : 'FAIL'} ${name}${suffix}`)
    return passed
  }

  let host = null
  let sse1 = null
  let sse2 = null
  let failure = null

  try {
    if (!existsSync(options.dsh)) {
      throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.environment.dshVersion = (version.stdout ?? '').trim()
    out(`# M2a cross-process verification`)
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    const paths = assembleHost({ root: options.root, repo: REPO })
    const env = isolatedEnv(paths)
    out(`profile: ${paths.profile}`)
    out('')

    // ── 1. dump-config assertions ───────────────────────────────────────────
    const dump = spawnSync(options.dsh, ['--profile', PROFILE_NAME, '--dump-config'], {
      env,
      cwd: paths.workspace,
      encoding: 'utf8',
      timeout: 60_000,
    })
    const dumpStdout = dump.stdout ?? ''
    const dumpStderr = dump.stderr ?? ''
    const controllerRow = blockOf(dumpStdout, '- id: matter-item-controller')
    const loaderRow = blockOf(dumpStdout, '- id: typert-loader')
    record.dumpConfig = {
      status: dump.status,
      controllerRow,
      typertLoaderBlock: loaderRow,
      stderr: redact(dumpStderr),
    }
    check('dumpConfigExitZero', dump.status === 0, { status: dump.status })
    check(
      'dumpConfigControllerRow',
      controllerRow !== null && controllerRow.includes("name: '@matter/item-controller/host'"),
      { controllerRow },
    )
    check(
      'dumpConfigTypertLoaderPackages',
      loaderRow !== null
        && loaderRow.includes("'@matter/item-controller'")
        && loaderRow.includes("'@deepseek-ai/dsh-file-reference'"),
      { typertLoaderBlock: loaderRow },
    )
    check(
      'dumpConfigStderrClean',
      !/incompatib|rejected|skipped bundle|error:/i.test(dumpStderr),
      { stderr: redact(dumpStderr) },
    )
    out('')

    // ── 2. boot the isolated host ───────────────────────────────────────────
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
    out('')

    // ── 3. token -> API cookie ──────────────────────────────────────────────
    const connect = await fetch(`${base}/connect?token=${encodeURIComponent(launched.token)}`, {
      redirect: 'manual',
      headers: { origin: base },
    })
    const setCookies = connect.headers.getSetCookie()
    const cookie = setCookies.map((value) => value.split(';')[0]).join('; ')
    record.connect = {
      status: connect.status,
      location: connect.headers.get('location'),
      setCookieCount: setCookies.length,
      cookieHeaderLength: cookie.length,
    }
    check(
      'connectExchangesCookie',
      connect.status >= 300 && connect.status < 400
        && (connect.headers.get('location') ?? '').includes('remote.mux')
        && setCookies.length > 0 && cookie.length > 0,
      record.connect,
    )
    out('')

    const rpcHeaders = { 'content-type': 'application/json', cookie, origin: base }
    let rpcCounter = 0
    const rpc = async (method, args, requestNotes) => {
      rpcCounter += 1
      const rpcId = `m2a-${String(rpcCounter)}`
      const body = {
        type: 'client-request',
        rpcId,
        method: `matterItems/${method}`,
        payload: { args },
      }
      const response = await fetch(`${base}/api/matterItems/${method}`, {
        method: 'POST',
        headers: rpcHeaders,
        body: JSON.stringify(body),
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
        method,
        rpcId,
        requestBody: body,
        httpStatus: response.status,
        response: json,
        ...(requestNotes === undefined ? {} : { note: requestNotes }),
      }
      record.rpc.push(entry)
      return {
        httpStatus: response.status,
        json,
        ok: result?.ok === true,
        value: result?.value,
        error: result?.error ?? null,
        rpcId,
      }
    }

    // Unauthenticated probes: RPC and SSE must both reject the anonymous caller.
    const anonRpc = await fetch(`${base}/api/matterItems/capabilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ type: 'client-request', rpcId: 'm2a-anon', method: 'matterItems/capabilities', payload: { args: {} } }),
      signal: AbortSignal.timeout(5000),
    })
    await anonRpc.body?.cancel().catch(() => {})
    record.anonRpcStatus = anonRpc.status
    check('rpcAuthRequired', anonRpc.status === 401 || anonRpc.status === 403, { status: anonRpc.status })

    const anonSse = await fetch(`${base}/api/v1/events?since=0`, {
      headers: { origin: base },
      signal: AbortSignal.timeout(5000),
    })
    await anonSse.body?.cancel().catch(() => {})
    record.anonSseStatus = anonSse.status
    check('sseAuthRequired', anonSse.status === 401 || anonSse.status === 403, { status: anonSse.status })
    out('')

    // ── 4. open SSE before writing so live delivery is observed ─────────────
    sse1 = openSse({ base, cookie, since: 0 })
    await sse1.opened
    check('sseConnectedBeforeWrites', sse1.state.status === 200 && (sse1.state.contentType ?? '').includes('text/event-stream'), {
      status: sse1.state.status,
      contentType: sse1.state.contentType,
    })

    // ── 5. RPC writes and reads ─────────────────────────────────────────────
    const capabilities = await rpc('capabilities', {})
    const capabilityIds = Array.isArray(capabilities.value) ? capabilities.value.map((entry) => entry.id) : []
    const noDeriveOnWire = Array.isArray(capabilities.value)
      && capabilities.value.every((entry) => !Object.prototype.hasOwnProperty.call(entry, 'derive'))
    check('capabilitiesListed', capabilities.ok && ['children', 'progress', 'cycle'].every((id) => capabilityIds.includes(id)) && noDeriveOnWire, {
      capabilityIds,
      noDeriveOnWire,
    })

    const forgedCreateArgs = {
      request: { title: 'M2a parent', requestId: 'm2a-req-parent', actor: 'user:fake' },
    }
    const parentCreated = await rpc('create', forgedCreateArgs, 'forged actor inside request DTO')
    const parent = parentCreated.value
    check(
      'createWithForgedActor',
      parentCreated.ok && typeof parent?.id === 'string' && parent.title === 'M2a parent'
        && parent.status === 'open' && parent.rev === 1 && parent.parentId === null && parentCreated.httpStatus === 200,
      { item: parent },
    )
    if (!parentCreated.ok || typeof parent?.id !== 'string') throw new Error('create parent failed; cannot continue')

    const attachChildren = await rpc('attach', { id: parent.id, capabilityId: 'children', request: {} })
    check('attachChildren', attachChildren.ok && attachChildren.value?.capabilities?.includes('children'), {
      capabilities: attachChildren.value?.capabilities,
    })

    const attachProgress = await rpc('attach', { id: parent.id, capabilityId: 'progress', request: {} })
    check('attachProgress', attachProgress.ok && attachProgress.value?.capabilities?.includes('progress'), {
      capabilities: attachProgress.value?.capabilities,
    })

    const childOneCreated = await rpc('create', { request: { title: 'M2a child one', parentId: parent.id, requestId: 'm2a-req-child-1' } })
    const childTwoCreated = await rpc('create', { request: { title: 'M2a child two', parentId: parent.id, requestId: 'm2a-req-child-2' } })
    const childOne = childOneCreated.value
    const childTwo = childTwoCreated.value
    check(
      'createChildren',
      childOneCreated.ok && childTwoCreated.ok && childOne?.parentId === parent.id && childTwo?.parentId === parent.id,
      { childOne: childOne?.id, childTwo: childTwo?.id },
    )

    const listedChildren = await rpc('list', { query: { parentId: parent.id } })
    const listedChildIds = Array.isArray(listedChildren.value?.items)
      ? listedChildren.value.items.map((entry) => entry.id)
      : []
    check(
      'listChildren',
      listedChildren.ok && listedChildIds.length === 2
        && listedChildIds.includes(childOne.id) && listedChildIds.includes(childTwo.id),
      { listedChildIds },
    )

    const listedProgress = await rpc('list', { query: { capability: 'progress', include: ['progress'] } })
    const progressItem = Array.isArray(listedProgress.value?.items)
      ? listedProgress.value.items.find((entry) => entry.id === parent.id)
      : undefined
    check(
      'listWithProgressInclude',
      listedProgress.ok && progressItem !== undefined
        && isDeepStrictEqual(progressItem.derived?.progress, { done: 0, total: 2, ratio: 0 }),
      { derived: progressItem?.derived },
    )

    const childInProgress = await rpc('update', { id: childOne.id, request: { status: 'in_progress', expectedRev: childOne.rev } })
    const childDone = await rpc('update', {
      id: childOne.id,
      request: { status: 'done', expectedRev: childInProgress.value?.rev },
    })
    check(
      'updateTransitions',
      childInProgress.ok && childInProgress.value?.status === 'in_progress' && childInProgress.value?.rev === childOne.rev + 1
        && childDone.ok && childDone.value?.status === 'done' && childDone.value?.rev === childOne.rev + 2,
      { childOne: childDone.value },
    )

    const getWithProgress = await rpc('get', { id: parent.id, options: { include: ['progress'] } })
    check(
      'getWithProgress',
      getWithProgress.ok
        && isDeepStrictEqual(getWithProgress.value?.derived?.progress, { done: 1, total: 2, ratio: 0.5 })
        && getWithProgress.value?.title === 'M2a parent'
        && getWithProgress.value?.parentId === null,
      { item: getWithProgress.value },
    )

    const derived = await rpc('derive', { id: parent.id, capabilityId: 'progress' })
    check('deriveProgress', derived.ok && isDeepStrictEqual(derived.value, { done: 1, total: 2, ratio: 0.5 }), { derived: derived.value })

    const missing = await rpc('get', { id: 'ITM-404' })
    check('getMissingReturnsNull', missing.ok && missing.value === null, { value: missing.value })

    const parentCurrent = await rpc('get', { id: parent.id })
    const parentRev = parentCurrent.value?.rev
    const conflict = await rpc('update', {
      id: parent.id,
      request: { title: 'stale write', expectedRev: Number(parentRev) + 42 },
    })
    check(
      'conflictError',
      !conflict.ok && conflict.error?.code === 'item/conflict'
        && conflict.error?.details?.itemId === parent.id && conflict.error?.details?.rev === parentRev,
      { error: conflict.error },
    )

    const fieldInvalid = await rpc('attach', {
      id: parent.id,
      capabilityId: 'cycle',
      request: { values: { start: 42 } },
    })
    check(
      'fieldInvalidError',
      !fieldInvalid.ok && fieldInvalid.error?.code === 'item/field-invalid'
        && fieldInvalid.error?.details?.capabilityId === 'cycle'
        && fieldInvalid.error?.details?.field === 'start'
        && typeof fieldInvalid.error?.details?.reason === 'string'
        && fieldInvalid.error.details.reason.length > 0,
      { error: fieldInvalid.error },
    )

    const forgedTopLevelArgs = {
      request: { title: 'forged top-level', requestId: 'm2a-req-forged-args' },
      actor: 'user:fake',
    }
    const forgedTopLevel = await rpc('create', forgedTopLevelArgs, 'forged actor alongside named method parameters')
    check(
      'forgedTopLevelArgsRejected',
      !forgedTopLevel.ok && forgedTopLevel.error?.code === 'gateway/arguments-invalid',
      { error: forgedTopLevel.error },
    )

    record.forgedActor = {
      requestDtoForgery: {
        requestBody: record.rpc.find((entry) => entry.note === 'forged actor inside request DTO')?.requestBody,
        createResponse: parentCreated.json,
      },
      topLevelArgsForgery: {
        requestBody: record.rpc.find((entry) => entry.note === 'forged actor alongside named method parameters')?.requestBody,
        error: forgedTopLevel.error,
      },
    }
    out('')

    // ── 6. SSE: live frames, disconnect, replay by last seq ─────────────────
    const gotAll = await sse1.waitForSeq(7)
    const frames1 = sse1.state.frames.map((entry) => entry.frame)
    const seqs1 = frames1.map((frame) => frame.seq)
    const expectedEvents = [
      ['item/created', parent.id],
      ['capability/attached', parent.id],
      ['capability/attached', parent.id],
      ['item/created', childOne.id],
      ['item/created', childTwo.id],
      ['item/updated', childOne.id],
      ['item/updated', childOne.id],
    ]
    const eventsMatch = gotAll && seqs1.length === 7
      && expectedEvents.every(([type, itemId], index) => frames1[index]?.type === type && frames1[index]?.itemId === itemId)
      && frames1[1]?.payload?.capabilityId === 'children'
      && frames1[2]?.payload?.capabilityId === 'progress'
    check('sseLiveStreamFromZero', eventsMatch, { gotAll, seqs: seqs1, types: frames1.map((frame) => frame.type) })
    check(
      'sseFrameFormat',
      sse1.state.wireOk && frames1.every((frame, index) => sse1.state.frames[index].id === String(frame.seq) && sse1.state.frames[index].event === frame.type),
      { wireOk: sse1.state.wireOk },
    )
    const actors1 = frames1.map((frame) => frame.payload?.actor)
    check(
      'forgedActorEventsUseOwner',
      actors1.length > 0 && actors1.every((actor) => actor === OWNER_ACTOR)
        && frames1[0]?.payload?.actor === OWNER_ACTOR
        && frames1[0]?.payload?.actor !== 'user:fake',
      { actors: actors1, createdPayloadActor: frames1[0]?.payload?.actor },
    )
    record.forgedActor.requestDtoForgery.createdEventActor = frames1[0]?.payload?.actor
    record.sse.stream1 = {
      since: 0,
      status: sse1.state.status,
      contentType: sse1.state.contentType,
      frames: sse1.state.frames,
      raw: sse1.state.raw,
    }

    const lastSeq = seqs1.length > 0 ? seqs1[seqs1.length - 1] : 0
    await sse1.close()
    sse1 = null

    const childThreeCreated = await rpc('create', { request: { title: 'M2a child three', parentId: parent.id, requestId: 'm2a-req-child-3' } })
    check('createAfterDisconnect', childThreeCreated.ok && typeof childThreeCreated.value?.id === 'string', {
      childThree: childThreeCreated.value?.id,
    })

    sse2 = openSse({ base, cookie, since: lastSeq })
    await sse2.opened
    const gotReplay = await sse2.waitForSeq(lastSeq + 1)
    const frames2 = sse2.state.frames.map((entry) => entry.frame)
    const seqs2 = frames2.map((frame) => frame.seq)
    const replayOk = gotReplay && frames2.length === 1
      && seqs2[0] === lastSeq + 1
      && frames2[0]?.type === 'item/created'
      && frames2[0]?.itemId === childThreeCreated.value?.id
      && seqs2.every((seq) => seq > lastSeq)
      && sse2.state.wireOk
    check('sseReplaySinceLastSeq', replayOk, {
      lastSeq,
      since: lastSeq,
      receivedSeqs: seqs2,
      receivedTypes: frames2.map((frame) => frame.type),
    })
    record.sse.disconnect = {
      lastSeqBeforeDisconnect: lastSeq,
      writeWhileDisconnected: childThreeCreated.value?.id,
      reconnectSince: lastSeq,
      receivedSeqs: seqs2,
      frames: sse2.state.frames,
    }
    await sse2.close()
    sse2 = null

    record.environment.hostAliveAtEnd = !host.exited
    check('hostAliveAtEnd', !host.exited, host.exit ?? {})
  } catch (error) {
    failure = error
    record.fatal = { name: error?.name, message: String(error?.message ?? error) }
    out(`FAIL noFatalError :: ${JSON.stringify(record.fatal)}`)
  } finally {
    if (sse1 !== null) await sse1.close().catch(() => {})
    if (sse2 !== null) await sse2.close().catch(() => {})
    if (host !== null) {
      record.environment.hostExitedEarly = host.exited
      if (!host.exited) {
        host.child.kill('SIGTERM')
        const deadline = Date.now() + 5000
        while (!host.exited && Date.now() < deadline) await sleep(50)
        if (!host.exited) host.child.kill('SIGKILL')
        const killDeadline = Date.now() + 2000
        while (!host.exited && Date.now() < killDeadline) await sleep(50)
      }
      record.environment.hostLog = redact(host.log)
    }
    record.finishedAt = new Date().toISOString()
    record.ok = failure === null && Object.values(checks).every(Boolean)

    const summary = {
      phase: record.phase,
      ok: record.ok,
      checks,
      environment: {
        dshVersion: record.environment.dshVersion,
        port: record.environment.port,
        startupMs: record.environment.startupMs,
        node: record.environment.node,
      },
      evidence: options.evidence,
    }
    out('')
    out('# summary')
    out(JSON.stringify(summary, null, 2))

    if (options.evidence !== null) {
      mkdirSync(options.evidence, { recursive: true })
      writeFileSync(join(options.evidence, 'script-output.txt'), `${lines.join('\n')}\n`)
      writeFileSync(join(options.evidence, 'transcript.json'), `${JSON.stringify(record, null, 2)}\n`)
      writeFileSync(join(options.evidence, 'host-log.txt'), `${redact(host?.log ?? '')}`)
    }
    if (!options.keep) {
      try {
        rmSync(options.root, { recursive: true, force: true })
      } catch (error) {
        out(`cleanup warning: ${String(error)}`)
      }
    }
  }
  process.exitCode = record.ok ? 0 : 1
}

/** Extract one top-level YAML list entry from `--dump-config` output. */
function blockOf(text, header) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line === header)
  if (start === -1) return null
  const block = [lines[start]]
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('- ')) break
    block.push(lines[i])
  }
  return block.join('\n').trimEnd()
}

main().catch((error) => {
  console.error(`M2a runner failed: ${String(error?.stack ?? error)}`)
  process.exitCode = 1
})
