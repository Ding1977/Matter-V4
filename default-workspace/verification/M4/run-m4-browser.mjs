/**
 * M4 WP4 browser verification against an isolated DSH Web host.
 *
 * Assembles a disposable HOME / DSH_HOME / profile mounting
 * `@matter/item-controller/host`, `@matter/bot-controller/host`, the
 * verification-only `matter-scripted` LLM adapter, and `@matter/ui-matter`.
 * Seeds two Bots and three Items through the real remotes, then drives a
 * headless Chrome page over the real UI: the Bots panel (list, selection,
 * recent Runs, status dots, count, refresh, 390px stacking), the Item detail
 * activity tab (assignee picker popover, dispatch, 1s polling to terminal,
 * merged Item/Run timeline with bot actor tags, collapsible evidence), a retry
 * run ([m4:fail-once]), an escalation run ([m4:fail-always]) whose decision
 * card is answered, and light/dark palette contrast checks. It captures
 * screenshots, records video via CDP screencast, encodes the GIF with the
 * shared record-browser-gif encoder, and writes the evidence files even on
 * failure.
 *
 * Usage: node default-workspace/verification/M4/run-m4-browser.mjs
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
const DEFAULT_EVIDENCE = join(REPO, 'default-workspace', 'verification', 'M4')
const DEFAULT_WORK = join(REPO, '.playwright-mcp', 'm4-wp4')
const GIF_ENCODER = join(REPO, '.agents', 'skills', 'record-browser-gif', 'scripts', 'encode_gif.py')
const PROFILE_NAME = 'm4-ui'
const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/
const STARTUP_TIMEOUT_MS = 90_000
const RUN_TIMEOUT_MS = 30_000
const VIEWPORT = { width: 1440, height: 900 }
const NARROW_VIEWPORT = { width: 390, height: 844 }
const SCRIPTED_PROVIDER = 'matter-scripted'
const SCRIPTED_MODEL = 'scripted'

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

/** Resolve with a timeout so a stalled CDP or browser close cannot hang evidence writes. */
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout: ${label}`)), ms)),
  ])
}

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
    root: join(tmpdir(), 'm4-browser-host'),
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

/** RPC helper for a DSH Web host; args is keyed by remote parameter name. */
function createRpc(base, cookie) {
  let counter = 0
  const calls = []
  const call = async (namespace, method, args = {}) => {
    counter += 1
    const rpcId = `m4ui-${String(counter)}`
    const response = await fetch(`${base}/api/${namespace}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: base },
      body: JSON.stringify({ type: 'client-request', rpcId, method: `${namespace}/${method}`, payload: { args } }),
    })
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch (_error) {
      json = { parseError: text }
    }
    const result = json?.result ?? null
    calls.push({ namespace, method, ok: result?.ok === true, ...(result?.ok === true ? {} : { error: result?.error ?? json }) })
    return result ?? { ok: false, error: { code: 'client/invalid-response', message: 'response has no result' } }
  }
  const valueOf = (result, label) => {
    if (result?.ok !== true) throw new Error(`RPC ${label} failed: ${JSON.stringify(result?.error ?? result)}`)
    return result.value
  }
  return { call, valueOf, calls }
}

