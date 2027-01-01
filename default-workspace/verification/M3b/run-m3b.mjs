/**
 * M3b browser verification against an isolated DSH Web host.
 *
 * The runner assembles a disposable HOME / DSH_HOME / profile with both the
 * Item controller and the `@matter/ui-matter` browser plugin, boots the DSH Web
 * host, seeds Items with dependency / geo / schedule capabilities and child
 * Items through the real remote contract, then drives a headless Chrome page
 * over the real UI: all seven view tabs, the progress view (status bars, child
 * indentation, dependency edges, cycle / dangling / reversed-range warnings,
 * milestone, today line, zoom / fit / today, unscheduled rail), the calendar
 * view (Monday-first grid, today cell, chips, +N overflow popover, month
 * navigation, undated rail), the card view (grid, properties panel toggles,
 * schedule / blockedBy / milestone summaries), the map view (offline SVG
 * outline, points, cluster, unlocated rail, zoom / pan / wheel / fit, point
 * selection), and narrow 390px calendar / card / map layouts. It captures
 * screenshots, records video via CDP screencast, encodes the GIF with the
 * shared record-browser-gif encoder, and writes the evidence files even on
 * failure.
 *
 * Usage: node default-workspace/verification/M3b/run-m3b.mjs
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
const DEFAULT_EVIDENCE = join(REPO, 'default-workspace', 'verification', 'M3b')
const DEFAULT_WORK = join(REPO, '.playwright-mcp', 'm3b-wp4')
const GIF_ENCODER = join(REPO, '.agents', 'skills', 'record-browser-gif', 'scripts', 'encode_gif.py')
const PROFILE_NAME = 'm3b'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const STARTUP_TIMEOUT_MS = 90_000
const VIEWPORT = { width: 1440, height: 900 }
const NARROW_VIEWPORT = { width: 390, height: 844 }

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
    root: join(tmpdir(), 'm3b-host'),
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
    const rpcId = `m3b-${String(counter)}`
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

/** Read visible ids from a selector. */
async function idsOf(page, selector, attribute) {
  return page.evaluate(({ selector: query, attribute: attr }) =>
    Array.from(document.querySelectorAll(query))
      .map((element) => element.getAttribute(attr))
      .filter(Boolean)
      .sort(),
  { selector, attribute })
}

