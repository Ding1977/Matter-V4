/**
 * M2b: decision queue, answer state machine, timeline, and evidence
 * projection verification against the isolated DSH Web host.
 *
 * Reuses the disposable host assembly from `assemble.mjs` (never touches the
 * real `~/.dsh`), connects with the `@matter/ui-matter` `createRemoteItemClient`,
 * drives three decision Items through create -> queue -> answer -> history ->
 * timeline, checks failure paths and event pagination, and projects the results
 * through `toDecisionQueueViewModel` / `toTimelineViewModel` /
 * `toEvidenceViewModel`.
 *
 * Usage: node packages/api/item-controller/scripts/m2a-host/run-m2b.mjs \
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
  toDecisionQueueViewModel,
  toEvidenceViewModel,
  toTimelineViewModel,
} from '../../../../client/ui-matter/src/client/domain/index.ts'
import { assembleHost, isolatedEnv, PROFILE_NAME } from './assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..', '..', '..')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const STARTUP_TIMEOUT_MS = 90_000
const ACTOR = 'user:owner'
const DECISION_SESSION = 'ses-m2b-decision'
const APPROVAL_SESSION = 'ses-m2b-approval'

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
    root: join(tmpdir(), 'm2b-host'),
    dsh: process.env.M2A_DSH_BIN ?? DEFAULT_DSH,
    evidence: null,
    keep: false,
    selftest: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1] !== undefined) options.root = resolve(argv[++i])
    else if (arg === '--dsh' && argv[i + 1] !== undefined) options.dsh = argv[++i]
    else if (arg === '--evidence' && argv[i + 1] !== undefined) options.evidence = resolve(argv[++i])
    else if (arg === '--keep') options.keep = true
    else if (arg === '--selftest') options.selftest = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

/** Project one 1-based ordered sequence check. */
function isAscending(values) {
  return values.every((value, index) => index === 0 || value > values[index - 1])
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.selftest) {
    const check = (name, condition) => {
      const passed = Boolean(condition)
      process.stdout.write(`${passed ? 'PASS' : 'FAIL'} ${name}\n`)
      return passed
    }
    const ok = check('selftestSyntheticFailure', false)
    process.exitCode = ok ? 0 : 1
    return
  }

  const lines = []
  const checks = {}
  const record = {
    phase: 'M2b',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      root: options.root,
      dshBin: options.dsh,
    },
    capabilities: [],
    items: {},
    views: { openQueue: null, historyQueue: null },
    answers: {},
    errors: {},
    timeline: {},
    evidenceView: null,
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
  const errorOf = (error) =>
    error instanceof RemoteClientError
      ? { code: error.code, details: error.details, httpStatus: error.httpStatus }
      : { raw: String(error) }

  let host = null
  let failure = null

  try {
    if (!existsSync(options.dsh)) {
      throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.environment.dshVersion = (version.stdout ?? '').trim()
    out('# M2b decision queue, answer, timeline, and evidence verification')
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    const paths = assembleHost({ root: options.root, repo: REPO })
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
    const descriptors = await client.capabilities()
    record.capabilities = descriptors.map((entry) => entry.id)
    check(
      'decisionCapabilityListed',
      descriptors.some((entry) => entry.id === 'decision' && entry.version === 1),
      { capabilities: record.capabilities },
    )

    // ── 1. create three decision Items: decision, question, approval ──────────
    const decisionItem = await client.create({
      title: 'Pick a migration path',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'decision',
          prompt: 'Which migration path should we take?',
          options: ['A', 'B'],
          recommended: 'A',
          sessionId: DECISION_SESSION,
        },
      },
      actor: ACTOR,
      requestId: 'm2b-req-decision',
    })
    const questionItem = await client.create({
      title: 'What should the bot explore next?',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'question',
          prompt: 'Describe the next exploration topic.',
        },
      },
      actor: ACTOR,
      requestId: 'm2b-req-question',
    })
    const approvalItem = await client.create({
      title: 'Approve the release',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'approval',
          prompt: 'Approve the release candidate?',
          options: ['approve', 'reject'],
          recommended: 'approve',
          sessionId: APPROVAL_SESSION,
        },
      },
      actor: ACTOR,
      requestId: 'm2b-req-approval',
    })
    record.items = {
      decision: { id: decisionItem.id, rev: decisionItem.rev, createdAt: decisionItem.createdAt, fields: decisionItem.fields.decision },
      question: { id: questionItem.id, rev: questionItem.rev, createdAt: questionItem.createdAt, fields: questionItem.fields.decision },
      approval: { id: approvalItem.id, rev: approvalItem.rev, createdAt: approvalItem.createdAt, fields: approvalItem.fields.decision },
    }
    const decisionFields = (item) => item.fields.decision ?? {}
    check(
      'createThreeDecisionItems',
      decisionItem.capabilities.includes('decision')
        && decisionFields(decisionItem).kind === 'decision'
        && decisionFields(decisionItem).state === 'open'
        && isDeepStrictEqual(decisionFields(decisionItem).options, ['A', 'B'])
        && decisionFields(decisionItem).recommended === 'A'
        && decisionFields(decisionItem).sessionId === DECISION_SESSION
        && decisionFields(questionItem).kind === 'question'
        && decisionFields(questionItem).state === 'open'
        && decisionFields(questionItem).prompt === 'Describe the next exploration topic.'
        && decisionFields(approvalItem).kind === 'approval'
        && decisionFields(approvalItem).state === 'open'
        && isDeepStrictEqual(decisionFields(approvalItem).options, ['approve', 'reject'])
        && decisionFields(approvalItem).recommended === 'approve'
        && approvalItem.capabilities.includes('decision')
        && [decisionItem.id, questionItem.id, approvalItem.id].every((id) => /^ITM-\d+$/.test(id)),
      record.items,
    )

    // ── 2. Needs-you queue and projected cards ───────────────────────────────
    const openQuery = {
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      orderBy: [{ path: 'createdAt', dir: 'asc' }],
    }
    const openResult = await client.list(openQuery)
    const openView = toDecisionQueueViewModel(openResult.items)
    const openCards = openView.cards
    const openById = new Map(openCards.map((card) => [card.id, card]))
    record.views.openQueue = { count: openResult.items.length, next: openResult.next ?? null, cards: openCards }
    const expectedOpenIds = [decisionItem, questionItem, approvalItem]
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map((item) => item.id)
    check(
      'needsYouQueueListsThreeOpen',
      openResult.items.length === 3
        && isDeepStrictEqual(openResult.items.map((item) => item.id), expectedOpenIds)
        && openResult.items.every((item) => decisionFields(item).state === 'open'),
      { ids: openResult.items.map((item) => item.id), expectedOpenIds },
    )
    const decisionCard = openById.get(decisionItem.id)
    const questionCard = openById.get(questionItem.id)
    const approvalCard = openById.get(approvalItem.id)
    check(
      'decisionCardsProjected',
      openCards.length === 3
        && isDeepStrictEqual(decisionCard, {
          id: decisionItem.id,
          title: 'Pick a migration path',
          kind: 'decision',
          state: 'open',
          prompt: 'Which migration path should we take?',
          options: ['A', 'B'],
          recommended: 'A',
          sessionId: DECISION_SESSION,
          createdAt: decisionItem.createdAt,
          updatedAt: decisionItem.updatedAt,
        })
        && isDeepStrictEqual(questionCard, {
          id: questionItem.id,
          title: 'What should the bot explore next?',
          kind: 'question',
          state: 'open',
          prompt: 'Describe the next exploration topic.',
          createdAt: questionItem.createdAt,
          updatedAt: questionItem.updatedAt,
        })
        && isDeepStrictEqual(approvalCard, {
          id: approvalItem.id,
          title: 'Approve the release',
          kind: 'approval',
          state: 'open',
          prompt: 'Approve the release candidate?',
          options: ['approve', 'reject'],
          recommended: 'approve',
          sessionId: APPROVAL_SESSION,
          createdAt: approvalItem.createdAt,
          updatedAt: approvalItem.updatedAt,
        }),
      { decisionCard, questionCard, approvalCard },
    )
    out('')

    // ── 3. invalid option is rejected before a valid answer ──────────────────
    const badOption = await client.answer(decisionItem.id, { answer: 'C' }).then(() => null, (error) => error)
    record.errors.invalidOption = errorOf(badOption)
    check(
      'invalidOptionRejected',
      badOption instanceof RemoteClientError
        && badOption.code === 'item/field-invalid'
        && badOption.details?.capabilityId === 'decision'
        && badOption.details?.field === 'answer'
        && typeof badOption.details?.reason === 'string'
        && badOption.details.reason.includes('options'),
      record.errors.invalidOption,
    )

    // ── 4. answer all three Items; each rev + 1 and state = answered ─────────
    const decisionAnswered = await client.answer(decisionItem.id, { answer: 'A' })
    const questionAnswered = await client.answer(questionItem.id, { answer: 'Explore the cache invalidation path' })
    const approvalAnswered = await client.answer(approvalItem.id, { answer: 'approve' })
    record.answers = {
      decision: {
        id: decisionAnswered.id,
        rev: decisionAnswered.rev,
        state: decisionFields(decisionAnswered).state,
        answer: decisionFields(decisionAnswered).answer,
      },
      question: {
        id: questionAnswered.id,
        rev: questionAnswered.rev,
        state: decisionFields(questionAnswered).state,
        answer: decisionFields(questionAnswered).answer,
      },
      approval: {
        id: approvalAnswered.id,
        rev: approvalAnswered.rev,
        state: decisionFields(approvalAnswered).state,
        answer: decisionFields(approvalAnswered).answer,
      },
    }
    const answerChecks = [
      { item: decisionItem, answered: decisionAnswered, expectedAnswer: 'A', expectedRev: decisionItem.rev + 1 },
      { item: questionItem, answered: questionAnswered, expectedAnswer: 'Explore the cache invalidation path', expectedRev: questionItem.rev + 1 },
      { item: approvalItem, answered: approvalAnswered, expectedAnswer: 'approve', expectedRev: approvalItem.rev + 1 },
    ]
    check(
      'answersAdvanceStateAndRev',
      answerChecks.every(({ item, answered, expectedAnswer, expectedRev }) =>
        decisionFields(answered).state === 'answered'
        && decisionFields(answered).answer === expectedAnswer
        && answered.rev === expectedRev
        && item.rev === 1),
      record.answers,
    )
    out('')

    // ── 5. answered queue is empty and history lists all three ───────────────
    const openAfter = await client.list(openQuery)
    const historyQuery = {
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'answered' }],
      orderBy: [{ path: 'createdAt', dir: 'asc' }],
    }
    const historyResult = await client.list(historyQuery)
    const historyView = toDecisionQueueViewModel(historyResult.items)
    record.views.historyQueue = { count: historyResult.items.length, cards: historyView.cards }
    check('openQueueEmptyAfterAnswer', openAfter.items.length === 0, { count: openAfter.items.length })
    check(
      'historyQueueListsThreeAnswered',
      historyResult.items.length === 3
        && historyView.cards.length === 3
        && historyView.cards.every((card) => card.state === 'answered')
        && isDeepStrictEqual(
          historyResult.items.map((item) => item.id).sort(),
          [decisionItem.id, questionItem.id, approvalItem.id].sort(),
        ),
      { ids: historyResult.items.map((item) => item.id), cards: historyView.cards },
    )

    // Already answered is the terminal state and rejects a repeat answer.
    const repeatAnswer = await client.answer(decisionItem.id, { answer: 'A' }).then(() => null, (error) => error)
    record.errors.alreadyAnswered = errorOf(repeatAnswer)
    check(
      'alreadyAnsweredRejected',
      repeatAnswer instanceof RemoteClientError
        && repeatAnswer.code === 'item/invalid'
        && repeatAnswer.details?.field === 'state',
      record.errors.alreadyAnswered,
    )
    out('')

    // ── 6. item event timeline, pagination, and limit validation ─────────────
    const decisionEvents = await client.events({ itemId: decisionItem.id })
    const decisionSeqs = decisionEvents.events.map((event) => event.seq)
    const answerEvent = decisionEvents.events.find((event) =>
      event.kind === 'item/updated' && event.payload?.item?.fields?.decision?.state === 'answered')
    record.timeline.decisionItem = {
      seqs: decisionSeqs,
      kinds: decisionEvents.events.map((event) => event.kind),
      answerEvent: answerEvent === undefined
        ? null
        : {
            seq: answerEvent.seq,
            kind: answerEvent.kind,
            actor: answerEvent.payload?.actor,
            at: answerEvent.payload?.at,
            changed: answerEvent.payload?.changed,
            answer: answerEvent.payload?.item?.fields?.decision?.answer,
            state: answerEvent.payload?.item?.fields?.decision?.state,
            rev: answerEvent.payload?.item?.rev,
          },
    }
    check(
      'itemEventsTraceAnswer',
      decisionEvents.events.length === 2
        && decisionEvents.events.every((event) => event.itemId === decisionItem.id)
        && isAscending(decisionSeqs)
        && decisionEvents.events[0]?.kind === 'item/created'
        && answerEvent !== undefined
        && answerEvent.payload?.actor === ACTOR
        && typeof answerEvent.payload?.at === 'number'
        && Number.isFinite(answerEvent.payload?.at)
        && Array.isArray(answerEvent.payload?.changed)
        && answerEvent.payload.changed.includes('fields.decision')
        && answerEvent.payload?.item?.fields?.decision?.state === 'answered'
        && answerEvent.payload?.item?.fields?.decision?.answer === 'A'
        && answerEvent.payload?.item?.rev === decisionAnswered.rev
        && Array.isArray(answerEvent.payload?.changed)
        && answerEvent.payload.changed.length === 1,
      record.timeline.decisionItem,
    )

    const fullEvents = await client.events({})
    const pagedEvents = []
    let cursor = 0
    let pages = 0
    let next = 0
    while (next !== undefined && pages < 20) {
      const page = await client.events({ since: cursor, limit: 2 })
      pagedEvents.push(...page.events)
      pages += 1
      next = page.next
      if (next !== undefined) cursor = next
    }
    const fullSeqs = fullEvents.events.map((event) => event.seq)
    const pagedSeqs = pagedEvents.map((event) => event.seq)
    record.timeline.pagination = {
      fullSeqs,
      pagedSeqs,
      pages,
      pageSize: 2,
      nextOnLastPage: (await client.events({ since: fullSeqs[fullSeqs.length - 1] ?? 0, limit: 2 })).next ?? null,
    }
    check(
      'eventsPaginateWithoutGaps',
      fullEvents.events.length >= 6
        && isAscending(fullSeqs)
        && isDeepStrictEqual(pagedSeqs, fullSeqs)
        && new Set(pagedSeqs).size === pagedSeqs.length
        && pages === Math.ceil(fullEvents.events.length / 2)
        && record.timeline.pagination.nextOnLastPage === null
        && pagedEvents.every((event) => event.itemId.startsWith('ITM-')),
      record.timeline.pagination,
    )

    const limitZero = await client.events({ limit: 0 }).then(() => null, (error) => error)
    const limitOver = await client.events({ limit: 501 }).then(() => null, (error) => error)
    record.errors.limitZero = errorOf(limitZero)
    record.errors.limitOver = errorOf(limitOver)
    check(
      'eventsLimitOutOfRangeRejected',
      limitZero instanceof RemoteClientError
        && limitZero.code === 'item/invalid'
        && limitZero.details?.field === 'limit'
        && limitOver instanceof RemoteClientError
        && limitOver.code === 'item/invalid'
        && limitOver.details?.field === 'limit',
      { limitZero: record.errors.limitZero, limitOver: record.errors.limitOver },
    )
    out('')

    // ── 7. merge timeline projection and evidence projection ─────────────────
    const lastMatterAt = answerEvent?.payload?.at
    const sessionEvents = [
      {
        type: 'deliverables/presented',
        seq: 1,
        time: 1,
        data: {
          turn: 1,
          callId: 'call-m2b-1',
          files: [
            { path: 'reports/m2b-summary.md', description: 'M2b verification summary' },
            { path: 'reports/m2b-chart.png' },
          ],
        },
      },
      {
        type: 'workspace/changes',
        seq: 2,
        time: 9_999_999_999_999,
        data: {
          turn: 1,
          cwd: '/workspace',
          files: [
            { path: 'src/m2b.ts', display: 'src/m2b.ts', added: 12, deleted: 2 },
            { path: 'assets/logo.png', display: 'assets/logo.png', added: 0, deleted: 0, binary: true, oversized: true },
          ],
          total: 2,
          added: 12,
          deleted: 2,
        },
      },
      {
        type: 'deliverables/presented',
        seq: 3,
        time: typeof lastMatterAt === 'number' ? lastMatterAt : 0,
        data: { turn: 2, callId: 'call-m2b-2', files: [{ path: 'reports/second.md' }] },
      },
    ]
    const merged = toTimelineViewModel(decisionEvents.events, sessionEvents)
    const matterEntries = merged.filter((entry) => entry.source === 'matter')
    const dshEntries = merged.filter((entry) => entry.source === 'dsh')
    const tieIndex = merged.findIndex((entry) => entry.source === 'dsh' && entry.seq === 3)
    const matterLastIndex = merged.findIndex((entry) => entry.source === 'matter' && entry.kind === 'item/updated')
    record.timeline.merged = merged.map((entry) => ({
      source: entry.source,
      kind: entry.kind,
      seq: entry.seq,
      time: entry.time,
      ...(entry.actor === undefined ? {} : { actor: entry.actor }),
    }))
    check(
      'timelineProjectionMergesSources',
      merged.length === decisionEvents.events.length + sessionEvents.length
        && matterEntries.length === decisionEvents.events.length
        && dshEntries.length === sessionEvents.length
        && matterEntries.every((entry) => entry.kind === 'item/created' || entry.kind === 'item/updated')
        && matterEntries.some((entry) => entry.kind === 'item/updated' && entry.actor === ACTOR)
        && isDeepStrictEqual(dshEntries.map((entry) => entry.seq), [1, 3, 2])
        && merged.every((entry, index) => index === 0 || entry.time >= merged[index - 1].time)
        && tieIndex !== -1
        && matterLastIndex !== -1
        && matterLastIndex < tieIndex,
      { merged: record.timeline.merged, tieIndex, matterLastIndex },
    )

    const evidenceView = toEvidenceViewModel(sessionEvents)
    record.evidenceView = evidenceView
    check(
      'evidenceProjectionSelectsPresentedAndChanges',
      isDeepStrictEqual(evidenceView, {
        presented: [
          { path: 'reports/m2b-summary.md', description: 'M2b verification summary' },
          { path: 'reports/m2b-chart.png' },
          { path: 'reports/second.md' },
        ],
        changes: [
          { path: 'src/m2b.ts', display: 'src/m2b.ts', added: 12, deleted: 2 },
          { path: 'assets/logo.png', display: 'assets/logo.png', added: 0, deleted: 0, binary: true, oversized: true },
        ],
      }),
      evidenceView,
    )

    // ── 8. failed assertions must produce a non-zero process exit code ──────
    const probe = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--selftest'], {
      encoding: 'utf8',
      timeout: 30_000,
    })
    record.selftest = { status: probe.status, stdout: probe.stdout.trim() }
    check(
      'failedAssertionExitsNonZero',
      probe.status !== 0 && probe.status === 1 && probe.stdout.includes('FAIL selftestSyntheticFailure'),
      record.selftest,
    )

    record.environment.hostAliveAtEnd = !host.exited
    check('hostAliveAtEnd', !host.exited, host.exit ?? {})
  } catch (error) {
    failure = error
    record.fatal = { name: error?.name, message: String(error?.message ?? error) }
    out(`FAIL noFatalError :: ${JSON.stringify(record.fatal)}`)
  } finally {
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
      record.environment.hostStopped = host.exited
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
        hostAliveAtEnd: record.environment.hostAliveAtEnd,
        hostStopped: record.environment.hostStopped,
      },
      evidence: options.evidence,
    }
    out('')
    out('# summary')
    out(JSON.stringify(summary, null, 2))

    if (options.evidence !== null) {
      mkdirSync(options.evidence, { recursive: true })
      writeFileSync(join(options.evidence, 'wp-m2b-output.txt'), `${lines.join('\n')}\n`)
      writeFileSync(join(options.evidence, 'transcript.json'), `${redact(JSON.stringify(record, null, 2))}\n`)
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

main().catch((error) => {
  console.error(`M2b runner failed: ${String(error?.stack ?? error)}`)
  process.exitCode = 1
})
