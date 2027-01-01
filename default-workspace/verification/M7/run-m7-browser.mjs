/**
 * M7 WP3 browser verification against the persistent isolated DSH Web host.
 *
 * Drives the seven-state list view in headless Chrome over the real RPC
 * backend: initial seed groups and row properties, geometry, create item,
 * inline status change, inline title rename, detail open/back, persisted group
 * collapse, search, filter, sort, list property chips, compact density,
 * refresh without clearing rows, filtered-empty state, two-tab conflict row
 * error, member read-only denial, loading skeleton, light/dark themes, and
 * 390px narrow layout. Captures screenshots, records the create/status/rename/
 * collapse storyboard via CDP screencast, and encodes the GIF with the shared
 * record-browser-gif encoder.
 *
 * Expects a freshly seeded host from .playwright-mcp/web-host/start-web-host.mjs
 * (or pass --url <host-url>). Writes evidence to
 * default-workspace/verification/M7/ and the GIF to .playwright-mcp/m7-wp3/.
 *
 * Usage: node default-workspace/verification/M7/run-m7-browser.mjs
 *   [--url <url>] [--evidence <dir>] [--work <dir>]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SCRIPTS_DIR, '..', '..', '..')
const DEFAULT_EVIDENCE = join(REPO, 'default-workspace', 'verification', 'M7')
const DEFAULT_WORK = join(REPO, '.playwright-mcp', 'm7-wp3')
const HOST_DIR = join(REPO, '.playwright-mcp', 'web-host')
const GIF_ENCODER = join(REPO, '.agents', 'skills', 'record-browser-gif', 'scripts', 'encode_gif.py')
const VIEWPORT = { width: 1440, height: 900 }
const NARROW_VIEWPORT = { width: 390, height: 844 }
const STATUS_ORDER = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate']
const STATUS_LABELS = {
  backlog: '待排期',
  todo: '待办',
  in_progress: '进行中',
  in_review: '评审中',
  done: '已完成',
  canceled: '已取消',
  duplicate: '重复',
}
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout: ' + label)), ms)),
  ])
}

function redact(text) {
  return String(text)
    .replace(/token=[^\s&'"`]+/g, 'token=<redacted>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer <redacted>')
    .replace(/mat_[A-Za-z0-9_-]+/g, 'mat_<redacted>')
    .replace(/dsh-auth-[^=\s;]+=[^\s;]+/g, 'dsh-auth-<redacted>=<redacted>')
}

function parseArgs(argv) {
  const options = { url: null, evidence: DEFAULT_EVIDENCE, work: DEFAULT_WORK }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--url' && argv[i + 1] !== undefined) options.url = argv[++i]
    else if (arg === '--evidence' && argv[i + 1] !== undefined) options.evidence = resolve(argv[++i])
    else if (arg === '--work' && argv[i + 1] !== undefined) options.work = resolve(argv[++i])
    else throw new Error('unknown argument: ' + arg)
  }
  if (options.url === null) {
    const path = join(HOST_DIR, 'host-url.txt')
    if (!existsSync(path)) throw new Error('missing ' + path + '; start the host first')
    options.url = readFileSync(path, 'utf8').trim()
  }
  return options
}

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
  throw new Error('playwright-core not found')
}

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
      // Try next candidate.
    }
  }
  return null
}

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

async function ensureList(page) {
  if (!(await page.locator('[data-matter-main="items"]').count())) {
    await page.getByText('Matter', { exact: true }).first().click()
  }
  await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
  if (await page.locator('[data-matter-detail="document"]').count()) {
    await page.locator('[data-matter-detail-topbar] button[aria-label="返回列表"]').click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
  }
  await page.waitForSelector('[data-matter-view="list"]', { timeout: 20_000 })
}

async function reloadList(page) {
  await page.reload({ waitUntil: 'load' })
  await page.waitForTimeout(1000)
  await dismissFirstRunDialogs(page)
  await ensureList(page)
  await page.waitForFunction(
    () => document.querySelectorAll('[data-matter-row]').length > 0 || document.querySelector('[data-matter-state]') !== null,
    undefined,
    { timeout: 20_000 },
  )
  await page.waitForTimeout(250)
}

async function readViewState(page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem('matter.view.v2')
    return raw === null ? null : JSON.parse(raw)
  })
}

async function readRows(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('[data-matter-row]')).map((row) => {
    const group = row.closest('[data-matter-group]')?.getAttribute('data-matter-group') ?? null
    const hit = row.querySelector('[data-row-hit]')
    const title = hit === null ? '' : (hit.querySelector('[class*="_title"]')?.textContent ?? '').trim()
    return {
      id: row.getAttribute('data-matter-row'),
      group,
      glyph: row.querySelector('[data-status-glyph]')?.getAttribute('data-status-glyph') ?? null,
      selected: row.getAttribute('data-selected') === 'true',
      title,
      text: (row.textContent ?? '').trim(),
      props: Array.from(row.querySelectorAll('[data-row-property]')).map((node) => ({
        property: node.getAttribute('data-row-property'),
        text: (node.textContent ?? '').trim(),
      })),
    }
  }))
}

async function readGroups(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('[data-matter-group]')).map((group) => {
    const head = group.querySelector('[aria-expanded]')
    return {
      key: group.getAttribute('data-matter-group'),
      rows: group.querySelectorAll('[data-matter-row]').length,
      countText: (head?.querySelector('[class*="_groupCount"]')?.textContent ?? '').trim(),
      expanded: head?.getAttribute('aria-expanded') ?? null,
      glyph: group.querySelector('[data-status-glyph]')?.getAttribute('data-status-glyph') ?? null,
    }
  }))
}

async function rowIds(page) {
  return (await readRows(page)).map((row) => row.id)
}

async function openDisplay(page) {
  if (!(await page.locator('[data-matter-panel="display"]').count())) {
    await page.locator('[data-matter-toolbar] button[aria-label="显示"]').click()
  }
  await page.waitForSelector('[data-matter-panel="display"]', { timeout: 5_000 })
}

async function openFilter(page) {
  if (!(await page.locator('[data-matter-panel="filter"]').count())) {
    await page.locator('[data-matter-toolbar] button[aria-label^="筛选"]').click()
  }
  await page.waitForSelector('[data-matter-panel="filter"]', { timeout: 5_000 })
}

async function selectMenuOption(page, triggerSelector, optionText) {
  await page.locator(triggerSelector).click()
  await page.waitForSelector('[role="menu"]', { timeout: 5_000 })
  await page.getByRole('menuitem', { name: optionText, exact: true }).click()
  await page.waitForTimeout(120)
}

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
    const file = join(framesDir, 'frame-' + String(index).padStart(5, '0') + '.jpg')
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

function buildScreencastVideo(frames, workDir) {
  if (frames.length < 2) throw new Error('screencast captured ' + String(frames.length) + ' frame(s)')
  const manifestPath = join(workDir, 'frames.ffconcat')
  const lines = ['ffconcat version 1.0']
  for (let index = 0; index < frames.length; index += 1) {
    const current = frames[index]
    const next = frames[index + 1]
    const delta = next === undefined ? 1.4 : next.at - current.at
    const duration = Math.max(0.04, Math.min(delta, 4))
    lines.push("file '" + current.file + "'", 'duration ' + duration.toFixed(3))
  }
  const last = frames[frames.length - 1]
  lines.push("file '" + last.file + "'", 'duration 1.4')
  writeFileSync(manifestPath, lines.join('\n') + '\n')
  const videoPath = join(workDir, 'demo.mp4')
  const result = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', manifestPath,
    '-vf', 'fps=10,scale=' + String(VIEWPORT.width) + ':' + String(VIEWPORT.height) + ':flags=lanczos',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    videoPath,
  ], { encoding: 'utf8', timeout: 180_000 })
  if (result.status !== 0) {
    throw new Error('ffmpeg screencast assembly failed: ' + redact(result.stderr || result.stdout))
  }
  return videoPath
}

function encodeGif(workDir) {
  const video = join(workDir, 'demo.mp4')
  const gif = join(workDir, 'm7-demo.gif')
  const result = spawnSync(process.env.PYTHON ?? 'python3', [
    GIF_ENCODER, video, gif,
    '--speed', '1.5',
    '--final-hold', '2',
    '--fps', '10',
    '--max-width', '1200',
    '--colors', '128',
    '--max-bytes', String(5 * 1024 * 1024),
    '--force',
  ], { encoding: 'utf8', timeout: 180_000 })
  if (result.status !== 0) {
    throw new Error('encode_gif failed (' + String(result.status) + '): ' + redact(result.stderr || result.stdout))
  }
  let summary = null
  try {
    summary = JSON.parse((result.stdout ?? '').trim())
  } catch (_error) {
    summary = { raw: redact(result.stdout) }
  }
  return { video, gif, summary }
}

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
    const measure = (element) => {
      if (element === null) return null
      const color = parse(getComputedStyle(element).color)
      if (color === null) return null
      const bg = backgroundOf(element)
      return {
        color: getComputedStyle(element).color,
        background: 'rgb(' + String(bg.r) + ', ' + String(bg.g) + ', ' + String(bg.b) + ')',
        ratio: Number(contrast(color, bg).toFixed(2)),
      }
    }
    const row = document.querySelector('[data-matter-row="ITM-1"]')
    const hit = row?.querySelector('[data-row-hit]') ?? null
    const title = hit?.children?.[1] ?? null
    const idSpan = hit?.children?.[0] ?? null
    const meta = row?.querySelector('[data-row-property="updatedAt"]') ?? null
    const groupLabel = document.querySelector('[data-matter-group="in_progress"] [class*="_groupLabel"]')
    const glyphColors = Array.from(document.querySelectorAll('[data-matter-group] [data-status-glyph]'))
      .map((node) => getComputedStyle(node).color)
    return {
      dark: document.body.hasAttribute('data-ds-dark-theme'),
      background: getComputedStyle(document.body).backgroundColor,
      title: measure(title),
      id: measure(idSpan),
      meta: measure(meta),
      groupLabel: measure(groupLabel),
      glyphColors,
      distinctGlyphColors: new Set(glyphColors).size,
    }
  })
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const url = options.url
  const baseMatch = /^(http:\/\/127\.0\.0\.1:\d+)/.exec(url)
  if (baseMatch === null) throw new Error('invalid host url')
  const base = baseMatch[1]
  const evidenceDir = options.evidence
  const workDir = options.work
  const screenshotsDir = join(evidenceDir, 'screenshots')
  const lines = []
  const checks = {}
  const transcript = []
  const record = {
    phase: 'M7-WP3-browser',
    startedAt: new Date().toISOString(),
    ok: false,
    environment: {
      node: process.version,
      repo: REPO,
      url: redact(url),
      base,
      evidenceDir,
      workDir,
      viewport: VIEWPORT,
      narrowViewport: NARROW_VIEWPORT,
      browser: null,
      playwright: playwrightVersion(),
    },
    geometry: {},
    seed: {},
    interactions: {},
    visual: {},
    narrow: {},
    themes: {},
    conflict: {},
    memberDenial: {},
    loading: {},
    gif: null,
    browser: { consoleErrors: [], consoleWarnings: [], pageErrors: [], externalRequests: [], apiCounts: {} },
    checks,
    fatal: null,
    transcript,
  }
  const out = (line) => {
    lines.push(line)
    process.stdout.write(line + '\n')
  }
  const check = (name, condition, detail) => {
    const passed = Boolean(condition)
    checks[name] = passed
    const suffix = detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1600)
    out((passed ? 'PASS ' : 'FAIL ') + name + suffix)
    transcript.push({ at: new Date().toISOString(), kind: 'check', name, passed, detail: detail === undefined ? null : detail })
    return passed
  }
  const step = (name, detail) => {
    transcript.push({ at: new Date().toISOString(), kind: 'step', name, detail: detail === undefined ? null : detail })
    out('# ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1200)))
  }

  let browser = null
  let context = null
  let page = null
  let failure = null
  let screencast = null
  let capturedFrames = []
  const consoleErrors = []
  const consoleWarnings = []
  const pageErrors = []
  const externalRequests = []
  const failedRequests = []
  const apiCounts = {}
  const screenshots = []
  const attachListeners = (target) => {
    target.on('console', (message) => {
      const text = redact(message.text())
      if (message.type() === 'error') consoleErrors.push(text)
      else if (message.type() === 'warning') consoleWarnings.push(text)
    })
    target.on('pageerror', (error) => { pageErrors.push(redact(error.message)) })
    target.on('request', (request) => {
      const targetUrl = request.url()
      const match = /\/api\/(matterItems|matterBots|matterExternal|matterAccess)\/[A-Za-z]+/.exec(targetUrl)
      if (match !== null) {
        const key = match[1]
        apiCounts[key] = (apiCounts[key] ?? 0) + 1
      }
      if (!targetUrl.startsWith(base) && !targetUrl.startsWith('data:') && !targetUrl.startsWith('blob:')) {
        externalRequests.push(redact(targetUrl))
      }
    })
    target.on('requestfailed', (request) => {
      failedRequests.push({ url: redact(request.url()), reason: redact(request.failure()?.errorText ?? '') })
    })
  }
  const screenshot = async (name) => {
    const path = join(screenshotsDir, name)
    await page.screenshot({ path })
    screenshots.push(name)
    transcript.push({ at: new Date().toISOString(), kind: 'screenshot', name })
  }

  mkdirSync(evidenceDir, { recursive: true })
  mkdirSync(screenshotsDir, { recursive: true })
  mkdirSync(workDir, { recursive: true })

  try {
    const playwright = loadPlaywright()
    const { chromium } = playwright
    record.environment.browser = 'chrome (Playwright channel=chrome, headless)'
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    context = await browser.newContext({ viewport: VIEWPORT })
    page = await context.newPage()
    attachListeners(page)

    out('# M7 WP3 list view browser verification')
    out('url: ' + redact(url))
    out('node: ' + process.version)
    out('')

    // ── 1. initial list: seven state groups, row contents, geometry ────────
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForTimeout(1200)
    await dismissFirstRunDialogs(page)
    await page.getByText('Matter', { exact: true }).first().click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
    await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
    await page.waitForTimeout(450)

    const initialGroups = await readGroups(page)
    const initialRows = await readRows(page)
    record.seed = {
      groups: initialGroups,
      rowCount: initialRows.length,
      parent: initialRows.find((row) => row.id === 'ITM-1'),
      recruit: initialRows.find((row) => row.id === 'ITM-4'),
      budget: initialRows.find((row) => row.id === 'ITM-12'),
      launch: initialRows.find((row) => row.id === 'ITM-13'),
      duplicate: initialRows.find((row) => row.id === 'ITM-14'),
    }
    check('initialSevenStateGroupsInOrder',
      initialGroups.length === 7
      && initialGroups.every((group, index) => group.key === STATUS_ORDER[index]
        && group.glyph === STATUS_ORDER[index]
        && group.expanded === 'true')
      && initialGroups.map((group) => group.rows).join(',') === '1,5,3,1,2,1,1'
      && initialRows.length === 14,
      initialGroups)
    const parentRow = initialRows.find((row) => row.id === 'ITM-1')
    const recruitRow = initialRows.find((row) => row.id === 'ITM-4')
    const budgetRow = initialRows.find((row) => row.id === 'ITM-12')
    const launchRow = initialRows.find((row) => row.id === 'ITM-13')
    check('initialRowContentAndTrailingProperties',
      parentRow?.title === '开一家店'
      && parentRow?.glyph === 'in_progress'
      && parentRow?.props.some((entry) => entry.property === 'schedule' && entry.text === '12-28 – 01-31')
      && parentRow?.props.some((entry) => entry.property === 'progress' && entry.text === '2/12')
      && parentRow?.props.some((entry) => entry.property === 'updatedAt' && entry.text === '更新于 01-01')
      && recruitRow?.glyph === 'todo' && recruitRow?.title === '招聘'
      && recruitRow?.props.some((entry) => entry.property === 'assignee' && entry.text === 'BOT-1')
      && recruitRow?.props.some((entry) => entry.property === 'schedule' && entry.text === '01-06 – 01-25')
      && budgetRow?.glyph === 'backlog'
      && budgetRow?.props.some((entry) => entry.property === 'assignee' && entry.text === 'BOT-2')
      && launchRow?.glyph === 'in_review'
      && launchRow?.props.some((entry) => entry.property === 'assignee' && entry.text === 'BOT-1')
      && initialRows.some((row) => row.id === 'ITM-8' && row.glyph === 'done')
      && initialRows.some((row) => row.id === 'ITM-5' && row.glyph === 'canceled')
      && initialRows.some((row) => row.id === 'ITM-14' && row.glyph === 'duplicate'),
      { parent: parentRow, recruit: recruitRow, budget: budgetRow, launch: launchRow })
    const geometry = await page.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector)
        if (element === null) return null
        const box = element.getBoundingClientRect()
        return { width: box.width, height: box.height }
      }
      return {
        rowHeight: rect('[data-matter-row="ITM-1"]')?.height ?? null,
        compactRowHeight: null,
        groupHeadHeight: rect('[data-matter-group="todo"] [aria-expanded]')?.height ?? null,
        statusGlyph: rect('[data-matter-row="ITM-1"] [data-status-glyph]'),
        statusButton: rect('[data-status-button="ITM-1"]'),
        refreshButton: rect('[data-refresh-button]'),
        searchButton: rect('[data-search-toggle]'),
        createButton: rect('[data-matter-toolbar] button[class*="_primary"]'),
        toolbarCount: (document.querySelector('[data-matter-toolbar] [class*="_count"]')?.textContent ?? '').trim(),
        viewTabHeight: rect('[role="tab"]')?.height ?? null,
      }
    })
    record.geometry.initial = geometry
    check('geometryMatchesSpec',
      Math.abs((geometry.rowHeight ?? 0) - 44) < 0.6
      && Math.abs((geometry.groupHeadHeight ?? 0) - 34) < 0.6
      && geometry.statusGlyph?.width === 14 && geometry.statusGlyph?.height === 14
      && Math.abs((geometry.statusButton?.width ?? 0) - 28) < 0.6
      && Math.abs((geometry.statusButton?.height ?? 0) - 28) < 0.6
      && Math.abs((geometry.refreshButton?.width ?? 0) - 28) < 0.6
      && Math.abs((geometry.refreshButton?.height ?? 0) - 28) < 0.6
      && Math.abs((geometry.searchButton?.width ?? 0) - 28) < 0.6
      && geometry.toolbarCount === '14 项',
      geometry)
    await screenshot('01-list-default.png')
    await page.locator('[data-matter-row="ITM-14"]').scrollIntoViewIfNeeded()
    await page.waitForTimeout(250)
    await screenshot('02-list-lower-groups.png')
    await page.locator('[data-matter-row="ITM-1"]').scrollIntoViewIfNeeded()
    await page.waitForTimeout(250)

    // ── 2. storyboard recording: create, status, rename, detail, collapse ──
    screencast = await startScreencast(context, page, join(workDir, 'frames'))
    await page.waitForTimeout(200)

    // §6.5 #1 create item via dialog + Enter, selected, persists after reload.
    step('create-item')
    await page.locator('[data-matter-toolbar] button').filter({ hasText: '新建条目' }).click()
    await page.waitForSelector('[role="dialog"]', { timeout: 5_000 })
    const dialogMeta = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const input = dialog?.querySelector('input[aria-label="标题"]')
      return {
        role: dialog?.getAttribute('role'),
        modal: dialog?.getAttribute('aria-modal'),
        label: dialog?.getAttribute('aria-label'),
        focusedLabel: document.activeElement?.getAttribute('aria-label') ?? null,
        defaultStatus: dialog?.querySelector('button[aria-label="状态"]')?.textContent ?? '',
      }
    })
    check('createDialogOpensWithFocusedTitleAndDefaultTodo',
      dialogMeta.role === 'dialog' && dialogMeta.modal === 'true' && dialogMeta.label === '新建条目'
      && dialogMeta.focusedLabel === '标题' && dialogMeta.defaultStatus.includes('待办'),
      dialogMeta)
    await page.locator('[role="dialog"] input[aria-label="标题"]').fill('新条目 A')
    await screenshot('03-create-dialog.png')
    await page.locator('[role="dialog"] button[aria-label="状态"]').click()
    await page.waitForSelector('[role="menu"]', { timeout: 5_000 })
    const statusOptions = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]')).map((item) => (item.textContent ?? '').trim()))
    check('createStatusOptionsListSevenStatesInOrder',
      JSON.stringify(statusOptions) === JSON.stringify(STATUS_ORDER.map((status) => STATUS_LABELS[status])),
      statusOptions)
    await screenshot('03b-create-status-menu.png')
    await page.getByRole('menuitem', { name: '进行中', exact: true }).click()
    await page.waitForTimeout(150)
    await page.locator('[role="dialog"] input[aria-label="标题"]').focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('[role="dialog"]') === null, undefined, { timeout: 10_000 })
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('[data-matter-row]')).some((row) => (row.textContent ?? '').includes('新条目 A')),
    undefined, { timeout: 10_000 })
    await page.waitForTimeout(350)
    const createdRows = await readRows(page)
    const createdRow = createdRows.find((row) => row.title === '新条目 A')
    const createdId = createdRow?.id ?? null
    check('createItemAppearsSelectedInTargetGroup',
      createdRow !== undefined
      && createdRow.group === 'in_progress'
      && createdRow.selected === true
      && createdRow.glyph === 'in_progress'
      && createdRows.length === 15,
      createdRow)
    transcript.push({ at: new Date().toISOString(), kind: 'data', name: 'createdItem', detail: { id: createdId } })
    await reloadList(page)
    const afterCreateReload = await readRows(page)
    const createdReloaded = afterCreateReload.find((row) => row.id === createdId)
    check('createItemPersistsAfterReload',
      createdReloaded !== undefined
      && createdReloaded.title === '新条目 A'
      && createdReloaded.group === 'in_progress'
      && afterCreateReload.length === 15,
      createdReloaded)

    // §6.5 #2 inline status change with legal targets, keyboard escape, reload.
    step('inline-status')
    await page.locator('[data-status-button="ITM-4"]').click()
    await page.waitForSelector('[role="menu"]', { timeout: 5_000 })
    const menuMeta = await page.evaluate(() => {
      const menu = document.querySelector('[role="menu"]')
      return {
        label: menu?.getAttribute('aria-label'),
        items: Array.from(menu?.querySelectorAll('[role="menuitemradio"]') ?? []).map((item) => ({
          target: item.getAttribute('data-status-target'),
          text: (item.textContent ?? '').trim(),
          checked: item.getAttribute('aria-checked'),
          disabled: item.getAttribute('aria-disabled'),
        })),
      }
    })
    check('statusMenuShowsCurrentAndLegalTargets',
      menuMeta.label === '更改状态'
      && menuMeta.items.length === 5
      && menuMeta.items[0]?.target === 'todo' && menuMeta.items[0]?.checked === 'true' && menuMeta.items[0]?.disabled === 'true'
      && JSON.stringify(menuMeta.items.slice(1).map((item) => item.target)) === JSON.stringify(['backlog', 'in_progress', 'canceled', 'duplicate'])
      && menuMeta.items.filter((item) => item.checked === 'true').length === 1,
      menuMeta)
    await screenshot('04-status-menu.png')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[role="menu"]') === null, undefined, { timeout: 5_000 })
    const escapeFocus = await page.evaluate(() => ({
      expanded: document.querySelector('[data-status-button="ITM-4"]')?.getAttribute('aria-expanded'),
      focused: document.activeElement?.getAttribute('data-status-button') ?? null,
    }))
    check('statusMenuEscapeReturnsFocusToStatusButton',
      escapeFocus.expanded === 'false' && escapeFocus.focused === 'ITM-4', escapeFocus)
    await page.locator('[data-status-button="ITM-4"]').click()
    await page.waitForSelector('[role="menu"]', { timeout: 5_000 })
    await page.locator('[role="menuitemradio"][data-status-target="in_progress"]').click()
    await page.waitForFunction(() =>
      document.querySelector('[data-matter-group="in_progress"] [data-matter-row="ITM-4"]') !== null,
    undefined, { timeout: 10_000 })
    await page.waitForTimeout(300)
    const afterStatus = await readGroups(page)
    const statusRow = (await readRows(page)).find((row) => row.id === 'ITM-4')
    check('inlineStatusMoveChangesGroupsAndCounts',
      statusRow?.group === 'in_progress' && statusRow?.glyph === 'in_progress'
      && afterStatus.find((group) => group.key === 'todo')?.rows === 4
      && afterStatus.find((group) => group.key === 'in_progress')?.rows === 5,
      { statusRow, afterStatus })
    await reloadList(page)
    const statusReloaded = (await readRows(page)).find((row) => row.id === 'ITM-4')
    check('inlineStatusPersistsAfterReload',
      statusReloaded?.group === 'in_progress' && statusReloaded?.glyph === 'in_progress', statusReloaded)

    // §6.5 #3 inline title rename (double-click + F2 + Esc cancel) and reload.
    step('inline-title')
    const titleSpan = page.locator('[data-matter-row="ITM-7"] [data-row-hit]').getByText('消防验收', { exact: true })
    await titleSpan.dblclick()
    await page.waitForSelector('[data-matter-row="ITM-7"] input[aria-label="重命名条目"]', { timeout: 5_000 })
    const editMeta = await page.evaluate(() => {
      const input = document.querySelector('[data-matter-row="ITM-7"] input[aria-label="重命名条目"]')
      return {
        focused: document.activeElement === input,
        value: input?.value ?? null,
        height: input?.getBoundingClientRect().height ?? null,
      }
    })
    check('inlineRenameOpensFocusedInput', editMeta.focused && editMeta.value === '消防验收', editMeta)
    await page.locator('[data-matter-row="ITM-7"] input[aria-label="重命名条目"]').fill('消防验收（复核）')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('[data-matter-row="ITM-7"] input') === null, undefined, { timeout: 10_000 })
    await page.waitForFunction(() =>
      (document.querySelector('[data-matter-row="ITM-7"]')?.textContent ?? '').includes('消防验收（复核）'),
    undefined, { timeout: 10_000 })
    await page.waitForTimeout(250)
    await reloadList(page)
    const renamedRow = (await readRows(page)).find((row) => row.id === 'ITM-7')
    check('inlineTitlePersistsAfterReload',
      renamedRow?.title === '消防验收（复核）' && renamedRow?.group === 'todo', renamedRow)
    const renamedSpan = page.locator('[data-matter-row="ITM-7"] [data-row-hit]').getByText('消防验收（复核）', { exact: true })
    await renamedSpan.dblclick()
    await page.waitForSelector('[data-matter-row="ITM-7"] input[aria-label="重命名条目"]', { timeout: 5_000 })
    await page.locator('[data-matter-row="ITM-7"] input[aria-label="重命名条目"]').fill('不要保存')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-row="ITM-7"] input') === null, undefined, { timeout: 5_000 })
    const afterEscape = (await readRows(page)).find((row) => row.id === 'ITM-7')
    check('inlineTitleEscapeCancelsEdit', afterEscape?.title === '消防验收（复核）', afterEscape)
    await page.locator('[data-row-hit="ITM-7"]').focus()
    await page.keyboard.press('F2')
    await page.waitForSelector('[data-matter-row="ITM-7"] input[aria-label="重命名条目"]', { timeout: 5_000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-row="ITM-7"] input') === null, undefined, { timeout: 5_000 })
    check('inlineTitleF2OpensEditAndEscapeCloses', true)

    // §6.5 #4 detail open and back.
    step('detail-open-back')
    await page.locator('[data-row-hit="ITM-1"]').click()
    await page.waitForSelector('[data-matter-detail="document"][data-matter-item="ITM-1"]', { timeout: 20_000 })
    await page.waitForTimeout(500)
    const detailMeta = await page.evaluate(() => ({
      item: document.querySelector('[data-matter-detail="document"]')?.getAttribute('data-matter-item'),
      query: new URLSearchParams(window.location.search).get('item'),
      body: document.querySelector('[data-matter-body]') !== null,
    }))
    await screenshot('05-detail.png')
    await page.locator('[data-matter-detail-topbar] button[aria-label="返回列表"]').click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
    await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
    await page.waitForTimeout(250)
    const afterBackRows = await readRows(page)
    check('detailOpensAndBackKeepsListRows',
      detailMeta.item === 'ITM-1' && detailMeta.body
      && afterBackRows.length === 15
      && afterBackRows.some((row) => row.id === 'ITM-1'),
      { detailMeta, rowCount: afterBackRows.length })

    // §6.5 #5/#6 group collapse persistence.
    step('group-collapse')
    await page.getByRole('button', { name: '折叠 / 展开分组 进行中', exact: true }).click()
    await page.waitForFunction(() =>
      document.querySelector('[data-matter-group="in_progress"] [aria-expanded="false"]') !== null,
    undefined, { timeout: 5_000 })
    const collapsedMeta = await page.evaluate(() => ({
      expanded: document.querySelector('[data-matter-group="in_progress"] [aria-expanded]')?.getAttribute('aria-expanded'),
      visibleRows: document.querySelectorAll('[data-matter-group="in_progress"] [data-matter-row]').length,
      count: (document.querySelector('[data-matter-group="in_progress"] [class*="_groupCount"]')?.textContent ?? '').trim(),
    }))
    check('groupCollapseHidesRowsKeepsCount',
      collapsedMeta.expanded === 'false' && collapsedMeta.visibleRows === 0 && collapsedMeta.count === '(5)',
      collapsedMeta)
    await reloadList(page)
    const collapsedReloaded = await page.evaluate(() => ({
      expanded: document.querySelector('[data-matter-group="in_progress"] [aria-expanded]')?.getAttribute('aria-expanded'),
      visibleRows: document.querySelectorAll('[data-matter-group="in_progress"] [data-matter-row]').length,
      totalRows: document.querySelectorAll('[data-matter-row]').length,
    }))
    const storedCollapsed = await readViewState(page)
    check('groupCollapsePersistsAfterReload',
      collapsedReloaded.expanded === 'false' && collapsedReloaded.visibleRows === 0 && collapsedReloaded.totalRows === 10
      && storedCollapsed?.collapsedGroups?.includes('status:in_progress'),
      { collapsedReloaded, collapsedGroups: storedCollapsed?.collapsedGroups })
    // Stop the GIF storyboard after the persisted collapse is visible.
    if (screencast !== null) {
      capturedFrames = await screencast.stop()
      screencast = null
      out('# storyboard captured: ' + String(capturedFrames.length) + ' frames')
    }
    await page.getByRole('button', { name: '折叠 / 展开分组 进行中', exact: true }).click()
    await page.waitForFunction(() =>
      document.querySelectorAll('[data-matter-group="in_progress"] [data-matter-row]').length === 5,
    undefined, { timeout: 5_000 })

    // groupBy none keeps rows flat; returning to status keeps collapsed state.
    await openDisplay(page)
    await selectMenuOption(page, '[data-matter-panel="display"] button[aria-label="分组"]', '不分组')
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-group]').length === 0, undefined, { timeout: 5_000 })
    const flatRows = (await readRows(page)).length
    await selectMenuOption(page, '[data-matter-panel="display"] button[aria-label="分组"]', '状态')
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-group]').length === 7, undefined, { timeout: 5_000 })
    check('groupByNoneRendersFlatRowsAndBackToStatusRestoresGroups', flatRows === 15, { flatRows })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })

    // §6.5 #7 search.
    step('search')
    await page.locator('[data-search-toggle]').click()
    await page.waitForSelector('[data-matter-toolbar] input', { timeout: 5_000 })
    const searchFocused = await page.evaluate(() => document.activeElement?.tagName === 'INPUT')
    await page.locator('[data-matter-toolbar] input').fill('装修')
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-row]').length === 2, undefined, { timeout: 5_000 })
    const searchRows = await readRows(page)
    check('searchFiltersByTitleLive',
      searchFocused
      && searchRows.length === 2
      && searchRows.every((row) => row.title.includes('装修'))
      && searchRows.some((row) => row.id === 'ITM-3')
      && searchRows.some((row) => row.id === 'ITM-10'),
      searchRows.map((row) => ({ id: row.id, title: row.title })))
    await page.locator('[data-search-toggle]').click()
    await page.waitForFunction(() => document.querySelector('[data-matter-toolbar] input') === null, undefined, { timeout: 5_000 })
    const searchHiddenRows = (await readRows(page)).length
    await page.locator('[data-search-toggle]').click()
    await page.waitForSelector('[data-matter-toolbar] input', { timeout: 5_000 })
    const reopenedValue = await page.locator('[data-matter-toolbar] input').inputValue()
    check('searchToggleReopenKeepsQuery', searchHiddenRows === 2 && reopenedValue === '装修', { searchHiddenRows, reopenedValue })
    await page.locator('[data-matter-toolbar] input').focus()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-row]').length === 15, undefined, { timeout: 5_000 })
    const searchEscape = await page.evaluate(() => ({
      inputOpen: document.querySelector('[data-matter-toolbar] input') !== null,
      focusedToggle: document.activeElement?.hasAttribute('data-search-toggle') ?? false,
      storedQuery: JSON.parse(localStorage.getItem('matter.view.v2') ?? '{}').query,
    }))
    check('searchEscapeClearsAndReturnsFocus',
      searchEscape.inputOpen === false && searchEscape.focusedToggle === true && searchEscape.storedQuery === '',
      searchEscape)

    // §6.5 #8 filter builder + reload + empty groups + clear.
    step('filter')
    await openFilter(page)
    await page.locator('[data-matter-panel="filter"] button').filter({ hasText: '添加条件' }).click()
    await page.waitForTimeout(150)
    await selectMenuOption(page, '[data-matter-panel="filter"] button[aria-label="字段"]', '状态')
    await selectMenuOption(page, '[data-matter-panel="filter"] button[aria-label="值"]', '待办')
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-row]').length === 4, undefined, { timeout: 10_000 })
    const filterRows = await readRows(page)
    const filterButtonLabel = await page.locator('[data-matter-toolbar] button[aria-label^="筛选"]').getAttribute('aria-label')
    check('filterStatusTodoUsesWhereAndBadge',
      filterRows.length === 4
      && JSON.stringify(filterRows.map((row) => row.id).sort()) === JSON.stringify(['ITM-10', 'ITM-11', 'ITM-6', 'ITM-7'])
      && filterRows.every((row) => row.glyph === 'todo')
      && filterButtonLabel === '筛选 · 1',
      { filterRows: filterRows.map((row) => row.id), filterButtonLabel })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="filter"]') === null, undefined, { timeout: 5_000 })
    await screenshot('06-list-filtered.png')
    await reloadList(page)
    const filterReloaded = (await readRows(page)).length === 4
    const storedFilter = (await readViewState(page))?.filter
    check('filterPersistsAfterReload', filterReloaded && storedFilter?.conditions?.[0]?.path === 'status'
      && storedFilter?.conditions?.[0]?.value === 'todo', { filterReloaded, storedFilter })
    await openDisplay(page)
    await page.getByRole('switch', { name: '显示空分组', exact: true }).click()
    await page.waitForTimeout(150)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })
    const emptyGroupState = await readGroups(page)
    check('showEmptyGroupsShowsAllSevenGroupsWithZeros',
      emptyGroupState.length === 7
      && emptyGroupState.find((group) => group.key === 'todo')?.rows === 4
      && emptyGroupState.filter((group) => group.rows === 0).length === 6
      && emptyGroupState.find((group) => group.key === 'backlog')?.countText === '(0)',
      emptyGroupState)
    await openFilter(page)
    await page.locator('[data-matter-panel="filter"] button').filter({ hasText: /^清除$/ }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-row]').length === 15, undefined, { timeout: 10_000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="filter"]') === null, undefined, { timeout: 5_000 })
    const clearedFilterLabel = await page.locator('[data-matter-toolbar] button[aria-label^="筛选"]').getAttribute('aria-label')
    check('clearFilterRestoresAllRows', (await readRows(page)).length === 15 && clearedFilterLabel === '筛选', { clearedFilterLabel })
    // Turn showEmptyGroups back off.
    await openDisplay(page)
    await page.getByRole('switch', { name: '显示空分组', exact: true }).click()
    await page.waitForTimeout(150)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })

    // §6.5 #13 filtered-empty state.
    step('filtered-empty')
    await page.locator('[data-search-toggle]').click()
    await page.waitForSelector('[data-matter-toolbar] input', { timeout: 5_000 })
    await page.locator('[data-matter-toolbar] input').fill('不存在的条目 zzz')
    await page.waitForSelector('[data-matter-state="empty"]', { timeout: 5_000 })
    const filteredEmpty = await page.evaluate(() => ({
      title: (document.querySelector('[data-matter-state="empty"] [class*="_title"]')?.textContent ?? '').trim(),
      action: (document.querySelector('[data-matter-state="empty"] button')?.textContent ?? '').trim(),
    }))
    await screenshot('07-list-filtered-empty.png')
    check('filteredEmptyStateShowsClearFilters',
      filteredEmpty.title === '没有匹配的条目' && filteredEmpty.action === '清除筛选', filteredEmpty)
    await page.locator('[data-matter-state="empty"] button').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-matter-row]').length === 15, undefined, { timeout: 10_000 })
    await page.locator('[data-matter-toolbar] input').focus()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-toolbar] input') === null, undefined, { timeout: 5_000 })

    // §6.5 #10 display property chips persist across reload.
    step('display-properties')
    await openDisplay(page)
    await page.locator('[data-matter-panel="display"] [data-list-property="progress"]').click()
    await page.waitForTimeout(120)
    const progressPressed = await page.locator('[data-matter-panel="display"] [data-list-property="progress"]').getAttribute('aria-pressed')
    const progressHiddenCount = await page.evaluate(() => document.querySelectorAll('[data-row-property="progress"]').length)
    check('toggleProgressChipHidesRowProperty',
      progressPressed === 'false' && progressHiddenCount === 0, { progressPressed, progressHiddenCount })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })
    await reloadList(page)
    const progressReloadedCount = await page.evaluate(() => document.querySelectorAll('[data-row-property="progress"]').length)
    const storedProps = (await readViewState(page))?.listProperties
    await openDisplay(page)
    const progressReloadedPressed = await page.locator('[data-matter-panel="display"] [data-list-property="progress"]').getAttribute('aria-pressed')
    check('listPropertiesPersistAfterReload',
      progressReloadedCount === 0 && progressReloadedPressed === 'false'
      && Array.isArray(storedProps) && !storedProps.includes('progress'),
      { progressReloadedCount, progressReloadedPressed, storedProps })
    await page.locator('[data-matter-panel="display"] [data-list-property="progress"]').click()
    await page.waitForTimeout(120)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })
    const progressRestored = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-matter-row="ITM-1"] [data-row-property="progress"]')).map((node) => node.textContent ?? ''))
    check('toggleProgressChipRestoresProperty', progressRestored.includes('2/12'), progressRestored)

    // §6.5 #9 sort field and direction.
    step('sort')
    await openDisplay(page)
    await selectMenuOption(page, '[data-matter-panel="display"] button[aria-label="排序"]', '标题')
    await page.locator('[data-matter-panel="display"] button[aria-label="降序"]').click()
    await page.waitForTimeout(200)
    const storedSort = (await readViewState(page))?.sort
    const sortedTitles = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('[data-matter-group="todo"] [data-matter-row]'))
      return rows.map((row) => (row.querySelector('[data-row-hit] [class*="_title"]')?.textContent ?? '').trim())
    })
    check('sortByTitleAscendingApplies',
      storedSort?.path === 'title' && storedSort?.dir === 'asc'
      && sortedTitles.every((title, index) => index === 0 || sortedTitles[index - 1].localeCompare(title) <= 0),
      { storedSort, sortedTitles })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })
    await reloadList(page)
    const sortedReloaded = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('[data-matter-group="todo"] [data-matter-row]'))
      return rows.map((row) => (row.querySelector('[data-row-hit] [class*="_title"]')?.textContent ?? '').trim())
    })
    check('sortPersistsAfterReload',
      JSON.stringify(sortedReloaded) === JSON.stringify(sortedTitles), { sortedReloaded })

    // §6.5 #11 compact density.
    step('compact')
    await openDisplay(page)
    await page.getByRole('switch', { name: '紧凑模式', exact: true }).click()
    await page.waitForTimeout(200)
    const compactState = await page.evaluate(() => ({
      density: document.querySelector('[data-matter-view="list"]')?.getAttribute('data-density'),
      rowHeight: document.querySelector('[data-matter-row="ITM-1"]')?.getBoundingClientRect().height ?? null,
      groupHeight: document.querySelector('[data-matter-group="todo"] [aria-expanded]')?.getBoundingClientRect().height ?? null,
    }))
    check('compactModeShrinksRowsTo32',
      compactState.density === 'compact' && Math.abs((compactState.rowHeight ?? 0) - 32) < 0.6
      && Math.abs((compactState.groupHeight ?? 0) - 34) < 0.6,
      compactState)
    record.geometry.compact = compactState
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })
    await reloadList(page)
    const compactReloaded = await page.evaluate(() => ({
      density: document.querySelector('[data-matter-view="list"]')?.getAttribute('data-density'),
      rowHeight: document.querySelector('[data-matter-row="ITM-1"]')?.getBoundingClientRect().height ?? null,
    }))
    check('compactModePersistsAfterReload',
      compactReloaded.density === 'compact' && Math.abs((compactReloaded.rowHeight ?? 0) - 32) < 0.6,
      compactReloaded)
    await screenshot('08-list-compact.png')

    // §6.5 #12 refresh keeps rows and view state without clearing.
    step('refresh')
    const beforeRefreshIds = await rowIds(page)
    await page.evaluate(() => {
      const root = document.querySelector('[data-matter-view="list"]')
      const state = { busy: false, skeleton: false, minRows: null }
      window.__m7Refresh = state
      const record = () => {
        if (root?.getAttribute('aria-busy') === 'true') state.busy = true
        if (document.querySelector('[data-matter-state="loading"]') !== null) state.skeleton = true
        const count = document.querySelectorAll('[data-matter-row]').length
        state.minRows = state.minRows === null ? count : Math.min(state.minRows, count)
      }
      record()
      state.observer = new MutationObserver(record)
      state.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy'] })
    })
    const responsePromise = page.waitForResponse((response) =>
      response.url().includes('/api/matterItems/list') && response.request().method() === 'POST', { timeout: 10_000 })
    await page.locator('[data-refresh-button]').click()
    await responsePromise
    await page.waitForFunction(() => document.querySelector('[data-refresh-button]')?.getAttribute('data-refreshing') === 'false', undefined, { timeout: 10_000 })
    await page.waitForTimeout(250)
    const refreshLog = await page.evaluate(() => {
      const state = window.__m7Refresh
      state?.observer?.disconnect()
      return { busy: state?.busy, skeleton: state?.skeleton, minRows: state?.minRows }
    })
    const afterRefreshIds = await rowIds(page)
    check('refreshKeepsRowsAndShowsBusyWithoutSkeleton',
      refreshLog.busy === true && refreshLog.skeleton === false && refreshLog.minRows === 15
      && JSON.stringify(beforeRefreshIds) === JSON.stringify(afterRefreshIds),
      { refreshLog, beforeRefreshIds, afterRefreshIds })
    const refreshStored = await readViewState(page)
    check('refreshKeepsViewState',
      refreshStored?.compact === true && refreshStored?.sort?.path === 'title' && refreshStored?.sort?.dir === 'asc',
      { compact: refreshStored?.compact, sort: refreshStored?.sort })

    // §6.5 #4 again: detail open/back preserves compact + sort view state.
    await page.locator('[data-row-hit="ITM-1"]').click()
    await page.waitForSelector('[data-matter-detail="document"][data-matter-item="ITM-1"]', { timeout: 20_000 })
    await page.locator('[data-matter-detail-topbar] button[aria-label="返回列表"]').click()
    await page.waitForSelector('[data-matter-main="items"]', { timeout: 20_000 })
    await page.waitForSelector('[data-matter-row]', { timeout: 20_000 })
    await page.waitForTimeout(250)
    const afterDetailState = await page.evaluate(() => ({
      density: document.querySelector('[data-matter-view="list"]')?.getAttribute('data-density'),
      rows: document.querySelectorAll('[data-matter-row]').length,
    }))
    check('detailBackPreservesViewStateAndData',
      afterDetailState.density === 'compact' && afterDetailState.rows === 15, afterDetailState)

    // Display reset returns to defaults before theme/narrow visuals.
    await openDisplay(page)
    await page.locator('[data-matter-panel="display"] button').filter({ hasText: /^重置$/ }).click()
    await page.waitForTimeout(200)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-matter-panel="display"]') === null, undefined, { timeout: 5_000 })
    const resetState = await readViewState(page)
    check('displayResetRestoresDefaults',
      resetState?.compact === false && resetState?.showEmptyGroups === false
      && resetState?.sort?.path === 'createdAt' && resetState?.sort?.dir === 'desc'
      && resetState?.collapsedGroups?.length === 0
      && Array.isArray(resetState?.listProperties)
      && resetState.listProperties.includes('progress') && resetState.listProperties.includes('assignee'),
      resetState)

    // §6.5 #13 row-level inline conflict error via two tabs (A writes title, B stale status).
    step('two-tab-conflict')
    const pageB = await context.newPage()
    attachListeners(pageB)
    await pageB.goto(url, { waitUntil: 'load' })
    await pageB.waitForTimeout(1200)
    await dismissFirstRunDialogs(pageB)
    await pageB.getByText('Matter', { exact: true }).first().click()
    await pageB.waitForSelector('[data-matter-view="list"]', { timeout: 20_000 })
    await pageB.waitForSelector('[data-matter-row="ITM-10"]', { timeout: 20_000 })
    await pageB.waitForTimeout(300)
    // Browser B loads ITM-10 with the current rev; A then renames it.
    const titleA = page.locator('[data-matter-row="ITM-10"] [data-row-hit]').getByText('是否延长装修工期？', { exact: true })
    await titleA.dblclick()
    await page.waitForSelector('[data-matter-row="ITM-10"] input[aria-label="重命名条目"]', { timeout: 5_000 })
    await page.locator('[data-matter-row="ITM-10"] input[aria-label="重命名条目"]').fill('是否延长装修工期？（已确认）')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('[data-matter-row="ITM-10"] input') === null, undefined, { timeout: 10_000 })
    await page.waitForTimeout(300)
    await pageB.locator('[data-status-button="ITM-10"]').click()
    await pageB.waitForSelector('[role="menu"]', { timeout: 5_000 })
    await pageB.locator('[role="menuitemradio"][data-status-target="in_progress"]').click()
    await pageB.waitForSelector('[data-matter-row="ITM-10"] ~ p[role="alert"], li:has([data-matter-row="ITM-10"]) p[role="alert"]', { timeout: 10_000 })
    const conflictMeta = await pageB.evaluate(() => {
      const row = document.querySelector('[data-matter-row="ITM-10"]')
      const alert = row?.closest('li')?.querySelector('p[role="alert"]')
      return {
        alert: (alert?.textContent ?? '').trim(),
        group: row?.closest('[data-matter-group]')?.getAttribute('data-matter-group') ?? null,
        title: (row?.querySelector('[data-row-hit] [class*="_title"]')?.textContent ?? '').trim(),
      }
    })
    record.conflict = conflictMeta
    check('conflictShowsSyncedRowErrorAndKeepsRow',
      conflictMeta.alert === '条目已在别处更新，已载入最新版本，请重试'
      && conflictMeta.group === 'todo'
      && conflictMeta.title === '是否延长装修工期？（已确认）',
      conflictMeta)
    await pageB.screenshot({ path: join(screenshotsDir, '09-row-conflict.png') })
    screenshots.push('09-row-conflict.png')
    await pageB.locator('[data-status-button="ITM-10"]').click()
    await pageB.waitForSelector('[role="menu"]', { timeout: 5_000 })
    await pageB.locator('[role="menuitemradio"][data-status-target="in_progress"]').click()
    await pageB.waitForFunction(() =>
      document.querySelector('[data-matter-group="in_progress"] [data-matter-row="ITM-10"]') !== null,
    undefined, { timeout: 10_000 })
    await pageB.waitForTimeout(300)
    const retryMeta = await pageB.evaluate(() => {
      const row = document.querySelector('[data-matter-row="ITM-10"]')
      return {
        group: row?.closest('[data-matter-group]')?.getAttribute('data-matter-group') ?? null,
        alert: row?.closest('li')?.querySelector('p[role="alert"]')?.textContent ?? null,
      }
    })
    check('conflictRetrySucceedsWithSyncedRev',
      retryMeta.group === 'in_progress' && retryMeta.alert === null, retryMeta)
    await pageB.reload({ waitUntil: 'load' })
    await pageB.waitForTimeout(900)
    await dismissFirstRunDialogs(pageB)
    await ensureList(pageB)
    await pageB.waitForSelector('[data-matter-row="ITM-10"]', { timeout: 20_000 })
    const conflictReloaded = await pageB.evaluate(() => {
      const row = document.querySelector('[data-matter-row="ITM-10"]')
      return {
        group: row?.closest('[data-matter-group]')?.getAttribute('data-matter-group') ?? null,
        title: (row?.querySelector('[data-row-hit] [class*="_title"]')?.textContent ?? '').trim(),
      }
    })
    check('conflictOutcomePersistsAfterReload',
      conflictReloaded.group === 'in_progress' && conflictReloaded.title === '是否延长装修工期？（已确认）',
      conflictReloaded)
    await pageB.close()

    // Member read-only token cannot write through RPC (UI cookie auth has no member login).
    step('member-denial')
    const memberFile = join(HOST_DIR, 'member.txt')
    const memberRaw = existsSync(memberFile) ? readFileSync(memberFile, 'utf8') : ''
    const memberToken = /^token=(.+)$/m.exec(memberRaw)?.[1] ?? null
    if (memberToken === null) {
      check('memberTokenWriteDenied', false, { reason: 'member token missing' })
    } else {
      const callMember = async (method, args) => {
        const response = await fetch(base + '/api/matterItems/' + method, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + memberToken, 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'client-request', rpcId: 'm7-member-' + method, method: 'matterItems/' + method, payload: { args } }),
        })
        return response.json()
      }
      const memberRead = await callMember('get', { id: 'ITM-6' })
      const itemRev = memberRead?.result?.value?.rev ?? null
      const memberWrite = await callMember('update', {
        id: 'ITM-6',
        request: { title: '不应写入', expectedRev: itemRev },
      })
      const memberWriteCode = memberRead?.result?.ok === true
        ? (memberWrite?.result?.error?.code ?? null)
        : null
      record.memberDenial = {
        readOk: memberRead?.result?.ok === true,
        writeOk: memberWrite?.result?.ok === true,
        writeCode: memberWriteCode,
      }
      check('memberTokenWriteDenied',
        record.memberDenial.readOk === true && record.memberDenial.writeOk === false
        && record.memberDenial.writeCode === 'remote-access/denied',
        { readOk: record.memberDenial.readOk, writeOk: record.memberDenial.writeOk, writeCode: memberWriteCode })
      await reloadList(page)
      const unchanged = (await readRows(page)).find((row) => row.id === 'ITM-6')
      check('memberDeniedWriteLeavesItemUnchanged', unchanged?.title === '证照办理', unchanged)
    }

    // Loading skeleton on a delayed list response (five rows on the 44px axis).
    step('loading-skeleton')
    const loadingPage = await context.newPage()
    attachListeners(loadingPage)
    await loadingPage.route('**/api/matterItems/list', async (route) => {
      await sleep(1200)
      await route.continue()
    })
    await loadingPage.goto(url, { waitUntil: 'load' })
    await loadingPage.waitForTimeout(700)
    await dismissFirstRunDialogs(loadingPage)
    await loadingPage.getByText('Matter', { exact: true }).first().click()
    await loadingPage.waitForSelector('[data-matter-state="loading"]', { timeout: 8_000 })
    const loadingMeta = await loadingPage.evaluate(() => ({
      role: document.querySelector('[data-matter-state="loading"]')?.getAttribute('role'),
      rows: document.querySelectorAll('[data-matter-state="loading"] [class*="_skeletonRow"]').length,
      rowHeight: document.querySelector('[data-matter-state="loading"] [class*="_skeletonRow"]')?.getBoundingClientRect().height ?? null,
    }))
    record.loading = loadingMeta
    loadingPage.screenshot({ path: join(screenshotsDir, '10-list-loading.png') }).catch(() => {})
    screenshots.push('10-list-loading.png')
    check('loadingStateShowsFiveSkeletonRows',
      loadingMeta.role === 'status' && loadingMeta.rows === 5
      && Math.abs((loadingMeta.rowHeight ?? 0) - 44) < 0.6,
      loadingMeta)
    await loadingPage.waitForSelector('[data-matter-row]', { timeout: 15_000 })
    await loadingPage.close()

    // Light and dark theme contrast + seven distinct glyph colors.
    step('theme')
    await page.waitForTimeout(200)
    const lightTheme = await readThemeContrast(page)
    record.themes.light = lightTheme
    await page.evaluate(() => { document.body.toggleAttribute('data-ds-dark-theme', true) })
    await page.waitForTimeout(350)
    const darkTheme = await readThemeContrast(page)
    record.themes.dark = darkTheme
    await screenshot('11-list-dark.png')
    await page.evaluate(() => { document.body.toggleAttribute('data-ds-dark-theme', false) })
    await page.waitForTimeout(250)
    const contrastOk = (theme) => theme.title !== null && theme.title.ratio >= 4.5
      && theme.meta !== null && theme.meta.ratio >= 3
      && theme.groupLabel !== null && theme.groupLabel.ratio >= 4.5
      && theme.id !== null && theme.id.ratio >= 3
      && theme.distinctGlyphColors === 7
    check('lightThemeReadableWithSevenDistinctGlyphColors',
      lightTheme.dark === false && contrastOk(lightTheme), lightTheme)
    check('darkThemeReadableWithSevenDistinctGlyphColors',
      darkTheme.dark === true && contrastOk(darkTheme)
      && darkTheme.background !== lightTheme.background, darkTheme)

    // 390px narrow layout: no horizontal overflow, trailing wraps inside the row.
    step('narrow-390')
    await page.setViewportSize(NARROW_VIEWPORT)
    await page.waitForTimeout(500)
    const narrowMeta = await page.evaluate(() => {
      const main = document.querySelector('[data-matter-main="items"]')
      const root = document.querySelector('[data-matter-view="list"]')
      const row = document.querySelector('[data-matter-row="ITM-1"]')
      const hit = row?.querySelector('[data-row-hit]') ?? null
      const title = hit?.children?.[1] ?? null
      const trailing = hit?.children?.[2] ?? null
      const box = (el) => {
        if (el === null || el === undefined) return null
        const rect = el.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
      }
      const props = Array.from(row?.querySelectorAll('[data-row-property]') ?? []).map((node) => ({ text: node.textContent, box: box(node) }))
      const toolbarButtons = Array.from(document.querySelectorAll('[data-matter-toolbar] button')).map((button) => ({
        label: button.getAttribute('aria-label') ?? (button.textContent ?? '').trim(),
        box: box(button),
      }))
      return {
        viewportWidth: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        main: box(main),
        root: box(root),
        row: box(row),
        hit: box(hit),
        title: box(title),
        trailing: box(trailing),
        props,
        toolbarButtons,
        rootOverflow: root === null ? null : root.scrollWidth - root.clientWidth,
      }
    })
    record.narrow = narrowMeta
    await screenshot('12-list-narrow-390.png')
    const narrowPropsInside = narrowMeta.props.every((entry) => entry.box.right <= narrowMeta.viewportWidth + 1
      && entry.box.left >= -1)
    const narrowTrailingWraps = narrowMeta.root !== null && narrowMeta.root.width > 380
      ? true
      : (narrowMeta.trailing !== null && narrowMeta.title !== null
        && narrowMeta.trailing.top >= narrowMeta.title.bottom - 1)
    check('narrow390NoHorizontalOverflowAndTrailingFits',
      narrowMeta.docOverflow <= 1
      && (narrowMeta.rootOverflow ?? 1) <= 1
      && narrowMeta.main !== null && narrowMeta.main.width <= 390
      && narrowMeta.root !== null && narrowMeta.root.width <= 390
      && narrowPropsInside
      && narrowTrailingWraps
      && narrowMeta.toolbarButtons.every((entry) => entry.box.right <= 390 && entry.box.left >= 0),
      narrowMeta)
    await page.setViewportSize(VIEWPORT)
    await page.waitForTimeout(350)
    await page.locator('[data-matter-row="ITM-1"]').scrollIntoViewIfNeeded()
    await page.waitForTimeout(250)

    // Browser health.
    step('health')
    record.browser = {
      consoleErrors,
      consoleWarnings: consoleWarnings.slice(0, 20),
      pageErrors,
      externalRequests,
      failedRequests,
      apiCounts: { ...apiCounts },
    }
    check('noPageErrors', pageErrors.length === 0, pageErrors)
    check('noConsoleErrors', consoleErrors.length === 0, consoleErrors)
    check('noExternalRequests', externalRequests.length === 0, externalRequests)
    check('allConsoleWarningsExplained', consoleWarnings.every((warning) =>
      warning.includes('BlockNote') || warning.includes('viewport meta')), consoleWarnings)
  } catch (error) {
    failure = error
    record.fatal = redact(error instanceof Error ? (error.message + '\n' + (error.stack ?? '')) : String(error))
    out('FATAL ' + redact(error instanceof Error ? error.message : String(error)))
    transcript.push({ at: new Date().toISOString(), kind: 'fatal', message: record.fatal })
    if (page !== null) {
      try {
        const state = await page.evaluate(() => ({
          url: location.href,
          rows: document.querySelectorAll('[data-matter-row]').length,
          text: (document.body.textContent ?? '').slice(-1500),
        }))
        record.fatalState = { url: redact(state.url), rows: state.rows, text: redact(state.text) }
        await page.screenshot({ path: join(screenshotsDir, 'fatal.png') }).catch(() => {})
      } catch (_error) {
        // ignore
      }
    }
  } finally {
    if (screencast !== null) {
      capturedFrames = await screencast.stop().catch(() => capturedFrames)
      screencast = null
    }
    await withTimeout(context?.close() ?? Promise.resolve(), 15_000, 'context.close').catch(() => {})
    context = null
    await withTimeout(browser?.close() ?? Promise.resolve(), 15_000, 'browser.close').catch(() => {})
    browser = null
  }

  if (capturedFrames.length >= 2) {
    try {
      out('# build screencast video and encode gif')
      const videoPath = buildScreencastVideo(capturedFrames, workDir)
      const encoded = encodeGif(workDir)
      const summary = encoded.summary ?? {}
      record.gif = {
        path: encoded.gif,
        videoPath,
        source: 'cdp-screencast (1440x900, recorded during create/status/rename/detail/collapse storyboard)',
        frames: capturedFrames.length,
        speed: 1.5,
        finalHold: 2,
        fps: 10,
        maxWidth: 1200,
        summary,
      }
      check('gifEncodedWithin5MiB',
        typeof summary.bytes === 'number' && summary.bytes > 0 && summary.bytes <= 5 * 1024 * 1024,
        { bytes: summary.bytes, width: summary.width, height: summary.height, duration: summary.duration })
    } catch (error) {
      record.gif = { error: redact(error instanceof Error ? error.message : String(error)) }
      check('gifEncodedWithin5MiB', false, record.gif)
    }
  } else {
    record.gif = { error: 'no screencast frames captured' }
    check('gifEncodedWithin5MiB', false, record.gif)
  }

  const failedChecks = Object.entries(checks).filter(([, value]) => value !== true).map(([key]) => key)
  record.ok = failure === null && failedChecks.length === 0 && Object.keys(checks).length > 0
  record.failedChecks = failedChecks
  record.screenshots = screenshots
  record.finishedAt = new Date().toISOString()
  record.output = lines
  writeFileSync(join(evidenceDir, 'record.json'), JSON.stringify(record, null, 2) + '\n')
  writeFileSync(join(evidenceDir, 'transcript.json'), JSON.stringify({
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    url: redact(url),
    checks,
    failedChecks,
    transcript,
    browser: record.browser,
  }, null, 2) + '\n')
  writeFileSync(join(evidenceDir, 'wp-m7-output.txt'), lines.join('\n').replace(/\n+$/, '') + '\n')
  console.log(JSON.stringify({
    ok: record.ok,
    checks,
    failedChecks,
    gif: record.gif,
    screenshots,
    consoleErrorCount: record.browser.consoleErrors?.length ?? 0,
    pageErrorCount: record.browser.pageErrors?.length ?? 0,
    fatal: record.fatal,
  }, null, 2))
  process.exit(record.ok ? 0 : 1)
}

main().catch((error) => {
  console.error(redact(error?.stack ?? error))
  process.exit(1)
})