/** Read a numeric data attribute from the first matching element. */
async function numberAttr(page, selector, attribute) {
  const raw = await page.locator(selector).first().getAttribute(attribute)
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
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
  lines.push(`file '${last.file}'`, 'duration 0.4')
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
  const gif = join(workDir, 'm3b-demo.gif')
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

function pad2(value) {
  return String(value).padStart(2, '0')
}

function localDateParts() {
  const now = new Date()
  return {
    today: `${String(now.getFullYear())}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
    month: `${String(now.getFullYear())}-${pad2(now.getMonth() + 1)}`,
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const evidenceDir = options.evidence
  const workDir = options.work
  const screenshotsDir = join(evidenceDir, 'screenshots')
  const lines = []
  const checks = {}
  const record = {
    phase: 'M3b',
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
      narrowViewport: NARROW_VIEWPORT,
      browser: null,
      playwright: playwrightVersion(),
    },
    dumpConfig: {},
    seed: {},
    browser: { steps: [], consoleErrors: [], consoleWarnings: [], pageErrors: [], externalRequests: [] },
    views: {},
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
    out('# M3b isolated host browser verification')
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

    // ── 3. seed Items with dependency / geo / schedule through RPC ─────────
    const { rpc, calls: rpcCalls } = createRpc(base, cookie)
    const capabilities = await rpc('capabilities', {})
    const capabilityIds = Array.isArray(capabilities) ? capabilities.map((entry) => entry.id) : []
    check('capabilitiesIncludeNewThree', capabilityIds.includes('dependency') && capabilityIds.includes('geo') && capabilityIds.includes('schedule') && capabilityIds.length === 11, { capabilityIds })
    const geoDescriptor = Array.isArray(capabilities) ? capabilities.find((entry) => entry.id === 'geo') : undefined
    const geoBounds = {
      latMin: geoDescriptor?.fields?.lat?.min,
      latMax: geoDescriptor?.fields?.lat?.max,
      lngMin: geoDescriptor?.fields?.lng?.min,
      lngMax: geoDescriptor?.fields?.lng?.max,
    }
    record.seed.descriptorGeoBounds = geoBounds
    check('geoDescriptorTransportsBounds', geoBounds.latMin === -90 && geoBounds.latMax === 90 && geoBounds.lngMin === -180 && geoBounds.lngMax === 180, geoBounds)

    const ids = {}
    const createItem = async (key, title, optionsItem = {}) => {
      const request = {
        title,
        requestId: `m3b-seed-${key}`,
        ...(optionsItem.parentId === undefined ? {} : { parentId: optionsItem.parentId }),
        ...(optionsItem.capabilities === undefined ? {} : { capabilities: optionsItem.capabilities }),
        ...(optionsItem.fields === undefined ? {} : { fields: optionsItem.fields }),
      }
      let item = await rpc('create', { request })
      const target = optionsItem.status ?? 'open'
      if (target === 'in_progress') {
        item = await rpc('update', { id: item.id, request: { status: 'in_progress', expectedRev: item.rev } })
      } else if (target === 'canceled') {
        item = await rpc('update', { id: item.id, request: { status: 'canceled', expectedRev: item.rev } })
      } else if (target === 'done') {
        item = await rpc('update', { id: item.id, request: { status: 'in_progress', expectedRev: item.rev } })
        item = await rpc('update', { id: item.id, request: { status: 'done', expectedRev: item.rev } })
      }
      ids[key] = item.id
      return item
    }

    // Children tree with schedule.
    const parent = await createItem('parent', '开一家店', {
      capabilities: ['children', 'progress', 'schedule'],
      fields: { schedule: { start: '2026-12-28', end: '2027-01-20' } },
      status: 'in_progress',
    })
    await createItem('site', '选址', {
      parentId: parent.id,
      capabilities: ['schedule'],
      fields: { schedule: { start: '2026-12-28', end: '2027-01-03' } },
      status: 'done',
    })
    await createItem('build', '装修', {
      parentId: parent.id,
      capabilities: ['schedule'],
      fields: { schedule: { start: '2027-01-05', end: '2027-01-18' } },
      status: 'in_progress',
    })
    await createItem('opening', '试营业', {
      parentId: parent.id,
      capabilities: ['schedule'],
      fields: { schedule: { start: '2027-01-19', end: '2027-01-24' } },
      status: 'open',
    })

    // Dependency chain A <- B <- C.
    const depA = await createItem('depA', '远程契约迁移说明', {
      capabilities: ['schedule', 'dependency'],
      fields: { schedule: { start: '2026-12-29', end: '2027-01-06' } },
      status: 'done',
    })
    const depB = await createItem('depB', '接入远程契约 SSE', {
      capabilities: ['schedule', 'dependency'],
      fields: { schedule: { start: '2027-01-04', end: '2027-01-16' }, dependency: { blockedBy: [depA.id] } },
      status: 'in_progress',
    })
    await createItem('depC', '补齐决策队列回答规则', {
      capabilities: ['schedule', 'dependency'],
      fields: { schedule: { start: '2027-01-12', end: '2027-01-24' }, dependency: { blockedBy: [depB.id] } },
      status: 'open',
    })

    // Cycle pair (both directions set after creation), dangling ref, reversed range.
    const cycleA = await createItem('cycleA', '循环依赖甲', {
      capabilities: ['schedule', 'dependency'],
      fields: { schedule: { start: '2027-01-08', end: '2027-01-14' } },
      status: 'in_progress',
    })
    const cycleB = await createItem('cycleB', '循环依赖乙', {
      capabilities: ['schedule', 'dependency'],
      fields: { schedule: { start: '2027-01-10', end: '2027-01-16' } },
      status: 'open',
    })
    await rpc('setFields', { id: cycleA.id, capabilityId: 'dependency', request: { values: { blockedBy: [cycleB.id] } } })
    await rpc('setFields', { id: cycleB.id, capabilityId: 'dependency', request: { values: { blockedBy: [cycleA.id] } } })
    await createItem('dangling', '悬空依赖示例', {
      capabilities: ['schedule', 'dependency'],
      fields: { schedule: { start: '2027-01-03', end: '2027-01-09' }, dependency: { blockedBy: ['ITM-9999'] } },
      status: 'canceled',
    })
    await createItem('reversed', '日期倒置示例', {
      capabilities: ['schedule'],
      fields: { schedule: { start: '2027-01-20', end: '2027-01-10' } },
      status: 'open',
    })

    // Milestone-only item (date resolved from milestone.targetDate) and undated item.
    await createItem('milestone', 'M3 里程碑', {
      capabilities: ['milestone'],
      fields: { milestone: { title: 'M3 里程碑', targetDate: '2027-01-15' } },
      status: 'done',
    })
    await createItem('unscheduled', '未排期条目', {
      capabilities: ['acceptance'],
      fields: { acceptance: { criteria: ['补齐排期'] } },
      status: 'open',
    })

    // Geo batch: real coordinates, a close pair for clustering, and a missing-lng item.
    await createItem('geoBeijing', '北京站点', {
      capabilities: ['geo'],
      fields: { geo: { lat: 39.9042, lng: 116.4074, label: '北京' } },
      status: 'open',
    })
    await createItem('geoBeijing2', '北京二期站点', {
      capabilities: ['geo'],
      fields: { geo: { lat: 39.91, lng: 116.41, label: '北京二期' } },
      status: 'in_progress',
    })
    await createItem('geoShanghai', '上海站点', {
      capabilities: ['geo'],
      fields: { geo: { lat: 31.2304, lng: 121.4737, label: '上海' } },
      status: 'in_progress',
    })
    await createItem('geoTokyo', '东京站点', {
      capabilities: ['geo'],
      fields: { geo: { lat: 35.6762, lng: 139.6503, label: '东京' } },
      status: 'done',
    })
    await createItem('geoNewYork', '纽约站点', {
      capabilities: ['geo'],
      fields: { geo: { lat: 40.7128, lng: -74.006, label: '纽约' } },
      status: 'open',
    })
    await createItem('geoMissing', '缺经度示例', {
      capabilities: ['geo'],
      fields: { geo: { lat: 31.2, label: '只有纬度' } },
      status: 'open',
    })

    const expectedIds = Object.values(ids).sort()
    record.seed.ids = ids
    record.seed.itemCount = expectedIds.length
    record.seed.rpcCalls = rpcCalls.filter(call => call.ok).length
    check('seedCreatedAllItems', expectedIds.length === 19 && expectedIds.every((id) => typeof id === 'string' && id.startsWith('ITM-')), { ids, count: expectedIds.length })
    const seededList = await rpc('list', { query: { limit: 500 } })
    record.seed.listCount = seededList?.items?.length ?? null
    check('rpcListSeesAllSeededItems', seededList?.items?.length === expectedIds.length, { count: seededList?.items?.length })
    out(`# seeded ${String(expectedIds.length)} Items`)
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
    const externalRequests = []
    let listRequests = 0
    page.on('console', (message) => {
      const text = redact(message.text())
      if (message.type() === 'error') consoleErrors.push(text)
      else if (message.type() === 'warning') consoleWarnings.push(text)
    })
    page.on('pageerror', (error) => { pageErrors.push(redact(error.message)) })
    page.on('request', (request) => {
      const url = request.url()
      if (url.includes('/api/matterItems/list')) listRequests += 1
      if (!url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:')) externalRequests.push(redact(url))
    })
    const screenshot = async (name) => {
      await page.screenshot({ path: join(screenshotsDir, name) })
      record.browser.steps.push({ step: 'screenshot', name })
    }
    const expectedMonths = localDateParts()
    record.environment.todayLocal = expectedMonths.today
    record.environment.monthLocal = expectedMonths.month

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

    // list view + seven tabs
    const listIds = await idsOf(page, '[data-matter-row]', 'data-matter-row')
    const listRequestsBeforeViews = listRequests
    const tabLabels = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-view-tab]')).map((element) => (element.textContent ?? '').trim()))
    check('listViewShowsSeededItems', JSON.stringify(listIds) === JSON.stringify(expectedIds), { listIds })
    check('sevenViewTabsVisibleInOrder', JSON.stringify(tabLabels) === JSON.stringify(['列表', '表格', '看板', '进度', '日历', '卡片', '地图']), { tabLabels })
    await page.waitForTimeout(900)
    await screenshot('00-list.png')

    // preflight: table and board still render the same batch
    await page.locator('[data-view-tab="table"]').click()
    await page.waitForSelector('[data-matter-view="table"]', { timeout: 10_000 })
    await page.waitForTimeout(250)
    const tableIds = await idsOf(page, '[data-matter-view="table"] [data-matter-row]', 'data-matter-row')
    check('tableViewShowsSeededItems', JSON.stringify(tableIds) === JSON.stringify(expectedIds), { tableIds })
    await page.locator('[data-view-tab="board"]').click()
    await page.waitForSelector('[data-matter-view="board"]', { timeout: 10_000 })
    await page.waitForTimeout(250)
    const boardIds = await idsOf(page, '[data-matter-view="board"] [data-matter-card]', 'data-matter-card')
    check('boardViewShowsSeededItems', JSON.stringify(boardIds) === JSON.stringify(expectedIds), { boardIds })
    record.views.listIds = listIds
    record.views.tableIds = tableIds
    record.views.boardIds = boardIds

    // ── progress view ───────────────────────────────────────────────────────
    await page.locator('[data-view-tab="progress"]').click()
    await page.waitForSelector('[data-matter-view="progress"] [data-progress-canvas]', { timeout: 10_000 })
    await page.waitForTimeout(500)
    const progressRowIds = await idsOf(page, '[data-progress-row]', 'data-progress-row')
    const expectedDatedIds = [ids.parent, ids.site, ids.build, ids.opening, ids.depA, ids.depB, ids.depC, ids.cycleA, ids.cycleB, ids.dangling, ids.reversed, ids.milestone].sort()
    check('progressDatedRowsShown', JSON.stringify(progressRowIds) === JSON.stringify(expectedDatedIds), { progressRowIds })
    const depthInfo = await page.evaluate(() => {
      const depthOf = (id) => Number(document.querySelector(`[data-progress-row="${id}"]`)?.getAttribute('data-depth'))
      const paddingOf = (id) => {
        const head = document.querySelector(`[data-progress-row="${id}"] button`)
        return head instanceof HTMLElement ? getComputedStyle(head).paddingLeft : null
      }
      return {
        rootDepth: depthOf('ITM-1'),
        childDepth: depthOf('ITM-2'),
        rootPadding: paddingOf('ITM-1'),
        childPadding: paddingOf('ITM-2'),
      }
    })
    check('progressChildrenIndentedByParent', depthInfo.rootDepth === 0 && depthInfo.childDepth === 1
      && Number.parseFloat(depthInfo.childPadding ?? '0') > Number.parseFloat(depthInfo.rootPadding ?? '0'), depthInfo)
    const barInfo = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-progress-bar]')).map((element) => {
        const style = getComputedStyle(element)
        return {
          id: element.getAttribute('data-progress-bar'),
          status: element.getAttribute('data-status'),
          background: style.backgroundColor,
          opacity: style.opacity,
        }
      }))
    const barStatuses = [...new Set(barInfo.map(bar => bar.status))].sort()
    const barBackgrounds = [...new Set(barInfo.map(bar => bar.background))]
    check('progressBarsShowAllStatuses', barInfo.length === 12
      && JSON.stringify(barStatuses) === JSON.stringify(['canceled', 'done', 'in_progress', 'open']), { barStatuses })
    check('progressBarsColoredByStatus', barBackgrounds.length >= 3, { barBackgrounds })
    const edgeIds = await idsOf(page, '[data-dependency-edge]', 'data-dependency-edge')
    const expectedEdges = [`${ids.depA}->${ids.depB}`, `${ids.depB}->${ids.depC}`, `${ids.cycleA}->${ids.cycleB}`, `${ids.cycleB}->${ids.cycleA}`].sort()
    check('progressDependencyEdgesMatchBlockedBy', JSON.stringify(edgeIds) === JSON.stringify(expectedEdges), { edgeIds, expectedEdges })
    const edgeCycleFlags = await page.evaluate(({ cycleEdge, normalEdge }) => ({
      cycle: document.querySelector(`[data-dependency-edge="${cycleEdge}"]`)?.getAttribute('data-cycle'),
      normal: document.querySelector(`[data-dependency-edge="${normalEdge}"]`)?.getAttribute('data-cycle'),
      arrows: document.querySelectorAll('[data-dependency-arrow]').length,
    }), { cycleEdge: `${ids.cycleA}->${ids.cycleB}`, normalEdge: `${ids.depA}->${ids.depB}` })
    check('progressCyclesDashedAndArrowsPresent', edgeCycleFlags.cycle === 'true' && edgeCycleFlags.normal === 'false' && edgeCycleFlags.arrows === 4, edgeCycleFlags)
    const warnings = {
      cycle: (await page.locator('[data-progress-warning="cycle"]').innerText().catch(() => '')).trim(),
      missing: (await page.locator('[data-progress-warning="missing"]').innerText().catch(() => '')).trim(),
      invalidRange: (await page.locator('[data-progress-warning="invalid-range"]').innerText().catch(() => '')).trim(),
    }
    check('progressWarningsVisible', warnings.cycle.includes('1 处依赖成环') && warnings.missing.includes('1 处依赖引用缺失') && warnings.invalidRange.includes('1 处日期区间倒置'), warnings)
    const badgeCounts = await page.evaluate(({ cycleAId, cycleBId, reversedId }) => ({
      cycleA: document.querySelectorAll(`[data-progress-cycle-badge="${cycleAId}"]`).length,
      cycleB: document.querySelectorAll(`[data-progress-cycle-badge="${cycleBId}"]`).length,
      reversed: document.querySelectorAll(`[data-progress-invalid-badge="${reversedId}"]`).length,
    }), { cycleAId: ids.cycleA, cycleBId: ids.cycleB, reversedId: ids.reversed })
    check('progressRowBadgesVisible', badgeCounts.cycleA === 1 && badgeCounts.cycleB === 1 && badgeCounts.reversed === 1, badgeCounts)
    const milestoneInfo = await page.evaluate(({ milestoneId }) => {
      const marker = document.querySelector(`[data-milestone="${milestoneId}"]`)
      return {
        count: document.querySelectorAll(`[data-milestone="${milestoneId}"]`).length,
        state: marker?.getAttribute('data-milestone-state'),
        label: marker?.getAttribute('aria-label'),
      }
    }, { milestoneId: ids.milestone })
    check('progressMilestoneMarkerRendered', milestoneInfo.count === 1 && milestoneInfo.state === 'done', milestoneInfo)
    const unscheduledIds = await idsOf(page, '[data-progress-unscheduled]', 'data-progress-unscheduled')
    const expectedUnscheduled = [ids.unscheduled, ids.geoBeijing, ids.geoBeijing2, ids.geoShanghai, ids.geoTokyo, ids.geoNewYork, ids.geoMissing].sort()
    const unscheduledText = await page.locator('[data-progress-unscheduled-rail]').innerText().catch(() => '')
    check('progressUnscheduledRailShowsUndated', JSON.stringify(unscheduledIds) === JSON.stringify(expectedUnscheduled)
      && unscheduledText.includes('未排期 (7)'), { unscheduledIds, expectedUnscheduled })
    const todayX = await page.evaluate(() => {
      const line = document.querySelector('[data-progress-today]')
      const frame = document.querySelector('[data-progress-canvas]')
      if (!(line instanceof HTMLElement) || !(frame instanceof HTMLElement)) return null
      return { left: Number.parseFloat(line.style.left), frameWidth: frame.getBoundingClientRect().width }
    })
    check('progressTodayLineVisible', todayX !== null && Number.isFinite(todayX.left) && todayX.left >= 0 && todayX.left <= todayX.frameWidth, todayX)
    const canvasInitial = {
      dayWidth: await numberAttr(page, '[data-progress-canvas]', 'data-day-width'),
      startDay: await numberAttr(page, '[data-progress-canvas]', 'data-start-day'),
    }
    await page.locator('[data-progress-control="zoom-out"]').click()
    await page.waitForTimeout(200)
    const canvasZoomedOut = {
      dayWidth: await numberAttr(page, '[data-progress-canvas]', 'data-day-width'),
      startDay: await numberAttr(page, '[data-progress-canvas]', 'data-start-day'),
    }
    await page.locator('[data-progress-control="zoom-in"]').click()
    await page.waitForTimeout(200)
    const canvasZoomedBack = {
      dayWidth: await numberAttr(page, '[data-progress-canvas]', 'data-day-width'),
      startDay: await numberAttr(page, '[data-progress-canvas]', 'data-start-day'),
    }
    await page.locator('[data-progress-control="fit"]').click()
    await page.waitForTimeout(200)
    const canvasFitted = {
      dayWidth: await numberAttr(page, '[data-progress-canvas]', 'data-day-width'),
      startDay: await numberAttr(page, '[data-progress-canvas]', 'data-start-day'),
    }
    await page.locator('[data-progress-control="today"]').click()
    await page.waitForTimeout(200)
    const canvasToday = {
      dayWidth: await numberAttr(page, '[data-progress-canvas]', 'data-day-width'),
      startDay: await numberAttr(page, '[data-progress-canvas]', 'data-start-day'),
    }
    await page.locator('[data-progress-control="fit"]').click()
    await page.waitForTimeout(300)
    check('progressZoomFitTodayControls', canvasInitial.dayWidth !== null && canvasZoomedOut.dayWidth < canvasInitial.dayWidth
      && canvasZoomedBack.dayWidth > canvasZoomedOut.dayWidth
      && Math.abs(canvasFitted.dayWidth - canvasInitial.dayWidth) < 0.01
      && Math.abs(canvasFitted.startDay - canvasInitial.startDay) < 0.05
      && canvasToday.startDay !== canvasInitial.startDay
      && canvasToday.dayWidth === canvasInitial.dayWidth,
    { canvasInitial, canvasZoomedOut, canvasZoomedBack, canvasFitted, canvasToday })
    record.views.progress = {
      rows: progressRowIds, depths: depthInfo, bars: barInfo, barStatuses, barBackgrounds, edges: edgeIds,
      edgeCycleFlags, warnings, badgeCounts, milestoneInfo, unscheduledIds, todayX,
      canvas: { initial: canvasInitial, zoomedOut: canvasZoomedOut, zoomedBack: canvasZoomedBack, fitted: canvasFitted, today: canvasToday },
    }
    await page.waitForTimeout(900)
    await screenshot('01-progress.png')

    // ── calendar view ───────────────────────────────────────────────────────
    await page.locator('[data-view-tab="calendar"]').click()
    await page.waitForSelector('[data-matter-view="calendar"] [data-calendar-toolbar]', { timeout: 10_000 })
    await page.waitForTimeout(400)
    const calendarMonth = await page.locator('[data-calendar-month]').getAttribute('data-calendar-month')
    check('calendarDefaultsToCurrentMonth', calendarMonth === expectedMonths.month, { calendarMonth, expectedMonth: expectedMonths.month })
    const weekdayHeaders = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-matter-view="calendar"] [role="columnheader"]')).map((el) => (el.textContent ?? '').trim()))
    check('calendarWeekdayHeaderMondayFirst', JSON.stringify(weekdayHeaders) === JSON.stringify(['周一', '周二', '周三', '周四', '周五', '周六', '周日']), { weekdayHeaders })
    const dayCellCount = await page.locator('[data-matter-view="calendar"] [data-calendar-day]').count()
    check('calendarRendersSixWeekGrid', dayCellCount === 42, { dayCellCount })
    const todayCell = await page.evaluate(({ today }) => {
      const cell = document.querySelector(`[data-calendar-day="${today}"]`)
      return {
        dataToday: cell?.getAttribute('data-today'),
        ariaCurrent: cell?.getAttribute('aria-current'),
      }
    }, { today: expectedMonths.today })
    check('calendarTodayCellMarked', todayCell.dataToday === 'true' && todayCell.ariaCurrent === 'date', todayCell)
    const overflowCell = await page.evaluate(() => {
      const cell = document.querySelector('[data-calendar-day="2027-01-15"]')
      const entries = cell?.querySelectorAll('[data-calendar-entry]') ?? []
      const overflow = cell?.querySelector('[data-calendar-overflow]')
      return {
        entries: entries.length,
        overflowText: overflow?.textContent?.trim() ?? '',
        ariaLabel: overflow?.getAttribute('aria-label') ?? '',
      }
    })
    check('calendarCapsThreeChipsWithOverflow', overflowCell.entries === 3 && overflowCell.overflowText === '+3', overflowCell)
    const undatedIds = await idsOf(page, '[data-calendar-undated-entry]', 'data-calendar-undated-entry')
    const undatedText = await page.locator('[data-calendar-undated]').innerText().catch(() => '')
    check('calendarUndatedRailShowsUndatedItems', JSON.stringify(undatedIds) === JSON.stringify(expectedUnscheduled)
      && undatedText.includes('未排期 (7)'), { undatedIds })
    await page.waitForTimeout(800)
    await screenshot('02-calendar.png')

    // overflow popover + Escape focus return
    const overflowTrigger = page.locator('[data-calendar-overflow="2027-01-15"]')
    await overflowTrigger.click()
    const dayDialog = page.getByRole('dialog', { name: '2027-01-15 的条目' })
    await dayDialog.waitFor({ state: 'visible', timeout: 5_000 })
    const popoverEntries = await dayDialog.locator('[data-calendar-entry]').count()
    const popoverMilestone = await dayDialog.locator(`[data-calendar-entry="${ids.milestone}"][data-milestone="true"]`).count()
    const overflowExpanded = await overflowTrigger.getAttribute('aria-expanded')
    await page.waitForTimeout(500)
    await screenshot('03-calendar-overflow.png')
    check('calendarOverflowPopoverShowsAllEntries', popoverEntries === 6 && popoverMilestone === 1 && overflowExpanded === 'true', { popoverEntries, popoverMilestone, overflowExpanded })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const escapeState = await page.evaluate(() => ({
      dialogGone: document.querySelector('[role="dialog"]') === null,
      focusTag: document.activeElement?.getAttribute('data-calendar-overflow') ?? null,
    }))
    // The first [role=dialog] may belong to the host sidebar; check the day popover specifically.
    const dayDialogGone = (await dayDialog.count()) === 0
    check('calendarOverflowEscapeClosesAndRestoresFocus', dayDialogGone && escapeState.focusTag === '2027-01-15', escapeState)
    // month navigation
    const monthSeq = []
    await page.locator('[data-calendar-control="next"]').click()
    await page.waitForTimeout(180)
    monthSeq.push(await page.locator('[data-calendar-month]').getAttribute('data-calendar-month'))
    await page.locator('[data-calendar-control="prev"]').click()
    await page.waitForTimeout(180)
    monthSeq.push(await page.locator('[data-calendar-month]').getAttribute('data-calendar-month'))
    await page.locator('[data-calendar-control="prev"]').click()
    await page.waitForTimeout(180)
    monthSeq.push(await page.locator('[data-calendar-month]').getAttribute('data-calendar-month'))
    await page.locator('[data-calendar-control="today"]').click()
    await page.waitForTimeout(180)
    monthSeq.push(await page.locator('[data-calendar-month]').getAttribute('data-calendar-month'))
    const [y, m] = expectedMonths.month.split('-').map(Number)
    const prevMonth = `${String(m === 1 ? y - 1 : y)}-${pad2(m === 1 ? 12 : m - 1)}`
    const nextMonth = `${String(m === 12 ? y + 1 : y)}-${pad2(m === 12 ? 1 : m + 1)}`
    check('calendarMonthNavigationWorks', JSON.stringify(monthSeq) === JSON.stringify([nextMonth, expectedMonths.month, prevMonth, expectedMonths.month]), { monthSeq, nextMonth, prevMonth })
    record.views.calendar = {
      month: calendarMonth, weekdayHeaders, dayCellCount, todayCell, overflowCell, undatedIds, popoverEntries,
      popoverMilestone, monthSeq, escapeState,
    }

    // ── card view ───────────────────────────────────────────────────────────
    await page.locator('[data-view-tab="card"]').click()
    await page.waitForSelector('[data-matter-view="card"] [data-matter-card]', { timeout: 10_000 })
    await page.waitForTimeout(350)
    const cardIds = await idsOf(page, '[data-matter-card]', 'data-matter-card')
    check('cardViewShowsSameItems', JSON.stringify(cardIds) === JSON.stringify(expectedIds), { cardIds })
    await page.locator('[data-matter-toolbar] button[aria-label="显示"]').click()
    await page.waitForSelector('[data-matter-panel="display"]', { timeout: 5_000 })
    const displayPanel = page.locator('[data-matter-panel="display"]')
    const addedProperties = ['排期开始', '被阻塞', '里程碑日期']
    for (const label of addedProperties) {
      await displayPanel.getByText(label, { exact: true }).first().click()
      await page.waitForTimeout(120)
    }
    const pressedProps = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-matter-panel="display"] [aria-pressed="true"]')).map((el) => (el.textContent ?? '').trim()))
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const cardSummary = await page.evaluate(({ parentId, depAId, depBId, milestoneId }) => {
      const read = (id, field) => document.querySelector(`[data-matter-card="${id}"] [data-card-field="${field}"]`)?.textContent?.trim() ?? null
      const fieldsOf = (id) => Array.from(document.querySelectorAll(`[data-matter-card="${id}"] [data-card-field]`)).map((el) => el.getAttribute('data-card-field'))
      return {
        parentStart: read(parentId, 'schedule.start'),
        parentUpdated: read(parentId, 'updatedAt'),
        depABlockedBy: read(depAId, 'dependency.blockedBy'),
        depBBlockedBy: read(depBId, 'dependency.blockedBy'),
        milestoneDate: read(milestoneId, 'milestone.targetDate'),
        depAFields: fieldsOf(depAId),
        depBFields: fieldsOf(depBId),
      }
    }, { parentId: ids.parent, depAId: ids.depA, depBId: ids.depB, milestoneId: ids.milestone })
    check('cardPropertiesPanelTogglesFields', addedProperties.every(label => pressedProps.includes(label)), { pressedProps })
    check('cardShowsScheduleDependencyMilestoneSummaries',
      (cardSummary.parentStart ?? '').includes('排期开始 · 2026-12-28 → 2027-01-20')
      && (cardSummary.parentUpdated ?? '').includes('更新时间 · 01-01')
      && !/\b\d{13}\b/.test(cardSummary.parentUpdated ?? '')
      && cardSummary.depBFields.includes('dependency.blockedBy')
      && cardSummary.depAFields.includes('dependency.blockedBy')
      && (cardSummary.depABlockedBy ?? '').includes('被 0 项 · 阻塞 1 项')
      && (cardSummary.depBBlockedBy ?? '').includes('被 1 项 · 阻塞 1 项')
      && !(cardSummary.depABlockedBy ?? '').includes('blocked by')
      && (cardSummary.milestoneDate ?? '').includes('M3 里程碑 · 2027-01-15'),
    cardSummary)
    record.views.card = { cardIds, pressedProps, cardSummary }
    await page.waitForTimeout(800)
    await screenshot('04-card.png')

    // ── map view ────────────────────────────────────────────────────────────
    await page.locator('[data-view-tab="map"]').click()
    await page.waitForSelector('[data-matter-view="map"] [data-map-svg]', { timeout: 10_000 })
    await page.waitForTimeout(700)
    const outlineCount = await page.locator('[data-map-outline]').count()
    const mapCanvasSize = await page.locator('[data-map-canvas]').boundingBox()
    check('mapRendersOfflineOutlineAndSvg', outlineCount > 0 && mapCanvasSize !== null && mapCanvasSize.width > 200 && mapCanvasSize.height >= 320, { outlineCount, mapCanvasSize })
    const mapPointIds = await idsOf(page, '[data-map-point]', 'data-map-point')
    const clusterInfo = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-map-cluster]')).map((el) => ({
        id: el.getAttribute('data-map-cluster'),
        count: el.getAttribute('data-cluster-count'),
        label: el.getAttribute('aria-label'),
      })))
    const pointStatuses = await page.evaluate(() =>
      Object.fromEntries(Array.from(document.querySelectorAll('[data-map-point]')).map((el) => [
        el.getAttribute('data-map-point'), el.getAttribute('data-status'),
      ])))
    check('mapShowsLocatedPointsAndCluster', clusterInfo.length === 1 && clusterInfo[0].count === '2'
      && JSON.stringify(mapPointIds) === JSON.stringify([ids.geoShanghai, ids.geoTokyo, ids.geoNewYork].sort()), { mapPointIds, clusterInfo })
    check('mapPointColorsCarryStatus', pointStatuses[ids.geoShanghai] === 'in_progress'
      && pointStatuses[ids.geoTokyo] === 'done' && pointStatuses[ids.geoNewYork] === 'open', { pointStatuses })
    const unlocatedIds = await idsOf(page, '[data-map-unlocated]', 'data-map-unlocated')
    const expectedUnlocated = expectedIds.filter(id => ![
      ids.geoBeijing, ids.geoBeijing2, ids.geoShanghai, ids.geoTokyo, ids.geoNewYork,
    ].includes(id)).sort()
    const unlocatedWarning = (await page.locator('[data-map-warning="missing-fields"]').innerText().catch(() => '')).trim()
    const missingTag = await page.locator(`[data-map-unlocated="${ids.geoMissing}"]`).innerText().catch(() => '')
    check('mapUnlocatedRailAndMissingFieldWarning', JSON.stringify(unlocatedIds) === JSON.stringify(expectedUnlocated)
      && unlocatedWarning.includes('1 个条目只有单个坐标分量')
      && missingTag.includes('缺经度'), { unlocatedCount: unlocatedIds.length, unlocatedWarning, missingTag: missingTag.slice(0, 120) })
    const mapInitial = {
      zoom: await numberAttr(page, '[data-map-canvas]', 'data-map-zoom'),
      center: await page.locator('[data-map-canvas]').getAttribute('data-map-center'),
    }
    await page.locator('[data-map-control="zoom-in"]').click()
    await page.waitForTimeout(200)
    const mapZoomedIn = {
      zoom: await numberAttr(page, '[data-map-canvas]', 'data-map-zoom'),
      center: await page.locator('[data-map-canvas]').getAttribute('data-map-center'),
    }
    await page.locator('[data-map-control="zoom-out"]').click()
    await page.waitForTimeout(200)
    const mapZoomedOut = await numberAttr(page, '[data-map-canvas]', 'data-map-zoom')
    await page.locator('[data-map-control="fit"]').click()
    await page.waitForTimeout(200)
    const mapFitted = await numberAttr(page, '[data-map-canvas]', 'data-map-zoom')
    check('mapZoomControlsAndFit', mapInitial.zoom !== null && mapZoomedIn.zoom !== null
      && mapZoomedIn.zoom > mapInitial.zoom
      && mapZoomedOut !== null && Math.abs(mapZoomedOut - mapInitial.zoom) < 0.05
      && mapFitted !== null && Math.abs(mapFitted - mapInitial.zoom) < 0.05,
    { mapInitial, mapZoomedIn, mapZoomedOut, mapFitted })
    // drag pan
    if (mapCanvasSize !== null) {
      const cx = mapCanvasSize.x + mapCanvasSize.width / 2
      const cy = mapCanvasSize.y + mapCanvasSize.height / 2
      await page.mouse.move(cx, cy)
      await page.mouse.down()
      await page.mouse.move(cx + 90, cy + 45, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(200)
    }
    const mapAfterPan = {
      zoom: await numberAttr(page, '[data-map-canvas]', 'data-map-zoom'),
      center: await page.locator('[data-map-canvas]').getAttribute('data-map-center'),
    }
    check('mapDragPansViewportCenter', mapInitial.center !== null
      && mapAfterPan.center !== mapInitial.center
      && mapAfterPan.zoom !== null && mapInitial.zoom !== null
      && Math.abs(mapAfterPan.zoom - mapInitial.zoom) < 0.05, { before: mapInitial.center, after: mapAfterPan.center })
    await page.locator('[data-map-control="fit"]').click()
    await page.waitForTimeout(250)
    // wheel zoom
    const wheelBefore = await numberAttr(page, '[data-map-canvas]', 'data-map-zoom')
    if (mapCanvasSize !== null) {
      const cx = mapCanvasSize.x + mapCanvasSize.width / 2
      const cy = mapCanvasSize.y + mapCanvasSize.height / 2
      await page.mouse.move(cx, cy)
      await page.mouse.wheel(0, -300)
      await page.waitForTimeout(250)
    }
    const wheelAfter = await numberAttr(page, '[data-map-canvas]', 'data-map-zoom')
    check('mapWheelZoomsViewport', wheelBefore !== null && wheelAfter !== null && wheelAfter > wheelBefore, { wheelBefore, wheelAfter })
    await page.locator('[data-map-control="fit"]').click()
    await page.waitForTimeout(250)
    // cluster zoom
    const clusterBefore = {
      zoom: await numberAttr(page, '[data-map-canvas]', 'data-map-zoom'),
      center: await page.locator('[data-map-canvas]').getAttribute('data-map-center'),
    }
    await page.locator('[data-map-cluster]').first().click()
    await page.waitForTimeout(250)
    const clusterAfter = {
      zoom: await numberAttr(page, '[data-map-canvas]', 'data-map-zoom'),
      center: await page.locator('[data-map-canvas]').getAttribute('data-map-center'),
    }
    check('mapClusterClickZoomsTowardCluster', clusterBefore.zoom !== null && clusterAfter.zoom !== null
      && clusterAfter.zoom > clusterBefore.zoom && clusterBefore.center !== clusterAfter.center, { clusterBefore, clusterAfter })
    await page.locator('[data-map-control="fit"]').click()
    await page.waitForTimeout(400)
    await screenshot('05-map.png')
    record.views.map = {
      outlineCount, mapCanvasSize, mapPointIds, clusterInfo, pointStatuses, unlocatedIds: unlocatedIds.length,
      unlocatedWarning, missingTag: missingTag.slice(0, 120),
      zoom: { initial: mapInitial, zoomedIn: mapZoomedIn, zoomedOut: mapZoomedOut, fitted: mapFitted },
      pan: mapAfterPan, wheel: { before: wheelBefore, after: wheelAfter },
      cluster: { before: clusterBefore, after: clusterAfter },
    }
    // point click opens detail and back restores map with selection
    const listRequestsAfterViewInteractions = listRequests
    await page.locator(`[data-map-point="${ids.geoShanghai}"]`).click()
    await page.waitForSelector(`[data-matter-detail="document"][data-matter-item="${ids.geoShanghai}"]`, { timeout: 10_000 })
    const listRequestsOnDetail = listRequests
    const detailHeader = await page.locator('[data-matter-detail-header]').innerText()
    check('mapPointClickOpensDetail', detailHeader.includes('上海站点') && detailHeader.includes(ids.geoShanghai), { header: detailHeader.slice(0, 160) })
    await page.getByRole('button', { name: '返回列表' }).click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 10_000 })
    await page.waitForSelector('[data-matter-view="map"] [data-map-point]', { timeout: 10_000 })
    await page.waitForTimeout(300)
    const selectedAfterBack = await page.evaluate(({ id }) => {
      const point = document.querySelector(`[data-map-point="${id}"]`)
      return { selected: point?.getAttribute('data-selected'), pressed: point?.getAttribute('aria-pressed') }
    }, { id: ids.geoShanghai })
    check('mapBackRestoresViewWithSelectedPoint', selectedAfterBack.selected === 'true' && selectedAfterBack.pressed === 'true', selectedAfterBack)
    record.views.map.selection = selectedAfterBack

    // ── narrow container checks ─────────────────────────────────────────────
    await page.setViewportSize(NARROW_VIEWPORT)
    await page.waitForTimeout(350)
    await page.locator('[data-view-tab="calendar"]').click()
    await page.waitForSelector('[data-matter-view="calendar"]', { timeout: 10_000 })
    await page.waitForTimeout(450)
    const narrowCalendar = await page.evaluate(() => ({
      agenda: document.querySelector('[data-calendar-agenda]') !== null,
      grid: document.querySelector('[data-matter-view="calendar"] [role="grid"]') !== null,
      agendaDays: document.querySelectorAll('[data-calendar-agenda-day]').length,
    }))
    check('narrowCalendarSwitchesToDayAgenda', narrowCalendar.agenda && !narrowCalendar.grid && narrowCalendar.agendaDays > 0, narrowCalendar)
    await page.waitForTimeout(500)
    await screenshot('06-calendar-narrow.png')

    await page.locator('[data-view-tab="card"]').click()
    await page.waitForSelector('[data-matter-view="card"] [data-matter-card]', { timeout: 10_000 })
    await page.waitForTimeout(350)
    const narrowCards = await page.evaluate(({ firstId, secondId }) => {
      const first = document.querySelector(`[data-matter-card="${firstId}"]`)?.getBoundingClientRect()
      const second = document.querySelector(`[data-matter-card="${secondId}"]`)?.getBoundingClientRect()
      return { first: first ? { x: first.x, width: first.width } : null, second: second ? { x: second.x, width: second.width } : null }
    }, { firstId: ids.opening, secondId: ids.depC })
    check('narrowCardGridSingleColumn', narrowCards.first !== null && narrowCards.second !== null
      && Math.abs(narrowCards.first.x - narrowCards.second.x) < 2 && narrowCards.first.width <= 390, narrowCards)
    await page.waitForTimeout(400)
    await screenshot('07-card-narrow.png')

    await page.locator('[data-view-tab="map"]').click()
    await page.waitForSelector('[data-matter-view="map"] [data-map-svg]', { timeout: 10_000 })
    await page.waitForTimeout(500)
    const narrowMap = await page.locator('[data-map-canvas]').boundingBox()
    check('narrowMapCanvasFixedHeight', narrowMap !== null && narrowMap.height >= 300 && narrowMap.height <= 340, { narrowMap })
    await page.waitForTimeout(400)
    await screenshot('08-map-narrow.png')
    record.views.narrow = { calendar: narrowCalendar, cards: narrowCards, map: narrowMap }

    await page.setViewportSize(VIEWPORT)
    await page.waitForTimeout(350)

    record.browser.consoleErrors = consoleErrors
    record.browser.consoleWarnings = consoleWarnings
    record.browser.pageErrors = pageErrors
    record.browser.externalRequests = externalRequests
    check('viewSwitchAndInteractionsDoNotRefetch', listRequestsAfterViewInteractions === listRequestsBeforeViews
      && listRequestsOnDetail === listRequestsBeforeViews + 1
      && listRequests === listRequestsOnDetail,
    { beforeViews: listRequestsBeforeViews, afterViewInteractions: listRequestsAfterViewInteractions, onDetailDecisionQueue: listRequestsOnDetail, final: listRequests })
    check('noExternalNetworkRequests', externalRequests.length === 0, { externalRequests })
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
      screenshots: [
        '00-list.png', '01-progress.png', '02-calendar.png', '03-calendar-overflow.png',
        '04-card.png', '05-map.png', '06-calendar-narrow.png', '07-card-narrow.png', '08-map-narrow.png',
      ],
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
