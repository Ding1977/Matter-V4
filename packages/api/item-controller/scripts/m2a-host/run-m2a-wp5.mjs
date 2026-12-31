/**
 * M2a WP5: remote client adapter and view-model verification against the
 * isolated DSH Web host.
 *
 * Boots the same disposable host as `run-m2a.mjs`, connects with the
 * `@matter/ui-matter` `createRemoteItemClient`, drives the nine Item methods
 * over HTTP, restores kernel errors as `RemoteClientError`, projects the
 * returned Items through the list/table/board view models, and verifies that
 * SSE frames update the projections.
 *
 * Usage: pnpm exec tsx packages/api/item-controller/scripts/m2a-host/run-m2a-wp5.mjs \
 *          [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--keep]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import {
  createRemoteItemClient,
  RemoteClientError,
  toBoardViewModel,
  toListViewModel,
  toTableViewModel,
} from '../../../../client/ui-matter/src/client/domain/index.ts'
import { assembleHost, isolatedEnv, PROFILE_NAME } from './assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..', '..', '..')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const STARTUP_TIMEOUT_MS = 90_000
const SSE_TIMEOUT_MS = 15_000
const ACTOR = 'user:owner'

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
    root: join(tmpdir(), 'm2a-wp5-host'),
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

async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(50)
  }
  return predicate()
}

/** Project Items and descriptors through all three view models. */
function projectViews(items, descriptors) {
  return {
    list: toListViewModel(items),
    table: toTableViewModel(items, descriptors),
    board: toBoardViewModel(items).map((column) => ({
      status: column.status,
      ids: column.items.map((item) => item.id),
    })),
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const lines = []
  const checks = {}
  const record = {
    phase: 'M2a WP5',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      root: options.root,
      dshBin: options.dsh,
    },
    capabilities: [],
    steps: {},
    views: {},
    sse: { frames: [] },
    errors: {},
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
  let sseController = null
  let failure = null

  try {
    if (!existsSync(options.dsh)) {
      throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.environment.dshVersion = (version.stdout ?? '').trim()
    out('# M2a WP5 remote adapter and view-model verification')
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    const paths = assembleHost({ root: options.root, repo: REPO })
    const env = isolatedEnv(paths)
    out(`profile: ${paths.profile}`)
    out('')

    // ── 1. boot isolated host and exchange token for cookie ──────────────────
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

    const client = createRemoteItemClient({ baseUrl: base, cookie })

    // ── 2. capabilities through the remote client ────────────────────────────
    const descriptors = await client.capabilities()
    const capabilityIds = descriptors.map((entry) => entry.id)
    const noDeriveOnWire = descriptors.every((entry) => !Object.prototype.hasOwnProperty.call(entry, 'derive'))
    record.capabilities = descriptors.map((entry) => ({
      id: entry.id,
      label: entry.label,
      fields: Object.keys(entry.fields),
      version: entry.version,
    }))
    check(
      'clientCapabilities',
      ['children', 'cycle', 'phase', 'milestone', 'acceptance', 'progress'].every((id) => capabilityIds.includes(id))
        && noDeriveOnWire,
      { capabilityIds, noDeriveOnWire },
    )

    // ── 3. subscribe to SSE before writing so live frames are collected ──────
    let sseFailure = null
    const events = []
    sseController = new AbortController()
    const subscription = client.subscribeEvents({
      since: 0,
      signal: sseController.signal,
      onEvent: (frame) => {
        events.push(frame)
      },
    }).catch((error) => {
      sseFailure = error
    })
    const beforeItems = (await client.list({ include: ['progress'] })).items
    record.views.before = projectViews(beforeItems, descriptors)
    check('viewsBeforeWritesEmpty', beforeItems.length === 0, { count: beforeItems.length })

    // ── 4. writes through the remote client ──────────────────────────────────
    const parent = await client.create({
      title: 'M2a WP5 parent',
      actor: ACTOR,
      requestId: 'wp5-req-parent',
    })
    const withChildren = await client.attach(parent.id, 'children', { actor: ACTOR })
    const withProgress = await client.attach(parent.id, 'progress', { actor: ACTOR })
    const withMilestone = await client.attach(parent.id, 'milestone', {
      values: { title: 'WP5 milestone', targetDate: '2026-12-31' },
      actor: ACTOR,
    })
    const childOne = await client.create({
      title: 'M2a WP5 child one',
      parentId: parent.id,
      actor: ACTOR,
      requestId: 'wp5-req-child-1',
    })
    const childTwo = await client.create({
      title: 'M2a WP5 child two',
      parentId: parent.id,
      actor: ACTOR,
      requestId: 'wp5-req-child-2',
    })
    const childInProgress = await client.update(childOne.id, {
      status: 'in_progress',
      expectedRev: childOne.rev,
      actor: ACTOR,
    })
    const childDone = await client.update(childOne.id, {
      status: 'done',
      expectedRev: childInProgress.rev,
      actor: ACTOR,
    })
    record.steps = {
      parentId: parent.id,
      capabilities: withProgress.capabilities,
      milestoneValues: withMilestone.fields.milestone,
      childOne: { id: childOne.id, status: childDone.status, rev: childDone.rev },
      childTwo: { id: childTwo.id, status: childTwo.status },
    }
    check(
      'clientCreateAttachUpdate',
      withChildren.capabilities.includes('children')
        && withProgress.capabilities.includes('progress')
        && withMilestone.capabilities.includes('milestone')
        && childOne.parentId === parent.id
        && childTwo.parentId === parent.id
        && childDone.status === 'done'
        && childDone.rev === childOne.rev + 2,
      record.steps,
    )

    const listed = await client.list({ include: ['progress'] })
    const listedParent = listed.items.find((item) => item.id === parent.id)
    const gotParent = await client.get(parent.id, { include: ['progress'] })
    const derived = await client.derive(parent.id, 'progress')
    const missing = await client.get('ITM-404')
    record.steps.listProgress = listedParent?.derived?.progress
    record.steps.derived = derived
    check(
      'clientListGetDerive',
      isDeepStrictEqual(listedParent?.derived?.progress, { done: 1, total: 2, ratio: 0.5 })
        && isDeepStrictEqual(gotParent?.derived?.progress, { done: 1, total: 2, ratio: 0.5 })
        && isDeepStrictEqual(derived, { done: 1, total: 2, ratio: 0.5 })
        && missing === undefined,
      {
        listProgress: listedParent?.derived?.progress,
        derived,
        missing: missing === undefined ? 'undefined' : missing,
      },
    )

    // ── 5. error restoration: conflict and field error ───────────────────────
    const conflict = await client.update(parent.id, {
      title: 'stale write',
      expectedRev: parent.rev + 42,
      actor: ACTOR,
    }).then(() => null, (error) => error)
    record.errors.conflict = conflict instanceof RemoteClientError
      ? { code: conflict.code, details: conflict.details, httpStatus: conflict.httpStatus }
      : { raw: String(conflict) }
    check(
      'clientConflictError',
      conflict instanceof RemoteClientError
        && conflict.code === 'item/conflict'
        && conflict.details?.itemId === parent.id
        && conflict.details?.rev === gotParent?.rev,
      record.errors.conflict,
    )

    const fieldInvalid = await client.attach(parent.id, 'cycle', {
      values: { start: 42 },
      actor: ACTOR,
    }).then(() => null, (error) => error)
    record.errors.fieldInvalid = fieldInvalid instanceof RemoteClientError
      ? { code: fieldInvalid.code, details: fieldInvalid.details, httpStatus: fieldInvalid.httpStatus }
      : { raw: String(fieldInvalid) }
    check(
      'clientFieldInvalidError',
      fieldInvalid instanceof RemoteClientError
        && fieldInvalid.code === 'item/field-invalid'
        && fieldInvalid.details?.capabilityId === 'cycle'
        && fieldInvalid.details?.field === 'start'
        && typeof fieldInvalid.details?.reason === 'string'
        && fieldInvalid.details.reason.length > 0,
      record.errors.fieldInvalid,
    )
    out('')

    // ── 6. SSE frames arrive, then re-list projects the updated views ────────
    const gotDoneEvent = await waitFor(
      () => events.some((frame) => frame.type === 'item/updated'
        && frame.itemId === childOne.id
        && frame.payload?.item?.status === 'done'),
      SSE_TIMEOUT_MS,
    )
    sseController.abort()
    await subscription
    sseController = null
    record.sse.frames = events.map((frame) => ({
      seq: frame.seq,
      type: frame.type,
      itemId: frame.itemId,
    }))
    record.sse.failure = sseFailure === null ? null : String(sseFailure?.message ?? sseFailure)
    const actors = events.map((frame) => frame.payload?.actor)
    check(
      'sseEventsReceived',
      gotDoneEvent && events.length >= 8 && events.every((frame, index) => frame.seq === index + 1),
      { gotDoneEvent, seqs: events.map((frame) => frame.seq), types: events.map((frame) => frame.type) },
    )
    check(
      'sseOwnerActorAndCleanClose',
      sseFailure === null && actors.length > 0 && actors.every((actor) => actor === ACTOR),
      { actors: [...new Set(actors)], failure: record.sse.failure },
    )

    const afterItems = (await client.list({ include: ['progress'] })).items
    const afterViews = projectViews(afterItems, descriptors)
    record.views.after = afterViews
    check('viewsAfterWritesList', afterViews.list.rows.some((row) => row.id === childOne.id && row.status === 'done')
      && afterViews.list.rows.some((row) => row.id === parent.id && row.title === 'M2a WP5 parent'), {
      rows: afterViews.list.rows.length,
    })

    const tableColumns = afterViews.table.columns.map((column) => column.path)
    const parentCells = afterViews.table.rows.find((row) => row.id === parent.id)?.cells ?? {}
    check(
      'tableViewColumnsFromDescriptors',
      afterViews.table.columns.some((column) => column.path === 'milestone.title' && column.label === 'Milestone · title')
        && afterViews.table.columns.some((column) => column.path === 'milestone.targetDate')
        && !tableColumns.includes('cycle.start')
        && parentCells['milestone.title'] === 'WP5 milestone'
        && parentCells['milestone.targetDate'] === '2026-12-31',
      { columns: afterViews.table.columns, parentCells },
    )

    const boardByStatus = new Map(afterViews.board.map((column) => [column.status, column.ids]))
    check(
      'boardViewGroupsByStatus',
      isDeepStrictEqual(afterViews.board.map((column) => column.status), ['open', 'in_progress', 'done', 'canceled'])
        && boardByStatus.get('done')?.includes(childOne.id) === true
        && boardByStatus.get('open')?.includes(parent.id) === true
        && boardByStatus.get('open')?.includes(childTwo.id) === true
        && boardByStatus.get('in_progress')?.length === 0
        && boardByStatus.get('canceled')?.length === 0,
      afterViews.board,
    )

    // Event payload reflects the same final state as the relisted projection.
    const doneEvent = events.find((frame) => frame.type === 'item/updated'
      && frame.itemId === childOne.id
      && frame.payload?.item?.status === 'done')
    const parentAfter = afterItems.find((item) => item.id === parent.id)
    check(
      'sseEventMatchesRelist',
      doneEvent !== undefined
        && doneEvent.payload.actor === ACTOR
        && parentAfter?.derived?.progress?.done === 1
        && parentAfter?.derived?.progress?.total === 2,
      { doneSeq: doneEvent?.seq, parentProgress: parentAfter?.derived?.progress },
    )

    record.environment.hostAliveAtEnd = !host.exited
    check('hostAliveAtEnd', !host.exited, host.exit ?? {})
  } catch (error) {
    failure = error
    record.fatal = { name: error?.name, message: String(error?.message ?? error) }
    out(`FAIL noFatalError :: ${JSON.stringify(record.fatal)}`)
  } finally {
    if (sseController !== null) sseController.abort()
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
      writeFileSync(join(options.evidence, 'wp5-output.txt'), `${lines.join('\n')}\n`)
      writeFileSync(join(options.evidence, 'wp5-transcript.json'), `${JSON.stringify(record, null, 2)}\n`)
      writeFileSync(join(options.evidence, 'wp5-host-log.txt'), `${redact(host?.log ?? '')}`)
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

main().catch((error) => {
  console.error(`M2a WP5 runner failed: ${String(error?.stack ?? error)}`)
  process.exitCode = 1
})
