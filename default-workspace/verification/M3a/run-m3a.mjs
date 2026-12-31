/**
 * M3a browser verification against an isolated DSH Web host.
 *
 * The runner assembles a disposable HOME / DSH_HOME / profile with both the
 * Item controller and the `@matter/ui-matter` browser plugin, boots the DSH Web
 * host, seeds Items through the remote contract, then drives a headless Chrome
 * page over the real UI: the same Items across list / table / board views, the
 * document detail with BlockNote editing and an embedded Item view, the aside
 * tabs, and one decision card answer. It captures screenshots, records video,
 * encodes the GIF with the shared record-browser-gif encoder, and writes the
 * evidence files even on failure.
 *
 * Usage: node default-workspace/verification/M3a/run-m3a.mjs
 *   [--root <dir>] [--dsh <bin>] [--evidence <dir>] [--work <dir>] [--keep]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assembleHost, isolatedEnv } from '../../../packages/api/item-controller/scripts/m2a-host/assemble.mjs'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..')
const DEFAULT_DSH = '/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh'
const DEFAULT_EVIDENCE = join(REPO, 'default-workspace', 'verification', 'M3a')
const DEFAULT_WORK = join(REPO, '.playwright-mcp', 'm3a-wp6')
const GIF_ENCODER = join(REPO, '.agents', 'skills', 'record-browser-gif', 'scripts', 'encode_gif.py')
const PROFILE_NAME = 'm3a'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const STARTUP_TIMEOUT_MS = 90_000
const VIEWPORT = { width: 1440, height: 900 }

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

/** Redact launch tokens and cookies from captured text. */
function redact(text) {
  return String(text)
    .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer <redacted>')
    .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
}

/** Parse optional CLI flags. */
function parseArgs(argv) {
  const options = {
    root: join(tmpdir(), 'm3a-host'),
    dsh: process.env.M2A_DSH_BIN ?? DEFAULT_DSH,
    evidence: DEFAULT_EVIDENCE,
    work: DEFAULT_WORK,
    keep: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1] !== undefined) options.root = resolve(argv[++i])
    else if (arg === '--dsh' && argv[i + 1] !== undefined) options.dsh = argv[++i]
    else if (arg === '--evidence' && argv[i + 1] !== undefined) options.evidence = resolve(argv[++i])
    else if (arg === '--work' && argv[i + 1] !== undefined) options.work = resolve(argv[++i])
    else if (arg === '--keep') options.keep = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

/** Load playwright-core from the environment, repo, or global npm tree. */
function loadPlaywright() {
  const candidates = [
    process.env.M3A_PLAYWRIGHT_CORE,
    'playwright-core',
    join(homedir(), '.npm-global', 'lib', 'node_modules', 'playwright-core'),
    join(REPO, 'node_modules', 'playwright-core'),
  ].filter((candidate) => typeof candidate === 'string' && candidate !== '')
  for (const candidate of candidates) {
    try {
      const loaded = createRequire(import.meta.url)(candidate)
      if (typeof loaded.chromium?.launch === 'function') return loaded
    } catch (_error) {
      // Try the next candidate path.
    }
  }
  throw new Error('playwright-core not found; set M3A_PLAYWRIGHT_CORE to an installed playwright-core directory')
}

/** Read the installed playwright-core version without relying on an unexported manifest path. */
function playwrightVersion() {
  const candidates = [
    process.env.M3A_PLAYWRIGHT_CORE,
    join(homedir(), '.npm-global', 'lib', 'node_modules', 'playwright-core', 'package.json'),
    join(REPO, 'node_modules', 'playwright-core', 'package.json'),
  ].filter((candidate) => typeof candidate === 'string' && candidate !== '')
  for (const candidate of candidates) {
    const manifest = candidate.endsWith('package.json') ? candidate : join(candidate, 'package.json')
    if (!existsSync(manifest)) continue
    try {
      const parsed = createRequire(import.meta.url)(manifest)
      if (typeof parsed.version === 'string') return parsed.version
    } catch (_error) {
      // Try the next candidate.
    }
  }
  return null
}