/** Wait for a Run to reach a terminal status via RPC. */
async function waitRun(rpc, runId, timeoutMs = RUN_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const run = rpc.valueOf(await rpc.call('matterBots', 'getRun', { runId }), `getRun(${runId})`)
    last = run
    if (run !== null && ['succeeded', 'failed', 'escalated'].includes(run.status)) return run
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${runId}: ${JSON.stringify(last)}`)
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
      await withTimeout(cdp.send('Page.stopScreencast'), 5000, 'stopScreencast').catch(() => {})
      await sleep(250)
      await withTimeout(cdp.detach(), 5000, 'detachCdp').catch(() => {})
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
  const gif = join(workDir, 'm4-demo.gif')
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

/** Read the execution status currently rendered in the detail aside. */
async function executionStatus(page) {
  return page.locator('[data-execution-status]').first().getAttribute('data-execution-status').catch(() => null)
}

/** Wait for one execution status attribute value. */
async function waitStatus(page, status, timeout = 10_000) {
  await page.waitForFunction((expected) =>
    document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status') === expected,
  status, { timeout })
}

/** Install a status transition observer on the current document. */
async function startStatusLog(page) {
  await page.evaluate(() => {
    const state = { log: [] }
    window.__m4StatusState = state
    const push = () => {
      const value = document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')
      if (!value) return
      if (state.log[state.log.length - 1] !== value) state.log.push(value)
    }
    push()
    const observer = new MutationObserver(push)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-execution-status'] })
    state.observer = observer
  })
}

async function readStatusLog(page) {
  return page.evaluate(() => {
    const state = window.__m4StatusState
    if (!state) return []
    state.observer?.disconnect()
    return state.log
  })
}

/** Open the Matter list panel from the sidebar. */
async function openMatterList(page) {
  await page.getByText('Matter', { exact: true }).first().click()
  await page.waitForSelector('[data-matter-main="items"], [data-matter-detail="document"]', { timeout: 20_000 })
  if (await page.locator('[data-matter-detail="document"]').count()) {
    await page.locator('[data-matter-detail-topbar] button[aria-label="返回列表"]').click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
  }
  await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
}

/** Open the Bots panel from the sidebar. */
async function openBotsPanel(page) {
  await page.getByText('Bots', { exact: true }).first().click()
  await page.waitForSelector('[data-matter-bots-panel]', { timeout: 20_000 })
}

/** Open one Item detail through the list row and switch to the activity tab. */
async function openActivityTab(page, itemId) {
  if (await page.locator('[data-matter-detail="document"]').count()) {
    await page.locator('[data-matter-detail-topbar] button[aria-label="返回列表"]').click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
    await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
  } else if (await page.locator('[data-matter-bots-panel]').count()) {
    await openMatterList(page)
  } else {
    await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
  }
  await page.locator(`[data-matter-row="${itemId}"]`).click()
  await page.waitForSelector(`[data-matter-detail="document"][data-matter-item="${itemId}"]`, { timeout: 20_000 })
  await page.locator('#matter-aside-tab-timeline').click()
  await page.waitForSelector('[data-matter-aside-panel="timeline"]', { timeout: 10_000 })
}

/** Assign one bot through the assignee popover. */
async function assignThroughPopover(page, botId, expectedName) {
  await page.locator('[data-assignee-chip]').click()
  await page.waitForSelector('[data-bot-option]', { timeout: 5_000 })
  await page.locator(`[data-bot-option="${botId}"]`).click()
  await page.waitForFunction((name) => {
    const chip = document.querySelector('[data-assignee-chip]')
    return chip !== null && (chip.textContent ?? '').includes(name)
  }, expectedName, { timeout: 5_000 })
}

/** Read contrast and palette data for activity timeline elements. */
async function readThemeContrast(page) {
  return page.evaluate(() => {
    const parse = (value) => {
      const match = /rgba?\(([^)]+)\)/.exec(value ?? '')
      if (!match) return null
      const parts = match[1].split(',').map((part) => Number.parseFloat(part.trim()))
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 }
    }
    const backgroundOf = (element) => {
      let current = element
      while (current !== null) {
        const color = parse(getComputedStyle(current).backgroundColor)
        if (color !== null && color.a > 0.5) return color
        current = current.parentElement
      }
      return parse(getComputedStyle(document.body).backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 }
    }
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const scaled = value / 255
        return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const contrast = (foreground, background) => {
      const a = luminance(foreground)
      const b = luminance(background)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }
    const measure = (selector, property = 'color') => {
      const element = document.querySelector(selector)
      if (element === null) return null
      const color = parse(getComputedStyle(element)[property])
      if (color === null) return null
      const bg = property === 'color' ? backgroundOf(element) : backgroundOf(element.parentElement ?? element)
      return {
        color: getComputedStyle(element)[property],
        background: `rgb(${String(bg.r)}, ${String(bg.g)}, ${String(bg.b)})`,
        ratio: Number(contrast(color, bg).toFixed(2)),
      }
    }
    const dot = document.querySelector('[data-execution-status] [data-state]')
    return {
      dark: document.body.hasAttribute('data-ds-dark-theme'),
      actorTag: measure('[data-timeline-actor="bot:BOT-1"] [data-tone="info"]', 'color'),
      summary: measure('[data-timeline-entry] span[class*="summary"]', 'color'),
      bodyText: measure('[data-timeline-entry] span[class*="summary"]', 'color'),
      statusText: measure('[data-execution-status] span:not([data-state])', 'color'),
      statusDotState: dot?.getAttribute('data-state') ?? null,
      statusDotColor: dot === null ? null : getComputedStyle(dot).color,
      transcriptBackground: getComputedStyle(document.body).backgroundColor,
    }
  })
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const evidenceDir = options.evidence
  const workDir = options.work
  const screenshotsDir = join(evidenceDir, 'screenshots')
  const lines = []
  const checks = {}
  const record = {
    phase: 'M4-WP4-browser',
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
    browser: { steps: [], consoleErrors: [], consoleWarnings: [], pageErrors: [], externalRequests: [], apiCounts: {} },
    runs: {},
    timeline: {},
    botsPanel: {},
    narrow: {},
    themes: {},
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
    const suffix = detail === undefined ? '' : ` :: ${JSON.stringify(detail).slice(0, 1400)}`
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
    out('# M4 WP4 isolated host browser verification')
    out(`dsh: ${options.dsh} (${record.environment.dshVersion})`)
    out(`node: ${process.version}`)
    out(`root: ${options.root}`)
    out('')

    // Start from a clean isolation root so stale DSH_HOME session files from an
    // earlier failed run never collide with reused matter-RUN-<n>-<attempt> ids.
    rmSync(options.root, { recursive: true, force: true })
    const paths = assembleHost({
      root: options.root,
      repo: REPO,
      profileName: PROFILE_NAME,
      withBots: true,
      withScriptedLlm: true,
      withUiMatter: true,
    })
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
    record.dumpConfig = {
      status: dump.status,
      itemControllerMounted: dumpStdout.includes("name: '@matter/item-controller/host'"),
      botControllerMounted: dumpStdout.includes("name: '@matter/bot-controller/host'"),
      scriptedLlmMounted: dumpStdout.includes("name: '@matter-verification/scripted-llm/host'"),
      uiMatterMounted: dumpStdout.includes("name: '@matter/ui-matter'"),
      typertLoaderHasBotController: dumpStdout.includes("'@matter/bot-controller'"),
      stderr: redact(dumpStderr),
    }
    check('dumpConfigExitZero', dump.status === 0, { status: dump.status })
    check('dumpConfigAllPluginsMounted',
      record.dumpConfig.itemControllerMounted
      && record.dumpConfig.botControllerMounted
      && record.dumpConfig.scriptedLlmMounted
      && record.dumpConfig.uiMatterMounted
      && record.dumpConfig.typertLoaderHasBotController,
      record.dumpConfig)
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

    // ── 3. seed Bots and Items through real RPC ─────────────────────────────
    const rpc = createRpc(base, cookie)
    const capabilities = rpc.valueOf(await rpc.call('matterItems', 'capabilities'), 'capabilities')
    check('capabilitiesIncludeAssignment', capabilities.length === 12
      && capabilities.some((entry) => entry.id === 'assignment' && entry.version === 1),
    { count: capabilities.length })

    const bot1 = rpc.valueOf(await rpc.call('matterBots', 'createBot', {
      request: {
        name: '店员 Bot',
        description: '负责拆解与跟进',
        folder: 'clerk',
        provider: SCRIPTED_PROVIDER,
        model: SCRIPTED_MODEL,
      },
    }), 'createBot(clerk)')
    const bot2 = rpc.valueOf(await rpc.call('matterBots', 'createBot', {
      request: {
        name: '调研 Bot',
        description: '负责资料调研',
        folder: 'research',
        provider: SCRIPTED_PROVIDER,
        model: SCRIPTED_MODEL,
      },
    }), 'createBot(research)')
    const createItem = async (key, title) => {
      const item = rpc.valueOf(await rpc.call('matterItems', 'create', {
        request: {
          title,
          capabilities: ['document', 'acceptance', 'assignment'],
          fields: {
            document: { blocks: '[]' },
            acceptance: { criteria: ['方案已评审', '可以回滚'] },
          },
        },
      }), `create(${key})`)
      return item
    }
    const itemSuccess = await createItem('success', '撰写上线方案')
    const itemRetry = await createItem('retry', '失败一次后重试')
    const itemEscalate = await createItem('escalate', '失败耗尽升级')
    record.seed = {
      bots: [bot1, bot2].map((bot) => ({ id: bot.id, name: bot.name, folder: bot.folder })),
      items: [itemSuccess, itemRetry, itemEscalate].map((item) => ({ id: item.id, title: item.title })),
    }
    check('seedBotsCreated', bot1.id === 'BOT-1' && bot2.id === 'BOT-2', record.seed.bots)
    check('seedItemsCreated', itemSuccess.id === 'ITM-1' && itemRetry.id === 'ITM-2' && itemEscalate.id === 'ITM-3', record.seed.items)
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
    const apiCounts = {}
    page.on('console', (message) => {
      const text = redact(message.text())
      if (message.type() === 'error') consoleErrors.push(text)
      else if (message.type() === 'warning') consoleWarnings.push(text)
    })
    page.on('pageerror', (error) => { pageErrors.push(redact(error.message)) })
    page.on('request', (request) => {
      const url = request.url()
      const match = /\/api\/(matterItems|matterBots)\/([A-Za-z]+)/.exec(url)
      if (match !== null) {
        const key = `${match[1]}/${match[2]}`
        apiCounts[key] = (apiCounts[key] ?? 0) + 1
      }
      if (!url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:')) externalRequests.push(redact(url))
    })
    const screenshot = async (name) => {
      await page.screenshot({ path: join(screenshotsDir, name) })
      record.browser.steps.push({ step: 'screenshot', name })
    }
    const apiCount = (key) => apiCounts[key] ?? 0

    await page.goto(`${base}/?token=${encodeURIComponent(launchToken)}`, { waitUntil: 'load' })
    await page.waitForTimeout(1200)
    const cookies = await context.cookies()
    check('browserAuthenticated', cookies.some((entry) => entry.name.startsWith('dsh-auth-') && entry.value.length > 0), {
      cookieCount: cookies.length,
    })
    await dismissFirstRunDialogs(page)
    screencast = await startScreencast(context, page, join(workDir, 'frames'))
    await page.waitForTimeout(300)

    // ── Bots panel: initial list, selection, empty runs, refresh, no polling ─
    await openBotsPanel(page)
    await page.waitForSelector('[data-bot-row]', { timeout: 20_000 })
    await page.waitForTimeout(400)
    const botsInitial = await page.evaluate(() => ({
      countText: document.querySelector('[data-bots-header]')?.textContent ?? '',
      rows: Array.from(document.querySelectorAll('[data-bot-row]')).map((row) => ({
        id: row.getAttribute('data-bot-row'),
        selected: row.getAttribute('aria-selected'),
        text: row.textContent ?? '',
      })),
      runsEmpty: document.querySelector('[data-matter-bots-runs]')?.textContent ?? '',
      gridColumns: getComputedStyle(document.querySelector('[data-matter-bots-layout]')).gridTemplateColumns,
      botRowHeight: document.querySelector('[data-bot-row]')?.getBoundingClientRect().height ?? null,
    }))
    check('botsPanelListsSeededBots', botsInitial.rows.length === 2
      && botsInitial.rows[0].id === 'BOT-1'
      && botsInitial.rows[0].selected === 'true'
      && botsInitial.rows[0].text.includes('店员 Bot')
      && botsInitial.rows[0].text.includes('负责拆解与跟进')
      && botsInitial.rows[0].text.includes('clerk')
      && botsInitial.rows[1].id === 'BOT-2', botsInitial.rows)
    check('botsPanelHeaderCountAndEmptyRuns', botsInitial.countText.includes('2 个 Bot')
      && botsInitial.runsEmpty.includes('该 Bot 还没有执行记录'), { countText: botsInitial.countText, runsEmpty: botsInitial.runsEmpty.slice(0, 120) })
    check('botsPanelLeftColumn240', botsInitial.gridColumns.startsWith('240px'), { gridColumns: botsInitial.gridColumns })
    record.botsPanel.initial = botsInitial
    await screenshot('00-bots-empty.png')

    const listBotsAfterOpen = apiCount('matterBots/listBots')
    const listRunsAfterOpen = apiCount('matterBots/listRuns')
    await page.locator('[data-bots-header] button').click()
    await page.waitForSelector('[data-bot-row]', { timeout: 10_000 })
    await page.waitForTimeout(1400)
    check('botsPanelRefreshRefetchesAndDoesNotPoll',
      listBotsAfterOpen === 1
      && listRunsAfterOpen === 1
      && apiCount('matterBots/listBots') === 2
      && apiCount('matterBots/listRuns') === 2,
      { listBotsAfterOpen, listRunsAfterOpen, listBotsAfterRefresh: apiCount('matterBots/listBots'), listRunsAfterRefresh: apiCount('matterBots/listRuns') })

    // ── Success scenario through the UI activity tab ───────────────────────
    await openActivityTab(page, itemSuccess.id)
    await page.waitForTimeout(400)
    const activityInitial = await page.evaluate(() => ({
      tabs: Array.from(document.querySelectorAll('[role="tab"]')).map((tab) => (tab.textContent ?? '').trim()),
      chip: document.querySelector('[data-assignee-chip]')?.textContent ?? '',
      dispatchDisabled: document.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled') ?? null,
      status: document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status'),
    }))
    check('activityTabIsFourthWithFourTabs',
      JSON.stringify(activityInitial.tabs) === JSON.stringify(['验收', '证据', '决策', '活动']), activityInitial.tabs)
    check('activityShowsUnassignedAndDisabledDispatch',
      activityInitial.chip.includes('未指派') && activityInitial.dispatchDisabled === true,
      activityInitial)
    await screenshot('01-item-unassigned.png')

    await page.locator('[data-assignee-chip]').click()
    await page.waitForSelector('[data-bot-option]', { timeout: 5_000 })
    await page.waitForTimeout(250)
    const popoverFocus = await page.evaluate(() => ({
      dialog: document.querySelector('[role="dialog"]') !== null,
      focusedOption: document.activeElement?.getAttribute('data-bot-option') ?? null,
      options: Array.from(document.querySelectorAll('[data-bot-option]')).map((el) => el.getAttribute('data-bot-option')),
    }))
    check('assigneePopoverOpensFocusingFirstBot',
      popoverFocus.dialog && popoverFocus.focusedOption === 'BOT-1'
      && JSON.stringify(popoverFocus.options) === JSON.stringify(['BOT-1', 'BOT-2']), popoverFocus)
    await screenshot('02-assignee-popover.png')
    await page.locator('[data-bot-option="BOT-1"]').click()
    await page.waitForFunction(() => {
      const chip = document.querySelector('[data-assignee-chip]')
      return chip !== null && (chip.textContent ?? '').includes('店员 Bot')
    }, undefined, { timeout: 5_000 })
    await page.waitForFunction(() =>
      document.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled') === false, undefined, { timeout: 5_000 })
    await page.waitForTimeout(250)
    const assignedTimeline = await page.evaluate(() => ({
      assignmentRow: Array.from(document.querySelectorAll('[data-timeline-entry="item:item/updated"]'))
        .map((row) => row.textContent ?? '')
        .find((text) => text.includes('指派给')) ?? '',
    }))
    check('assignRefreshesTimelineWithAssignee', assignedTimeline.assignmentRow.includes('指派给 店员 Bot'), assignedTimeline)

    await startStatusLog(page)
    const getRunBeforeDispatch = apiCount('matterBots/getRun')
    await page.locator('[data-execution-dispatch]').click()
    await page.waitForTimeout(120)
    const queuedShotStatus = await executionStatus(page)
    let sawRunning = true
    await page.waitForFunction(() =>
      document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status') === 'running',
    undefined, { timeout: 6_000 }).catch(() => { sawRunning = false })
    if (sawRunning) await screenshot('03-run-running.png')
    await waitStatus(page, 'succeeded', 12_000)
    await page.waitForTimeout(500)
    const successStatuses = await readStatusLog(page)
    const successState = await page.evaluate(() => {
      const entries = Array.from(document.querySelectorAll('[data-timeline-entry]')).map((row) => ({
        kind: row.getAttribute('data-timeline-entry'),
        actor: row.getAttribute('data-timeline-actor'),
        text: row.textContent ?? '',
      }))
      return {
        status: document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status'),
        latest: document.querySelector('[data-execution-latest]')?.textContent ?? '',
        headerStatus: document.querySelector('[data-matter-detail-header]')?.textContent ?? '',
        entries,
        botTags: Array.from(document.querySelectorAll('[data-timeline-actor="bot:BOT-1"]')).map((el) => ({
          text: el.querySelector('[data-tone]')?.textContent ?? '',
          tone: el.querySelector('[data-tone]')?.getAttribute('data-tone') ?? null,
        })),
        userActors: document.querySelectorAll('[data-timeline-actor="user:owner"]').length,
        evidenceToggle: document.querySelector('[data-timeline-entry="run:run/succeeded"] [data-timeline-evidence-toggle]')?.textContent ?? '',
      }
    })
    const run1Final = rpc.valueOf(await rpc.call('matterBots', 'getRun', { runId: 'RUN-1' }), 'getRun(RUN-1)')
    const run1Events = rpc.valueOf(await rpc.call('matterBots', 'events', { request: { runId: 'RUN-1' } }), 'events(RUN-1)')
    record.runs.success = {
      runId: 'RUN-1',
      queuedShotStatus,
      statusLog: successStatuses,
      state: successState,
      run: run1Final,
      events: run1Events.events,
      getRunCalls: apiCount('matterBots/getRun') - getRunBeforeDispatch,
    }
    check('uiDispatchRunsThroughQueuedRunningSucceeded',
      sawRunning && successStatuses.includes('running') && successStatuses.includes('succeeded')
      && successStatuses.indexOf('running') < successStatuses.indexOf('succeeded'),
      { sawRunning, successStatuses })
    check('uiDispatchPollsGetRunAndEvents',
      apiCount('matterBots/getRun') > getRunBeforeDispatch && apiCount('matterBots/events') > 0,
      { getRun: apiCount('matterBots/getRun') - getRunBeforeDispatch, events: apiCount('matterBots/events') })
    check('uiDispatchShowsTerminalSummaryAndHeaderStatus',
      successState.status === 'succeeded'
      && successState.latest.includes('最近：RUN-1')
      && /会话 matter-RUN-1-\d+/.test(successState.latest)
      && /已写回 \d+ 条证据/.test(successState.latest)
      && successState.headerStatus.includes('已完成'),
      { status: successState.status, latest: successState.latest, header: successState.headerStatus.slice(0, 120) })
    const kinds = successState.entries.map((entry) => entry.kind)
    check('timelineMergesItemAndRunEventsInOrder',
      kinds.includes('item:item/created')
      && kinds.includes('item:item/updated')
      && kinds.includes('run:run/queued')
      && kinds.includes('run:run/started')
      && kinds.includes('run:run/succeeded')
      && kinds.indexOf('run:run/queued') < kinds.indexOf('run:run/started')
      && kinds.indexOf('run:run/started') < kinds.indexOf('run:run/succeeded')
      && kinds.indexOf('item:item/updated') < kinds.indexOf('run:run/queued')
      && successState.entries.some((entry) => entry.kind === 'item:item/updated' && entry.text.includes('状态 → 已完成'))
      && successState.entries.some((entry) => entry.kind === 'item:item/updated' && entry.text.includes('指派给 店员 Bot')),
      kinds)
    check('timelineShowsBotActorAccentTags',
      successState.botTags.length >= 2
      && successState.botTags.every((tag) => tag.text === 'bot:BOT-1' && tag.tone === 'info')
      && successState.userActors >= 2,
      { botTags: successState.botTags.length, userActors: successState.userActors })
    check('timelineShowsEvidenceToggle',
      successState.evidenceToggle.includes('查看证据 (') || successState.evidenceToggle.includes('收起证据 ('),
      successState.evidenceToggle)
    await screenshot('04-run-succeeded.png')

    await page.locator('[data-timeline-entry="run:run/succeeded"] [data-timeline-evidence-toggle]').click()
    await page.waitForSelector('[data-timeline-evidence-list]', { timeout: 5_000 })
    const evidenceLabels = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-timeline-evidence-label]')).map((item) => ({
        label: item.getAttribute('data-timeline-evidence-label'),
        text: item.textContent ?? '',
      })))
    check('evidenceFoldExpandsLabels', evidenceLabels.length > 0
      && evidenceLabels.every((entry) => typeof entry.label === 'string' && entry.label.length > 0),
    evidenceLabels)
    await screenshot('05-evidence-expanded.png')

    // ── Retry scenario ([m4:fail-once]) through RPC dispatch + UI polling ──
    await openActivityTab(page, itemRetry.id)
    await assignThroughPopover(page, 'BOT-1', '店员 Bot')
    const run2Created = rpc.valueOf(await rpc.call('matterBots', 'dispatch', {
      itemId: itemRetry.id,
      request: { instructions: 'Retry verification task [m4:fail-once] [m4:delay:3500]', maxAttempts: 2 },
    }), 'dispatch(retry)')
    await page.locator('[data-matter-detail-topbar] button[aria-label="刷新"]').click()
    await page.waitForSelector(`[data-matter-detail="document"][data-matter-item="${itemRetry.id}"]`, { timeout: 20_000 })
    await page.locator('#matter-aside-tab-timeline').click()
    await page.waitForSelector('[data-matter-aside-panel="timeline"]', { timeout: 10_000 })
    await startStatusLog(page)
    await waitStatus(page, 'running', 6_000)
    await screenshot('06-retry-running.png')
    await waitStatus(page, 'succeeded', 12_000)
    await page.waitForTimeout(500)
    const retryStatuses = await readStatusLog(page)
    const retryState = await page.evaluate(() => ({
      status: document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status'),
      statusText: document.querySelector('[data-execution-status]')?.textContent ?? '',
      latest: document.querySelector('[data-execution-latest]')?.textContent ?? '',
      entries: Array.from(document.querySelectorAll('[data-timeline-entry]')).map((row) => ({
        kind: row.getAttribute('data-timeline-entry'),
        actor: row.getAttribute('data-timeline-actor'),
        session: row.getAttribute('data-timeline-session'),
        text: row.textContent ?? '',
      })),
    }))
    record.runs.retry = { runId: run2Created.id, statusLog: retryStatuses, state: retryState }
    check('retryRunAttemptsTwice',
      run2Created.id === 'RUN-2'
      && retryState.status === 'succeeded'
      && retryState.statusText.includes('第 2/2 次'),
      { runId: run2Created.id, statusText: retryState.statusText })
    check('retryTimelineShowsFailureRequeueAndSecondSuccess',
      retryState.entries.some((entry) => entry.kind === 'run:run/failed' && entry.text.includes('将重试') && entry.session === 'matter-RUN-2-1')
      && retryState.entries.some((entry) => entry.kind === 'run:run/queued' && entry.text.includes('第 2 次尝试重新排队'))
      && retryState.entries.some((entry) => entry.kind === 'run:run/started' && entry.session === 'matter-RUN-2-2')
      && retryState.entries.some((entry) => entry.kind === 'run:run/succeeded' && entry.text.includes('第 2 次成功') && entry.session === 'matter-RUN-2-2'),
      retryState.entries.map((entry) => ({ kind: entry.kind, session: entry.session, text: entry.text.slice(0, 80) })))
    check('retryPollingObservedRunningThenSucceeded',
      retryStatuses.includes('running') && retryStatuses.includes('succeeded')
      && retryStatuses.indexOf('running') < retryStatuses.indexOf('succeeded'),
      retryStatuses)
    await screenshot('07-retry-succeeded.png')

    // ── Escalation scenario ([m4:fail-always]) and decision answer ─────────
    await openActivityTab(page, itemEscalate.id)
    await assignThroughPopover(page, 'BOT-2', '调研 Bot')
    const run3Created = rpc.valueOf(await rpc.call('matterBots', 'dispatch', {
      itemId: itemEscalate.id,
      request: { instructions: 'Escalation verification task [m4:fail-always]', maxAttempts: 2 },
    }), 'dispatch(escalate)')
    await page.locator('[data-matter-detail-topbar] button[aria-label="刷新"]').click()
    await page.waitForSelector(`[data-matter-detail="document"][data-matter-item="${itemEscalate.id}"]`, { timeout: 20_000 })
    await page.locator('#matter-aside-tab-timeline').click()
    await page.waitForSelector('[data-matter-aside-panel="timeline"]', { timeout: 10_000 })
    await waitStatus(page, 'escalated', 15_000)
    await page.waitForTimeout(400)
    const run3 = rpc.valueOf(await rpc.call('matterBots', 'getRun', { runId: run3Created.id }), 'getRun(RUN-3)')
    const escalatedState = await page.evaluate(() => ({
      status: document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status'),
      statusText: document.querySelector('[data-execution-status]')?.textContent ?? '',
      latest: document.querySelector('[data-execution-latest]')?.textContent ?? '',
      entries: Array.from(document.querySelectorAll('[data-timeline-entry]')).map((row) => ({
        kind: row.getAttribute('data-timeline-entry'),
        actor: row.getAttribute('data-timeline-actor'),
        text: row.textContent ?? '',
      })),
    }))
    record.runs.escalation = { run: run3, state: escalatedState }
    check('escalationRunReachesEscalatedWithDecision',
      run3Created.id === 'RUN-3'
      && run3.status === 'escalated'
      && typeof run3.escalationItemId === 'string'
      && escalatedState.status === 'escalated'
      && escalatedState.statusText.includes('已升级')
      && escalatedState.latest.includes('已写回') === false,
      { runId: run3Created.id, escalationItemId: run3.escalationItemId, statusText: escalatedState.statusText })
    const escalationKinds = escalatedState.entries.map((entry) => entry.kind)
    check('escalationTimelineShowsFailedAndEscalated',
      escalationKinds.filter((kind) => kind === 'run:run/failed').length === 2
      && escalationKinds.includes('run:run/escalated')
      && escalatedState.entries.some((entry) => entry.kind === 'run:run/escalated' && entry.text.includes('升级到决策'))
      && escalatedState.entries.some((entry) => entry.kind === 'run:run/failed' && entry.actor === 'bot:BOT-2'),
      escalationKinds)
    await screenshot('08-escalated.png')

    await page.locator('#matter-aside-tab-decision').click()
    await page.waitForSelector('[data-decision-card]', { timeout: 8_000 })
    const decisionBefore = await page.evaluate(() => {
      const card = document.querySelector('[data-decision-card]')
      return {
        id: card?.getAttribute('data-decision-card'),
        state: card?.getAttribute('data-decision-state'),
        text: card?.textContent ?? '',
        pressed: card?.querySelector('[aria-pressed="true"]')?.textContent ?? '',
      }
    })
    check('escalationDecisionCardAppears',
      decisionBefore.id === run3.escalationItemId
      && decisionBefore.text.includes('升级：')
      && decisionBefore.pressed.includes('retry'),
      decisionBefore)
    await screenshot('09-escalation-decision.png')
    await page.getByRole('button', { name: /提交 Enter/ }).click()
    await page.waitForFunction((decisionId) =>
      document.querySelector(`[data-decision-card="${decisionId}"]`)?.getAttribute('data-decision-state') === 'answered',
    run3.escalationItemId, { timeout: 8_000 })
    await page.waitForTimeout(300)
    const decisionAfter = await page.evaluate((decisionId) => {
      const card = document.querySelector(`[data-decision-card="${decisionId}"]`)
      return {
        state: card?.getAttribute('data-decision-state'),
        text: card?.textContent ?? '',
        chip: document.querySelector('[data-matter-chip="decision"]')?.textContent ?? '',
      }
    }, run3.escalationItemId)
    const answeredItem = rpc.valueOf(await rpc.call('matterItems', 'get', { id: run3.escalationItemId }), 'get(decision)')
    const openQueue = rpc.valueOf(await rpc.call('matterItems', 'list', {
      query: { capability: 'decision', where: [{ path: 'decision.state', op: 'eq', value: 'open' }], limit: 50 },
    }), 'list(open decisions)')
    check('decisionAnswerUpdatesCardAndServerState',
      decisionAfter.state === 'answered'
      && decisionAfter.text.includes('已回答')
      && decisionAfter.chip.includes('0')
      && answeredItem.fields.decision?.state === 'answered'
      && answeredItem.fields.decision?.answer === 'retry'
      && openQueue.items.length === 0,
      { state: decisionAfter.state, chip: decisionAfter.chip, serverState: answeredItem.fields.decision?.state })
    await screenshot('10-decision-answered.png')

    // ── Bots panel with runs ───────────────────────────────────────────────
    await openBotsPanel(page)
    await page.locator('[data-bots-header] button').click()
    await page.waitForSelector('[data-run-row]', { timeout: 10_000 })
    await page.waitForTimeout(400)
    const botsWithRuns = await page.evaluate(() => ({
      countText: document.querySelector('[data-bots-header]')?.textContent ?? '',
      selected: document.querySelector('[data-bot-row][aria-selected="true"]')?.getAttribute('data-bot-row'),
      rows: Array.from(document.querySelectorAll('[data-run-row]')).map((row) => ({
        id: row.getAttribute('data-run-row'),
        status: row.getAttribute('data-run-status'),
        text: row.textContent ?? '',
        height: row.getBoundingClientRect().height,
        dotState: row.querySelector('[data-state]')?.getAttribute('data-state') ?? null,
      })),
    }))
    check('botsPanelShowsRunsForSelectedBot',
      botsWithRuns.selected === 'BOT-1'
      && botsWithRuns.rows.some((row) => row.id === 'RUN-1' && row.status === 'succeeded' && row.dotState === 'done' && row.height >= 43)
      && botsWithRuns.rows.some((row) => row.id === 'RUN-2' && row.status === 'succeeded' && row.text.includes('已写回')),
      botsWithRuns.rows)
    await page.locator('[data-bot-row="BOT-2"]').click()
    await page.waitForTimeout(300)
    const bot2Runs = await page.evaluate(() => ({
      selected: document.querySelector('[data-bot-row][aria-selected="true"]')?.getAttribute('data-bot-row'),
      rows: Array.from(document.querySelectorAll('[data-run-row]')).map((row) => ({
        id: row.getAttribute('data-run-row'),
        status: row.getAttribute('data-run-status'),
        text: row.textContent ?? '',
        dotState: row.querySelector('[data-state]')?.getAttribute('data-state') ?? null,
      })),
    }))
    check('botsPanelSwitchesSelectionToEscalatedBotRun',
      bot2Runs.selected === 'BOT-2'
      && bot2Runs.rows.length === 1
      && bot2Runs.rows[0].id === 'RUN-3'
      && bot2Runs.rows[0].status === 'escalated'
      && bot2Runs.rows[0].dotState === 'warning'
      && bot2Runs.rows[0].text.includes('已升级')
      && bot2Runs.rows[0].text.includes(run3.escalationItemId ?? ''),
      bot2Runs)
    record.botsPanel.withRuns = botsWithRuns
    record.botsPanel.bot2 = bot2Runs
    await screenshot('11-bots-with-runs.png')

    // ── 390px narrow layout ────────────────────────────────────────────────
    await page.setViewportSize(NARROW_VIEWPORT)
    await page.waitForTimeout(400)
    const narrowBots = await page.evaluate(() => {
      const list = document.querySelector('[data-matter-bots-layout] > ul')?.getBoundingClientRect()
      const runs = document.querySelector('[data-matter-bots-runs]')?.getBoundingClientRect()
      const root = document.querySelector('[data-matter-bots-panel]')
      return {
        list: list ? { x: list.x, y: list.y, width: list.width, bottom: list.bottom } : null,
        runs: runs ? { x: runs.x, y: runs.y, width: runs.width } : null,
        gridColumns: getComputedStyle(document.querySelector('[data-matter-bots-layout]')).gridTemplateColumns,
        rootOverflow: root === null ? null : root.scrollWidth - root.clientWidth,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    check('narrowBotsPanelStacksVerticallyWithoutOverflow',
      narrowBots.list !== null && narrowBots.runs !== null
      && narrowBots.runs.y >= narrowBots.list.bottom - 1
      && Math.abs(narrowBots.runs.x - narrowBots.list.x) < 2
      && narrowBots.runs.width <= 390
      && (narrowBots.rootOverflow ?? 1) <= 1
      && narrowBots.docOverflow <= 1,
      narrowBots)
    record.narrow.bots = narrowBots
    await screenshot('12-bots-narrow.png')

    await page.setViewportSize(VIEWPORT)
    await page.waitForTimeout(300)
    await openActivityTab(page, itemSuccess.id)
    await page.locator('[data-timeline-entry="run:run/succeeded"] [data-timeline-evidence-toggle]').click().catch(() => {})
    await page.waitForTimeout(300)
    await page.setViewportSize(NARROW_VIEWPORT)
    await page.waitForTimeout(400)
    const narrowActivity = await page.evaluate(() => {
      const panel = document.querySelector('[data-matter-aside-panel="timeline"]')
      const rows = Array.from(document.querySelectorAll('[data-timeline-entry]'))
      const panelRect = panel?.getBoundingClientRect()
      const overflowingRows = rows.filter((row) => {
        const rect = row.getBoundingClientRect()
        return panelRect !== undefined && (rect.right > panelRect.right + 1 || rect.width > panelRect.width + 1)
      }).length
      return {
        panelWidth: panelRect?.width ?? null,
        panelOverflow: panel === null ? null : panel.scrollWidth - panel.clientWidth,
        rowCount: rows.length,
        overflowingRows,
        actorKindWrapped: rows.some((row) => {
          const actor = row.querySelector('[data-timeline-actor]')
          const kind = row.querySelector('code')
          if (actor === null || kind === null) return false
          return actor.getBoundingClientRect().bottom <= kind.getBoundingClientRect().top + 24
        }),
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    check('narrowActivityTimelineRowsDoNotOverflow',
      narrowActivity.panelWidth !== null
      && narrowActivity.panelWidth <= 390
      && narrowActivity.rowCount >= 5
      && narrowActivity.overflowingRows === 0
      && (narrowActivity.panelOverflow ?? 1) <= 1
      && narrowActivity.docOverflow <= 1,
      narrowActivity)
    record.narrow.activity = narrowActivity
    await screenshot('13-activity-narrow.png')
    await page.setViewportSize(VIEWPORT)
    await page.waitForTimeout(350)

    // ── light and dark theme contrast ──────────────────────────────────────
    const lightTheme = await readThemeContrast(page)
    await page.evaluate(() => { document.body.toggleAttribute('data-ds-dark-theme', true) })
    await page.waitForTimeout(350)
    const darkTheme = await readThemeContrast(page)
    await screenshot('14-activity-dark.png')
    await page.evaluate(() => { document.body.toggleAttribute('data-ds-dark-theme', false) })
    await page.waitForTimeout(300)
    const contrastOk = (theme) => theme.actorTag !== null
      && theme.summary !== null
      && theme.statusText !== null
      && theme.bodyText !== null
      && theme.actorTag.ratio >= 3
      && theme.summary.ratio >= 4.5
      && theme.statusText.ratio >= 4.5
      && theme.bodyText.ratio >= 4.5
      && theme.statusDotColor !== null
      && theme.statusDotColor !== theme.transcriptBackground
    check('lightThemeContrastAndTokens',
      lightTheme.dark === false && contrastOk(lightTheme), lightTheme)
    check('darkThemeContrastAndTokens',
      darkTheme.dark === true && contrastOk(darkTheme)
      && darkTheme.transcriptBackground !== lightTheme.transcriptBackground,
      darkTheme)
    record.themes = { light: lightTheme, dark: darkTheme, switchMethod: 'body[data-ds-dark-theme]' }

    // ── browser health and offline ─────────────────────────────────────────
    record.browser.apiCounts = { ...apiCounts }
    record.browser.consoleErrors = consoleErrors
    record.browser.consoleWarnings = consoleWarnings
    record.browser.pageErrors = pageErrors
    record.browser.externalRequests = externalRequests
    check('noExternalNetworkRequests', externalRequests.length === 0, { externalRequests })
    check('browserHasNoPageErrors', pageErrors.length === 0, { pageErrors })
    check('browserHasNoConsoleErrors', consoleErrors.length === 0, { consoleErrors })

    out('# capturing finished; stopping screencast')
    const capturedFrames = screencast === null ? [] : await screencast.stop()
    screencast = null
    out(`# screencast frames: ${String(capturedFrames.length)}; closing browser`)
    await withTimeout(context.close(), 15_000, 'context.close').catch(() => {})
    context = null
    await withTimeout(browser.close(), 15_000, 'browser.close').catch(() => {})
    browser = null
    out('# building video')
    const videoPath = buildScreencastVideo(capturedFrames, workDir)
    out(`# assembling video: ${videoPath}`)
    record.browser.screencastFrames = capturedFrames.length

    // ── 5. encode GIF and record metadata ──────────────────────────────────
    out('# encoding gif')
    const encoded = encodeGif(workDir)
    const gifSummary = encoded.summary ?? {}
    record.gif = {
      path: encoded.gif,
      videoPath: encoded.video,
      source: 'cdp-screencast',
      summary: gifSummary,
      screenshots: [
        '00-bots-empty.png', '01-item-unassigned.png', '02-assignee-popover.png', '03-run-running.png',
        '04-run-succeeded.png', '05-evidence-expanded.png', '06-retry-running.png', '07-retry-succeeded.png',
        '08-escalated.png', '09-escalation-decision.png', '10-decision-answered.png', '11-bots-with-runs.png',
        '12-bots-narrow.png', '13-activity-narrow.png', '14-activity-dark.png',
      ],
    }
    check('gifEncoded', typeof gifSummary.bytes === 'number' && gifSummary.bytes > 0
      && gifSummary.bytes <= 5 * 1024 * 1024, gifSummary)
    out(`# gif encoded: ${encoded.gif}`)
    out('')
  } catch (error) {
    failure = error
    record.fatal = redact(error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error))
    out(`FATAL ${redact(error instanceof Error ? error.message : String(error))}`)
    if (page !== null) {
      try {
        await page.screenshot({ path: join(screenshotsDir, 'fatal.png') })
        record.fatalState = await page.evaluate(() => ({
          url: location.href,
          text: (document.body.textContent ?? '').slice(0, 2000),
          execStatus: document.querySelector('[data-execution-status]')?.getAttribute('data-execution-status') ?? null,
          execError: document.querySelector('[data-execution-error]')?.textContent ?? null,
          dispatchDisabled: document.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled') ?? null,
          dispatchText: document.querySelector('[data-execution-dispatch]')?.textContent ?? null,
        }))
      } catch (_error) {
        // Best-effort fatal-state capture.
      }
    }
  } finally {
    if (context !== null) await withTimeout(context.close(), 10_000, 'context.close(finally)').catch(() => {})
    if (browser !== null) await withTimeout(browser.close(), 10_000, 'browser.close(finally)').catch(() => {})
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
      writeFileSync(join(evidenceDir, 'browser-host-log.txt'), `${redact(host.log).trim()}\n`)
    }
    if (launchToken !== null) launchToken = null

    const failedChecks = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name)
    record.ok = failure === null && failedChecks.length === 0 && Object.keys(checks).length > 0
    record.finishedAt = new Date().toISOString()
    record.failedChecks = failedChecks
    record.output = lines
    writeFileSync(join(evidenceDir, 'record.json'), `${JSON.stringify(record, null, 2)}\n`)
    writeFileSync(join(evidenceDir, 'browser-output.txt'), `${lines.join('\n').replace(/\n+$/, '')}\n`)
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
  process.exit(record.ok ? 0 : 1)
}

await main()
