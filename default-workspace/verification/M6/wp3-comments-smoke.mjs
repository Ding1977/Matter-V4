/**
 * M6 WP3: isolated-host smoke for @matter/plugin-comments comments, the
 * independent comment_events stream, member actor derivation, and optional
 * member action registration through @matter/plugin-access.
 *
 * Assembles an isolated profile with @matter/item-controller,
 * @matter/plugin-access, and @matter/plugin-comments, boots the real DSH host
 * with its own HOME/DSH_HOME, verifies the bundle rows through --dump-config,
 * creates an Item, adds owner and member comments through the real Gateway,
 * checks list/events pagination and actors, and confirms member kernel writes
 * still fail with remote-access/denied. All launch tokens, member tokens,
 * cookies, and absolute isolated roots are redacted; the script stops the host
 * and removes its temporary root.
 *
 * Usage: node default-workspace/verification/M6/wp3-comments-smoke.mjs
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
const ACCESS_DIR = join(REPO, 'packages', 'plugins', 'access')
const COMMENTS_DIR = join(REPO, 'packages', 'plugins', 'comments')
const ACCESS_PACKAGE = '@matter/plugin-access'
const COMMENTS_PACKAGE = '@matter/plugin-comments'
const ACCESS_ROW = pluginRowId(ACCESS_PACKAGE)
const COMMENTS_ROW = pluginRowId(COMMENTS_PACKAGE)
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_ROOT = join(tmpdir(), 'm6-wp3-host')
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
    owner: {},
    member: {},
    pagination: {},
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
    for (const dir of [ACCESS_DIR, COMMENTS_DIR]) {
      if (!existsSync(join(dir, 'lib', 'host.js'))) {
        throw new Error(`missing ${join(dir, 'lib', 'host.js')}; build the plugin first`)
      }
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.env = {
      dsh: options.dsh,
      dshVersion: (version.stdout ?? '').trim(),
      node: process.version,
    }
    rawOut('# M6 WP3 isolated host comments smoke')
    out(`dsh: ${options.dsh} (${record.env.dshVersion})`)
    out(`node: ${process.version}`)
    out(`plugins: ${ACCESS_PACKAGE}, ${COMMENTS_PACKAGE}`)
    out('')

    rmSync(root, { recursive: true, force: true })
    const paths = assembleHost({ root, repo: REPO, plugins: [ACCESS_PACKAGE, COMMENTS_PACKAGE] })
    const dump = dumpConfig(options, paths)
    const accessRow = rowBlock(dump.stdout, ACCESS_ROW)
    const commentsRow = rowBlock(dump.stdout, COMMENTS_ROW)
    record.mount = { accessRow, commentsRow }
    out('## Bundle rows (--dump-config excerpt)')
    out('```yaml')
    out(accessRow || '(access row not found)')
    out(commentsRow || '(comments row not found)')
    out('```')
    check(
      'dumpConfigShowsPluginRow',
      dump.status === 0
        && commentsRow.includes(`- id: ${COMMENTS_ROW}`)
        && commentsRow.includes(`name: '${COMMENTS_PACKAGE}/host'`)
        && commentsRow.includes('config: {}'),
      { status: dump.status, stderr: dump.stderr.trim().slice(0, 300) },
    )

    const boot = await bootHost(options, paths, 'wp3', secrets)
    host = boot.state
    check(
      'hostBootAndCookie',
      boot.startupMs < STARTUP_TIMEOUT_MS
        && boot.connectStatus >= 300 && boot.connectStatus < 400
        && boot.setCookieCount > 0,
      { startupMs: boot.startupMs, connectStatus: boot.connectStatus, setCookieCount: boot.setCookieCount },
    )
    const ownerRpc = createRpc(boot.base, { cookie: boot.cookie }, record.rpcs, 'm6-wp3-owner')
    const memberRpc = createRpc(boot.base, {}, record.rpcs, 'm6-wp3-member')

    rawOut('')
    rawOut('## Owner creates an Item and comments')
    const item = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'create', { request: { title: 'Comment Target' } }),
      'matterItems/create',
    )
    record.items.target = { id: item.id, title: item.title }
    out(`created Item: id=${String(item.id)} title=${String(item.title)}`)
    check('ownerCreatesTargetItem', typeof item.id === 'string' && item.id.length > 0, record.items.target)

    const ownerComment = ownerRpc.valueOf(
      await ownerRpc.call('matterComments', 'add', { itemId: item.id, request: { body: '  Owner comment  ' } }),
      'matterComments/add (owner)',
    )
    record.owner = ownerComment
    out(`owner comment: ${JSON.stringify(ownerComment)}`)
    check(
      'ownerCommentAuthorIsUserOwner',
      ownerComment?.author === 'user:owner'
        && ownerComment?.itemId === item.id
        && ownerComment?.body === 'Owner comment'
        && typeof ownerComment?.id === 'string'
        && ownerComment?.id.startsWith('CMT-'),
      ownerComment,
    )

    const ownerSecond = ownerRpc.valueOf(
      await ownerRpc.call('matterComments', 'add', { itemId: item.id, request: { body: 'Second comment' } }),
      'matterComments/add (owner second)',
    )
    const missingItem = await ownerRpc.call('matterComments', 'add', {
      itemId: 'ITM-404',
      request: { body: 'Nowhere' },
    })
    record.owner.missingItem = missingItem
    check(
      'ownerAddMissingItemMapsCommentItemNotFound',
      missingItem.ok === false
        && missingItem.error?.code === 'comment/item-not-found'
        && missingItem.error?.details?.itemId === 'ITM-404',
      { httpStatus: missingItem.httpStatus, error: missingItem.error },
    )
    const invalidBody = await ownerRpc.call('matterComments', 'add', {
      itemId: item.id,
      request: { body: '   ' },
    })
    check(
      'ownerAddInvalidBodyMapsCommentInvalid',
      invalidBody.ok === false
        && invalidBody.error?.code === 'comment/invalid'
        && invalidBody.error?.details?.field === 'body',
      { httpStatus: invalidBody.httpStatus, error: invalidBody.error },
    )

    rawOut('')
    rawOut('## Owner creates a member and member comments')
    const created = ownerRpc.valueOf(
      await ownerRpc.call('matterAccess', 'createMember', { request: { name: 'Comment Member' } }),
      'matterAccess/createMember',
    )
    const token = created.token
    if (typeof token === 'string') secrets.push(token)
    record.member = {
      memberId: created.member?.id,
      tokenLength: typeof token === 'string' ? token.length : null,
      tokenReturnedOnce: Object.hasOwn(created, 'token'),
    }
    out(`createMember: memberId=${String(record.member.memberId)} tokenLength=${String(record.member.tokenLength)}`)
    check(
      'ownerCreateMemberReturnsTokenOnce',
      created.member?.id === 'MEM-1'
        && typeof token === 'string'
        && token.length === 47
        && token.startsWith('mat_')
        && MEMBER_TOKEN_LEAK.test(token),
      record.member,
    )

    const memberRpcWithBearer = createRpc(
      boot.base,
      { authorization: `Bearer ${token}` },
      record.rpcs,
      'm6-wp3-member-auth',
    )
    const whoami = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterAccess', 'whoami', {}),
      'matterAccess/whoami (member)',
    )
    check(
      'memberWhoamiMapsToUserActor',
      whoami?.actor === 'user:MEM-1' && whoami?.kind === 'member' && whoami?.id === 'MEM-1',
      whoami,
    )

    const memberComment = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterComments', 'add', {
        itemId: item.id,
        request: { body: 'Member comment', author: 'user:forged', actor: 'user:forged', createdAt: 1 },
      }),
      'matterComments/add (member)',
    )
    record.member.comment = memberComment
    out(`member comment: ${JSON.stringify(memberComment)}`)
    check(
      'memberCommentAuthorIsUserId',
      memberComment?.author === 'user:MEM-1'
        && memberComment?.itemId === item.id
        && memberComment?.body === 'Member comment'
        && typeof memberComment?.createdAt === 'number',
      memberComment,
    )

    rawOut('')
    rawOut('## List and event pagination with derived actors')
    const page1 = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterComments', 'list', { request: { itemId: item.id, limit: 2 } }),
      'matterComments/list page 1 (member)',
    )
    const page2 = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterComments', 'list', {
        request: { itemId: item.id, limit: 2, cursor: page1.next },
      }),
      'matterComments/list page 2 (member)',
    )
    record.pagination.list = {
      page1Ids: page1.comments?.map((comment) => comment.id),
      page1Next: page1.next,
      page2Ids: page2.comments?.map((comment) => comment.id),
      page2Next: page2.next,
    }
    out(`list page1: ${JSON.stringify(record.pagination.list)}`)
    check(
      'memberListPaginatesInOrderWithActors',
      Array.isArray(page1.comments)
        && page1.comments.length === 2
        && page1.comments[0]?.id === ownerComment.id
        && page1.comments[0]?.author === 'user:owner'
        && page1.comments[1]?.id === ownerSecond.id
        && typeof page1.next === 'string'
        && page2.comments?.length === 1
        && page2.comments[0]?.id === memberComment.id
        && page2.comments[0]?.author === 'user:MEM-1'
        && page2.next === undefined,
      record.pagination.list,
    )

    const events1 = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterComments', 'events', { request: { itemId: item.id, limit: 2 } }),
      'matterComments/events page 1 (member)',
    )
    const events2 = memberRpcWithBearer.valueOf(
      await memberRpcWithBearer.call('matterComments', 'events', {
        request: { itemId: item.id, since: events1.next, limit: 2 },
      }),
      'matterComments/events page 2 (member)',
    )
    record.pagination.events = {
      page1Seqs: events1.events?.map((event) => event.seq),
      page1Actors: events1.events?.map((event) => event.payload?.actor),
      page1Next: events1.next,
      page2Seqs: events2.events?.map((event) => event.seq),
      page2Next: events2.next,
    }
    out(`events page1: ${JSON.stringify(record.pagination.events)}`)
    check(
      'memberEventsPaginateWithSeqAndActors',
      events1.events?.length === 2
        && events1.events[0]?.seq === 1
        && events1.events[0]?.kind === 'comment/added'
        && events1.events[0]?.itemId === item.id
        && events1.events[0]?.payload?.actor === 'user:owner'
        && events1.events[1]?.seq === 2
        && events1.next === 2
        && events2.events?.length === 1
        && events2.events[0]?.seq === 3
        && events2.events[0]?.payload?.actor === 'user:MEM-1'
        && events2.events[0]?.payload?.comment?.id === memberComment.id
        && events2.next === undefined,
      record.pagination.events,
    )

    rawOut('')
    rawOut('## Member kernel writes remain denied')
    const updateCall = await memberRpcWithBearer.call('matterItems', 'update', {
      id: item.id,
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
    const itemAfter = ownerRpc.valueOf(
      await ownerRpc.call('matterItems', 'get', { id: item.id }),
      'matterItems/get (owner)',
    )
    record.items.after = { id: itemAfter.id, title: itemAfter.title, rev: itemAfter.rev }
    check(
      'commentsDoNotMutateTargetItem',
      itemAfter?.title === 'Comment Target'
        && itemAfter?.rev === item.rev
        && !JSON.stringify(itemAfter).includes('comment/added'),
      record.items.after,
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
    out(`M6 WP3 smoke summary: ${String(passed)}/${String(total)} checks passed, ok=${String(passed === total)}`)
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
    const evidencePath = join(options.evidence, 'wp3-comments-smoke.txt')
    writeFileSync(evidencePath, evidenceText)
    const reread = readFileSync(evidencePath, 'utf8')
    const rereadClean = !MEMBER_TOKEN_LEAK.test(reread) && !/dsh-auth-[A-Za-z0-9]/.test(reread)
    process.stdout.write(`evidence: ${evidencePath}\n`)
    if (passed !== total || !leakFree || !rereadClean) process.exitCode = 1
  }
}

main().catch((error) => {
  process.stderr.write(`M6 WP3 fatal: ${String(error?.stack ?? error)}\n`)
  process.exitCode = 1
})