/** Create the token-to-cookie exchange RPC helper. */
function createRpc(base, cookie) {
  let counter = 0
  const calls = []
  const rpc = async (method, args) => {
    counter += 1
    const rpcId = `m3a-${String(counter)}`
    const response = await fetch(`${base}/api/matterItems/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: base },
      body: JSON.stringify({ type: 'client-request', rpcId, method: `matterItems/${method}`, payload: { args } }),
    })
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch (_error) {
      json = { parseError: text }
    }
    const result = json?.result ?? null
    calls.push({ method, rpcId, httpStatus: response.status, ok: result?.ok === true, error: result?.error ?? null })
    if (result?.ok !== true) {
      throw new Error(`RPC ${method} failed: ${JSON.stringify(result?.error ?? json)}`)
    }
    return result.value
  }
  return { rpc, calls }
}

/** Dismiss first-run preview and onboarding dialogs. */
async function dismissFirstRunDialogs(page) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const cont = page.getByRole('button', { name: '继续', exact: true })
    if (await cont.count()) {
      await cont.first().click().catch(() => {})
      await page.waitForTimeout(400)
      continue
    }
    const close = page.locator('[role="dialog"] button[aria-label="关闭"]')
    if (await close.count()) {
      await close.first().click().catch(() => {})
      await page.waitForTimeout(400)
      continue
    }
    if (await page.locator('[role="dialog"]').count()) {
      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)
      continue
    }
    break
  }
}

/** Wait until the document body autosave reaches the saved state. */
async function waitForBodyState(page, state, timeoutMs = 8_000) {
  await page.waitForFunction(
    (expected) => document.querySelector('[data-matter-body]')?.getAttribute('data-matter-body-state') === expected,
    state,
    { timeout: timeoutMs },
  )
}

/** Read visible ids from a selector. */
async function idsOf(page, selector, attribute) {
  return page.evaluate(({ selector: query, attribute: attr }) =>
    Array.from(document.querySelectorAll(query))
      .map((element) => element.getAttribute(attr))
      .filter(Boolean)
      .sort(),
  { selector, attribute })
}

/** Start a CDP screencast that saves every repaint frame with its timestamp. */
async function startScreencast(context, page, framesDir) {
  rmSync(framesDir, { recursive: true, force: true })
  mkdirSync(framesDir, { recursive: true })
  const cdp = await context.newCDPSession(page)
  const frames = []
  let startTime = null
  cdp.on('Page.screencastFrame', (params) => {
    if (params?.data === undefined || params.metadata?.timestamp === undefined) return
    if (startTime === null) startTime = params.metadata.timestamp
    const index = frames.length
    const file = join(framesDir, `frame-${String(index).padStart(5, '0')}.jpg`)
    writeFileSync(file, Buffer.from(params.data, 'base64'))
    frames.push({ file, at: Math.max(0, params.metadata.timestamp - startTime) })
    cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 80,
    maxWidth: VIEWPORT.width,
    maxHeight: VIEWPORT.height,
    everyNthFrame: 1,
  })
  return {
    async stop() {
      await cdp.send('Page.stopScreencast').catch(() => {})
      await sleep(250)
      await cdp.detach().catch(() => {})
      return frames
    },
  }
}

/** Assemble captured screencast frames into a constant-frame-rate video with system ffmpeg. */
function buildScreencastVideo(frames, workDir) {
  if (frames.length < 2) throw new Error(`screencast captured ${String(frames.length)} frame(s)`)
  const manifestPath = join(workDir, 'frames.ffconcat')
  const lines = ['ffconcat version 1.0']
  for (let index = 0; index < frames.length; index += 1) {
    const current = frames[index]
    const next = frames[index + 1]
    const delta = next === undefined ? 0.6 : next.at - current.at
    const duration = Math.max(0.04, Math.min(delta, 4))
    lines.push(`file '${current.file}'`, `duration ${duration.toFixed(3)}`)
  }
  const last = frames[frames.length - 1]
  lines.push(`file '${last.file}'`, `duration 0.4`)
  writeFileSync(manifestPath, `${lines.join('\n')}\n`)
  const videoPath = join(workDir, 'demo.mp4')
  const result = spawnSync('ffmpeg', [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', manifestPath,
    '-vf', `fps=10,scale=${String(VIEWPORT.width)}:${String(VIEWPORT.height)}:flags=lanczos`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    videoPath,
  ], { encoding: 'utf8', timeout: 180_000 })
  if (result.status !== 0) {
    throw new Error(`ffmpeg screencast assembly failed: ${redact(result.stderr || result.stdout)}`)
  }
  return videoPath
}
/** Encode the recorded video into a GIF and return its summary. */
function encodeGif(workDir) {
  const video = join(workDir, 'demo.mp4')
  const gif = join(workDir, 'm3a-demo.gif')
  const result = spawnSync(process.env.PYTHON ?? 'python3', [
    GIF_ENCODER,
    video,
    gif,
    '--speed', '1.5',
    '--final-hold', '2',
    '--fps', '10',
    '--max-width', '1200',
    '--colors', '128',
    '--max-bytes', String(5 * 1024 * 1024),
    '--force',
  ], { encoding: 'utf8', timeout: 180_000 })
  if (result.status !== 0) {
    throw new Error(`encode_gif failed (${String(result.status)}): ${redact(result.stderr || result.stdout)}`)
  }
  let summary = null
  try {
    summary = JSON.parse((result.stdout ?? '').trim())
  } catch (_error) {
    summary = { raw: redact(result.stdout) }
  }
  return { video, gif, summary }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const evidenceDir = options.evidence
  const workDir = options.work
  const screenshotsDir = join(evidenceDir, 'screenshots')
  const lines = []
  const checks = {}
  const record = {
    phase: 'M3a',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      root: options.root,
      dshBin: options.dsh,
      evidenceDir,
      workDir,
      viewport: VIEWPORT,
      browser: null,
      playwright: playwrightVersion(),
    },
    dumpConfig: {},
    seed: {},
    browser: { steps: [], consoleErrors: [], consoleWarnings: [], pageErrors: [] },
    savedDocument: null,
    answeredDecision: null,
    gif: null,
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
  let browser = null
  let context = null
  let page = null
  let failure = null
  let launchToken = null
  let screencast = null

  mkdirSync(evidenceDir, { recursive: true })
  mkdirSync(screenshotsDir, { recursive: true })
  mkdirSync(workDir, { recursive: true })

  try {
    if (!existsSync(options.dsh)) {
      throw new Error(`DSH CLI not found at ${options.dsh}; pass --dsh or set M2A_DSH_BIN`)
    }
    if (!existsSync(GIF_ENCODER)) {
      throw new Error(`GIF encoder not found at ${GIF_ENCODER}`)
    }
    const version = spawnSync(options.dsh, ['--version'], { encoding: 'utf8', timeout: 30_000 })
    record.environment.dshVersion = (version.stdout ?? '').trim()
    const playwright = loadPlaywright()
    out('# M3a isolated host browser verification')
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    const paths = assembleHost({ root: options.root, repo: REPO, profileName: PROFILE_NAME, withUiMatter: true })
    const env = isolatedEnv(paths)
    out(`profile: ${paths.profile}`)
    out('')

    // ── 1. profile composition ──────────────────────────────────────────────
    const dump = spawnSync(options.dsh, ['--profile', PROFILE_NAME, '--dump-config'], {
      env,
      cwd: paths.workspace,
      encoding: 'utf8',
      timeout: 60_000,
    })
    const dumpStdout = dump.stdout ?? ''
    const dumpStderr = dump.stderr ?? ''
    const controllerMounted = dumpStdout.includes("name: '@matter/item-controller/host'")
    const uiMatterMounted = dumpStdout.includes("name: '@matter/ui-matter'")
    record.dumpConfig = {
      status: dump.status,
      controllerMounted,
      uiMatterMounted,
      typertLoaderHasController: dumpStdout.includes("'@matter/item-controller'"),
      stderr: redact(dumpStderr),
    }
    check('dumpConfigExitZero', dump.status === 0, { status: dump.status })
    check('dumpConfigControllerAndClientMounted', controllerMounted && uiMatterMounted && record.dumpConfig.typertLoaderHasController)
    check('dumpConfigStderrClean', !/incompatib|rejected|skipped bundle|error:/i.test(dumpStderr), { stderr: redact(dumpStderr) })
    out('')

    // ── 2. boot isolated host ───────────────────────────────────────────────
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
        launchToken = match[2]
        launched = { port: Number(match[1]) }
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
    check('hostLogHasNoImportErrors', !/failed to import|did not activate/i.test(host.log), { log: redact(host.log).slice(-500) })

    const connect = await fetch(`${base}/connect?token=${encodeURIComponent(launchToken)}`, {
      redirect: 'manual',
      headers: { origin: base },
    })
    const setCookies = connect.headers.getSetCookie()
    const cookie = setCookies.map((value) => value.split(';')[0]).join('; ')
    record.environment.connectStatus = connect.status
    record.environment.setCookieCount = setCookies.length
    check('connectExchangesCookie', connect.status >= 300 && connect.status < 400 && cookie.length > 0, {
      status: connect.status,
      setCookieCount: setCookies.length,
    })
    out('')

    // ── 3. seed Items through the remote contract ───────────────────────────
    const { rpc } = createRpc(base, cookie)
    const capabilities = await rpc('capabilities', {})
    const capabilityIds = Array.isArray(capabilities) ? capabilities.map((entry) => entry.id) : []
    check('capabilitiesIncludeDocument', capabilityIds.includes('document') && capabilityIds.includes('decision'), { capabilityIds })

    const parent = await rpc('create', {
      request: {
        title: '开一家店',
        requestId: 'm3a-seed-parent',
        capabilities: ['children', 'progress', 'milestone'],
        fields: { milestone: { title: 'M3a', targetDate: '2027-01-15' } },
      },
    })
    const parentUpdated = await rpc('update', { id: parent.id, request: { status: 'in_progress', expectedRev: parent.rev } })
    const site = await rpc('create', { request: { title: '选址', parentId: parent.id, requestId: 'm3a-seed-site' } })
    const build = await rpc('create', { request: { title: '装修', parentId: parent.id, requestId: 'm3a-seed-build' } })
    const buildInProgress = await rpc('update', { id: build.id, request: { status: 'in_progress', expectedRev: build.rev } })
    const opening = await rpc('create', { request: { title: '试营业', parentId: parent.id, requestId: 'm3a-seed-opening' } })
    const openingInProgress = await rpc('update', { id: opening.id, request: { status: 'in_progress', expectedRev: opening.rev } })
    await rpc('update', { id: opening.id, request: { status: 'done', expectedRev: openingInProgress.rev } })

    const initialBlocks = JSON.stringify([
      { id: 'm3a-seed-block', type: 'paragraph', content: [{ type: 'text', text: '迁移步骤', styles: {} }] },
    ])
    const doc = await rpc('create', {
      request: {
        title: '远程契约迁移说明',
        requestId: 'm3a-seed-doc',
        capabilities: ['document', 'acceptance', 'children'],
        fields: {
          document: { blocks: initialBlocks },
          acceptance: { criteria: ['字段全部无必填', 'expectedRev 冲突拒绝'] },
        },
      },
    })
    const keepDto = await rpc('create', { request: { title: '保留 Wire DTO', parentId: doc.id, requestId: 'm3a-seed-dto' } })
    const actorAt = await rpc('create', { request: { title: '事件带 actor 与 at', parentId: doc.id, requestId: 'm3a-seed-actor' } })
    const actorInProgress = await rpc('update', { id: actorAt.id, request: { status: 'in_progress', expectedRev: actorAt.rev } })
    await rpc('update', { id: actorAt.id, request: { status: 'done', expectedRev: actorInProgress.rev } })
    const decision = await rpc('create', {
      request: {
        title: '是否采用方案 B？',
        parentId: doc.id,
        requestId: 'm3a-seed-decision',
        capabilities: ['decision'],
        fields: {
          decision: {
            kind: 'decision',
            state: 'open',
            prompt: '方案 B 以服务端为准',
            options: ['方案 A', '方案 B'],
            recommended: '方案 B',
          },
        },
      },
    })
    const seedIds = {
      parent: parent.id,
      site: site.id,
      build: buildInProgress.id,
      opening: opening.id,
      doc: doc.id,
      keepDto: keepDto.id,
      actorAt: actorAt.id,
      decision: decision.id,
    }
    const progress = await rpc('derive', { id: parent.id, capabilityId: 'progress' })
    record.seed = { ids: seedIds, parentStatus: parentUpdated.status, progress, itemCount: Object.keys(seedIds).length }
    check('seedCreated', Object.values(seedIds).every((id) => typeof id === 'string' && id.startsWith('ITM-')), seedIds)
    check('seedProgressDerived', progress?.done === 1 && progress?.total === 3 && progress?.ratio === 1 / 3, progress)
    out(`# seeded ${String(Object.keys(seedIds).length)} Items`)
    out('')

    // ── 4. browser verification + recording ────────────────────────────────
    const { chromium } = playwright
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    record.environment.browser = 'chrome (Playwright channel=chrome, headless)'
    context = await browser.newContext({ viewport: VIEWPORT })
    page = await context.newPage()
    const consoleErrors = []
    const consoleWarnings = []
    const pageErrors = []
    let listRequests = 0
    page.on('console', (message) => {
      const text = redact(message.text())
      if (message.type() === 'error') consoleErrors.push(text)
      else if (message.type() === 'warning') consoleWarnings.push(text)
    })
    page.on('pageerror', (error) => { pageErrors.push(redact(error.message)) })
    page.on('request', (request) => {
      if (request.url().includes('/api/matterItems/list')) listRequests += 1
    })
    const expectedIds = Object.values(seedIds).sort()
    const screenshot = async (name) => {
      await page.screenshot({ path: join(screenshotsDir, name) })
      record.browser.steps.push({ step: 'screenshot', name })
    }

    await page.goto(`${base}/?token=${encodeURIComponent(launchToken)}`, { waitUntil: 'load' })
    await page.waitForTimeout(1200)
    const cookies = await context.cookies()
    check('browserAuthenticated', cookies.some((entry) => entry.name.startsWith('dsh-auth-') && entry.value.length > 0), {
      cookieCount: cookies.length,
    })
    await dismissFirstRunDialogs(page)
    await page.getByText('Matter', { exact: true }).first().click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
    await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
    await page.getByText('无法创建默认工作区').first().waitFor({ state: 'hidden', timeout: 8_000 }).catch(() => {})
    screencast = await startScreencast(context, page, join(workDir, 'frames'))
    await page.waitForTimeout(400)

    // list view
    const listIds = await idsOf(page, '[data-matter-row]', 'data-matter-row')
    const listRequestsBeforeViews = listRequests
    check('listViewShowsSeededItems', JSON.stringify(listIds) === JSON.stringify(expectedIds), { listIds })
    check('listViewShowsTitles', await page.evaluate(() =>
      ['开一家店', '选址', '装修', '试营业', '远程契约迁移说明'].every((title) => document.body.innerText.includes(title))))
    await page.waitForTimeout(1300)
    await screenshot('01-list.png')

    // table view
    await page.getByRole('tab', { name: '表格' }).click()
    await page.waitForSelector('[data-matter-view="table"]', { timeout: 10_000 })
    await page.waitForTimeout(300)
    const tableIds = await idsOf(page, '[data-matter-view="table"] [data-matter-row]', 'data-matter-row')
    check('tableViewShowsSameItems', JSON.stringify(tableIds) === JSON.stringify(expectedIds), { tableIds })
    check('tableViewHasColumns', await page.locator('[data-matter-view="table"] th').count() >= 3)
    const tableText = await page.locator('[data-matter-view="table"] tbody').innerText()
    check('tableViewFormatsUpdatedAt', !/\b\d{13}\b/.test(tableText), { sample: tableText.slice(0, 200) })
    await page.waitForTimeout(1200)
    await screenshot('02-table.png')

    // board view
    await page.getByRole('tab', { name: '看板' }).click()
    await page.waitForSelector('[data-matter-view="board"]', { timeout: 10_000 })
    await page.waitForTimeout(300)
    const boardIds = await idsOf(page, '[data-matter-view="board"] [data-matter-card]', 'data-matter-card')
    const boardColumns = await idsOf(page, '[data-matter-column]', 'data-matter-column')
    check('boardViewShowsSameItems', JSON.stringify(boardIds) === JSON.stringify(expectedIds), { boardIds })
    check('boardViewHasFourStatusColumns', JSON.stringify(boardColumns) === JSON.stringify(['canceled', 'done', 'in_progress', 'open']), { boardColumns })
    await page.waitForTimeout(1200)
    await screenshot('03-board.png')

    // back to list; switching views must not refetch
    await page.getByRole('tab', { name: '列表' }).click()
    await page.waitForSelector('[data-matter-view="list"]', { timeout: 10_000 })
    check('viewSwitchDoesNotRefetch', listRequests === listRequestsBeforeViews, { before: listRequestsBeforeViews, after: listRequests })
    record.browser.steps.push({ step: 'views', listIds, tableIds, boardIds, listRequests })

    // document detail
    await page.click(`[data-matter-row="${doc.id}"]`)
    await page.waitForSelector('[data-matter-detail="document"]', { timeout: 20_000 })
    await page.waitForSelector('[data-matter-editor-slot] .bn-editor', { timeout: 20_000 })
    await page.waitForTimeout(800)
    check('detailOpenedInMainPanel', (await page.locator('[data-matter-main]').count()) === 0
      && (await page.locator(`[data-matter-item="${doc.id}"]`).count()) === 1)
    check('detailUrlSyncsItemQuery', page.url().includes(`item=${doc.id}`), { url: redact(page.url()) })
    const headerText = await page.locator('[data-matter-detail-header]').innerText()
    check('detailHeaderShowsTitleAndChips', headerText.includes('远程契约迁移说明')
      && headerText.includes('验收 0/2') && headerText.includes('决策 待回答 1'), { headerText })
    const asideTabs = await page.evaluate(() => Array.from(document.querySelectorAll('[data-matter-aside] [role="tab"]')).map((tab) => tab.textContent))
    check('detailAsideHasThreeTabs', JSON.stringify(asideTabs) === JSON.stringify(['验收', '证据', '决策']), { asideTabs })
    await page.waitForTimeout(1100)
    await screenshot('04-detail.png')

    // edit body and wait for autosave
    const editorTarget = page.locator('[data-matter-editor-slot] [contenteditable="true"], [data-matter-editor-slot] .bn-editor').first()
    await editorTarget.click()
    await page.keyboard.type(' 编辑正文')
    await waitForBodyState(page, 'saved')
    check('bodyEditAutosaved', (await page.locator('[data-matter-body-state="saved"]').count()) === 1
      && (await page.locator('[data-matter-body]').innerText()).includes('已保存'))
    await page.waitForTimeout(600)

    // insert embedded Item view block
    await page.getByRole('button', { name: '插入嵌入视图' }).click()
    await page.waitForSelector('[data-matter-embed]', { timeout: 10_000 })
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-embed-body] [data-matter-row]').length >= 2, null, { timeout: 10_000 })
    const embedText = await page.locator('[data-matter-embed]').innerText()
    check('embeddedViewProjectedChildren', embedText.includes('嵌入视图') && embedText.includes('只读')
      && embedText.includes('保留 Wire DTO') && embedText.includes('事件带 actor 与 at')
      && embedText.includes('是否采用方案 B？'), { embedText: embedText.slice(0, 400) })
    check('embeddedViewShowsReadOnlySource', embedText.includes(`list({ parentId: ${doc.id} })`))
    await waitForBodyState(page, 'saved')
    await page.waitForTimeout(1000)
    await screenshot('05-embedded.png')

    // verify persisted document blocks through RPC
    const docAfter = await rpc('get', { id: doc.id })
    const savedBlocksRaw = docAfter?.fields?.document?.blocks
    let savedBlocks = null
    try {
      savedBlocks = JSON.parse(String(savedBlocksRaw))
    } catch (_error) {
      savedBlocks = null
    }
    const hasEditedText = Array.isArray(savedBlocks) && savedBlocks.some((block) =>
      Array.isArray(block?.content) && block.content.some((item) => typeof item?.text === 'string' && item.text.includes('编辑正文')))
    const embeddedBlock = Array.isArray(savedBlocks)
      ? savedBlocks.find((block) => block?.type === 'matterItemView')
      : undefined
    record.savedDocument = {
      itemId: doc.id,
      rev: docAfter?.rev,
      blockCount: Array.isArray(savedBlocks) ? savedBlocks.length : null,
      blockTypes: Array.isArray(savedBlocks) ? savedBlocks.map((block) => block?.type) : null,
      embeddedProps: embeddedBlock?.props ?? null,
      hasEditedText,
    }
    check('documentBlocksPersistedViaRpc', hasEditedText && embeddedBlock !== undefined
      && embeddedBlock.props?.parentId === doc.id && docAfter?.rev >= 3, record.savedDocument)
    await page.waitForTimeout(900)

    // aside tabs: evidence then decision answer
    await page.locator('[data-matter-aside]').getByRole('tab', { name: '证据' }).click()
    await page.waitForSelector('[data-matter-tab="evidence"]', { timeout: 5_000 })
    check('evidenceTabRenders', (await page.locator('[data-matter-tab="evidence"]').count()) === 1)
    await page.locator('[data-matter-aside]').getByRole('tab', { name: '决策' }).click()
    await page.waitForSelector('[data-decision-card]', { timeout: 10_000 })
    const card = page.locator(`[data-decision-card="${decision.id}"]`)
    const cardText = await card.innerText()
    check('decisionCardRendered', cardText.includes('是否采用方案 B？') && cardText.includes('等待你的回答'), { cardText })
    check('decisionRecommendedPreselected', (await card.locator('[aria-pressed="true"]').innerText()).includes('方案 B'))
    await page.waitForTimeout(700)
    await card.getByRole('button', { name: /提交/ }).click()
    await page.waitForFunction((id) =>
      document.querySelector(`[data-decision-card="${id}"]`)?.getAttribute('data-decision-state') === 'answered',
    decision.id, { timeout: 10_000 })
    const answeredText = await card.innerText()
    const decisionAfter = await rpc('get', { id: decision.id })
    record.answeredDecision = {
      itemId: decision.id,
      rev: decisionAfter?.rev,
      decision: decisionAfter?.fields?.decision ?? null,
      cardText: answeredText.slice(0, 300),
    }
    check('decisionAnsweredInUiAndRpc', answeredText.includes('已回答') && answeredText.includes('回答：方案 B')
      && decisionAfter?.fields?.decision?.state === 'answered'
      && decisionAfter?.fields?.decision?.answer === '方案 B', record.answeredDecision)
    const updatedHeaderText = await page.locator('[data-matter-detail-header]').innerText()
    check('decisionChipUpdatesAfterAnswer', updatedHeaderText.includes('决策 待回答 0'), { header: updatedHeaderText })
    await page.waitForTimeout(1900)
    await screenshot('06-decision.png')

    // back to list
    await page.getByRole('button', { name: '返回列表' }).click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 10_000 })
    await page.waitForSelector('[data-matter-row]', { timeout: 10_000 })
    check('backReturnsToList', page.url().includes('item=') === false && (await page.locator('[data-matter-detail]').count()) === 0)
    await page.waitForTimeout(1300)

    record.browser.consoleErrors = consoleErrors
    record.browser.consoleWarnings = consoleWarnings
    record.browser.pageErrors = pageErrors
    check('browserHasNoPageErrors', pageErrors.length === 0, { pageErrors })
    check('browserHasNoConsoleErrors', consoleErrors.length === 0, { consoleErrors })
    const capturedFrames = screencast === null ? [] : await screencast.stop()
    screencast = null
    await context.close()
    context = null
    await browser.close()
    browser = null
    const videoPath = buildScreencastVideo(capturedFrames, workDir)
    record.browser.screencastFrames = capturedFrames.length

    // ── 5. encode GIF and record metadata ───────────────────────────────────
    const encoded = encodeGif(workDir)
    record.gif = {
      path: encoded.gif,
      videoPath: encoded.video,
      source: 'cdp-screencast',
      summary: encoded.summary,
      screenshots: ['01-list.png', '02-table.png', '03-board.png', '04-detail.png', '05-embedded.png', '06-decision.png'],
    }
    const gifSummary = encoded.summary ?? {}
    check('gifEncoded', typeof gifSummary.bytes === 'number' && gifSummary.bytes > 0
      && gifSummary.bytes <= 5 * 1024 * 1024, gifSummary)
    out(`# gif encoded: ${encoded.gif}`)
    out('')
  } catch (error) {
    failure = error
    record.fatal = redact(error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error))
    out(`FATAL ${redact(error instanceof Error ? error.message : String(error))}`)
  } finally {
    if (context !== null) await context.close().catch(() => {})
    if (browser !== null) await browser.close().catch(() => {})
    if (host !== null) {
      record.environment.hostAliveAtEnd = !host.exited
      record.environment.hostExitedEarly = host.exited && host.exit !== null
      try {
        host.child.kill('SIGTERM')
      } catch (_error) {
        // Process may already have exited.
      }
      for (let i = 0; i < 40 && !host.exited; i += 1) await sleep(50)
      if (!host.exited) {
        try { host.child.kill('SIGKILL') } catch (_error) {}
      }
      record.environment.hostStopped = host.exited
      record.environment.hostLog = redact(host.log)
      writeFileSync(join(evidenceDir, 'host-log.txt'), `${redact(host.log).trim()}\n`)
    }
    if (launchToken !== null) launchToken = null

    const failedChecks = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name)
    record.ok = failure === null && failedChecks.length === 0 && Object.keys(checks).length > 0
    record.finishedAt = new Date().toISOString()
    record.failedChecks = failedChecks
    record.output = lines
    writeFileSync(join(evidenceDir, 'record.json'), `${JSON.stringify(record, null, 2)}\n`)
    if (failure === null && options.keep === false) {
      rmSync(options.root, { recursive: true, force: true })
    }
    out('')
    out(`SUMMARY ${JSON.stringify({
      ok: record.ok,
      passed: Object.values(checks).filter(Boolean).length,
      failed: failedChecks,
      total: Object.keys(checks).length,
      fatal: record.fatal !== null,
    })}`)
  }
  if (!record.ok) process.exitCode = 1
}

await main()