import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.HOME + '/.npm-global/lib/node_modules/playwright-core')
const url = readFileSync('.playwright-mcp/web-host/host-url.txt', 'utf8').trim()
const OUT = '.playwright-mcp/m7-linear'
mkdirSync(OUT, { recursive: true })
const report = {
  startedAt: new Date().toISOString(),
  url: url.replace(/token=.*/, 'token=<redacted>'),
  checks: [],
  measurements: {},
  shots: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  externalRequests: [],
}
function check(name, ok, detail) {
  report.checks.push({ name, ok: Boolean(ok), detail })
  if (!ok) console.log('FAIL ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
function wire(page, label) {
  page.on('console', m => { if (m.type() === 'error') report.consoleErrors.push(label + ': ' + m.text()) })
  page.on('pageerror', e => report.pageErrors.push(label + ': ' + e.message))
  page.on('requestfailed', r => report.failedRequests.push({ label, url: r.url().replace(/token=[^&]+/, 'token=<redacted>'), reason: r.failure()?.errorText }))
  page.on('request', r => {
    try {
      const host = new URL(r.url()).hostname
      if (host !== '127.0.0.1' && host !== 'localhost') report.externalRequests.push(r.url())
    } catch {}
  })
}
async function dismiss(page) {
  for (let i = 0; i < 8; i++) {
    const cont = page.getByRole('button', { name: '继续', exact: true })
    if (await cont.count()) { await cont.first().click().catch(() => {}); await page.waitForTimeout(400); continue }
    const close = page.locator('[role="dialog"] button[aria-label="关闭"]')
    if (await close.count()) { await close.first().click().catch(() => {}); await page.waitForTimeout(400); continue }
    if (await page.locator('[role="dialog"]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); continue }
    break
  }
}
async function openMatter(page) {
  await dismiss(page)
  const matter = page.getByText('Matter', { exact: true }).first()
  await matter.waitFor({ state: 'visible', timeout: 20000 })
  await matter.click()
  await page.waitForSelector('[data-matter-main="items"]', { timeout: 20000 })
  await page.waitForSelector('[data-matter-row]', { timeout: 20000 })
  await page.waitForTimeout(500)
  await page.waitForFunction(() => !(document.body.innerText || '').includes('无法创建默认工作区'), null, { timeout: 8000 }).catch(() => {})
}
async function reloadToMatter(page) {
  await page.reload({ waitUntil: 'load', timeout: 30000 })
  await page.waitForTimeout(1000)
  await dismiss(page)
  if (await page.locator('[data-matter-main="items"]').count() === 0) {
    const matter = page.getByText('Matter', { exact: true }).first()
    await matter.waitFor({ state: 'visible', timeout: 20000 })
    await matter.click()
  }
  await page.waitForSelector('[data-matter-row]', { timeout: 20000 })
  await page.waitForTimeout(400)
}
async function shot(page, name) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  await page.waitForTimeout(120)
  await page.screenshot({ path: OUT + '/' + name })
  report.shots.push(name)
}
function rowsCount(page) { return page.locator('[data-matter-row]').count() }
async function groupCount(page, key) {
  return Number((await page.locator('[data-matter-group="' + key + '"] [data-group-count]').first().textContent()) ?? '-1')
}
async function chooseMenu(page, trigger, text) {
  await trigger.click()
  const item = page.locator('[role="menuitem"]').filter({ hasText: text }).first()
  await item.waitFor({ state: 'visible', timeout: 8000 })
  await item.click()
  await page.waitForTimeout(150)
}

// ---------- Light screenshots (seed state) ----------
const light = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await light.newPage()
wire(page, 'light')
await page.goto(url, { waitUntil: 'load', timeout: 30000 })
await page.waitForTimeout(1400)
await openMatter(page)
await shot(page, 'default-light.png')
await page.locator('[data-matter-row="ITM-11"]').hover()
await page.waitForTimeout(150)
await shot(page, 'hover-light.png')
await page.mouse.move(30, 500)
await page.locator('[data-display-button]').click()
await page.waitForSelector('[data-matter-panel="display"]', { timeout: 8000 })
await page.waitForTimeout(250)
await shot(page, 'display-panel.png')
const displayMetrics = await page.evaluate(() => {
  const panel = document.querySelector('[data-matter-panel="display"]')
  const rectOf = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right } }
  const tabs = Array.from(panel?.querySelectorAll('[data-display-tab]') ?? [])
  const chips = Array.from(panel?.querySelectorAll('[data-list-property]') ?? [])
  const grid = panel?.querySelector('[class*="chips"]')
  const firstChip = chips[0]
  const cs = firstChip ? getComputedStyle(firstChip) : null
  const rows = Array.from(panel?.querySelectorAll('[role="dialog"]') ?? [])
  return {
    panel: rectOf(panel),
    tabs: tabs.map(t => ({ key: t.getAttribute('data-display-tab'), selected: t.getAttribute('aria-selected'), disabled: t.getAttribute('aria-disabled'), h: rectOf(t)?.h })),
    chips: chips.map(c => ({ id: c.getAttribute('data-list-property'), pressed: c.getAttribute('aria-pressed'), text: (c.textContent ?? '').trim() })),
    chipStyle: cs ? { h: cs.height, radius: cs.borderRadius, gridCols: grid ? getComputedStyle(grid).gridTemplateColumns : null } : null,
    labels: Array.from(panel?.querySelectorAll('span, h3') ?? []).map(s => (s.textContent ?? '').trim()).filter(t => ['分组', '排序', '显示空分组', '列表选项', '紧凑模式', '显示属性'].includes(t)),
    rows,
  }
})
report.measurements.display = displayMetrics
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
await page.locator('[data-filter-button]').click()
await page.waitForSelector('[data-matter-panel="filter"]', { timeout: 8000 })
await page.waitForTimeout(250)
await shot(page, 'filter-panel.png')
const filterMetrics = await page.evaluate(() => {
  const panel = document.querySelector('[data-matter-panel="filter"]')
  const rectOf = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
  const add = panel?.querySelector('[data-filter-add]')
  const fields = Array.from(panel?.querySelectorAll('[data-filter-field]') ?? [])
  const round = n => Math.round(n * 100) / 100
  return {
    panel: rectOf(panel),
    addText: (add?.textContent ?? '').trim(),
    addH: rectOf(add)?.h,
    fields: fields.map(f => {
      const row = f.getBoundingClientRect()
      const icon = f.querySelector('[data-filter-field-icon]')
      const label = f.querySelector('[data-filter-field-label]')
      const svg = f.querySelector('svg')
      const ir = icon?.getBoundingClientRect()
      const lr = label?.getBoundingClientRect()
      const sr = svg?.getBoundingClientRect()
      return {
        path: f.getAttribute('data-filter-field'),
        text: (f.textContent ?? '').trim(),
        h: round(row.height),
        y: round(row.y),
        rowCenterY: round(row.y + row.height / 2),
        iconX: ir ? round(ir.x) : null,
        iconW: ir ? round(ir.width) : null,
        iconH: ir ? round(ir.height) : null,
        iconCenterY: ir ? round(ir.y + ir.height / 2) : null,
        labelX: lr ? round(lr.x) : null,
        labelCenterY: lr ? round(lr.y + lr.height / 2) : null,
        svgW: sr ? round(sr.width) : null,
        svgH: sr ? round(sr.height) : null,
        hasStatusGlyph: f.querySelector('[data-status-glyph]') !== null,
      }
    }),
    fieldCount: fields.length,
  }
})
report.measurements.filter = filterMetrics
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
await page.locator('[data-create-button]').click()
await page.waitForSelector('[role="dialog"]', { timeout: 8000 })
await page.waitForTimeout(250)
await shot(page, 'new-dialog.png')
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
await page.locator('[data-display-button]').click()
await page.waitForSelector('[data-matter-panel="display"]', { timeout: 8000 })
await page.locator('[data-matter-panel="display"] button[aria-label="紧凑模式"]').click()
await page.waitForTimeout(150)
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
await shot(page, 'compact.png')
const compactHeight = await page.locator('[data-matter-row="ITM-11"]').boundingBox()
await page.locator('[data-display-button]').click()
await page.waitForSelector('[data-matter-panel="display"]', { timeout: 8000 })
await page.locator('[data-matter-panel="display"] button').filter({ hasText: '重置' }).click()
await page.waitForTimeout(150)
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(400)
await shot(page, '390px.png')
const mobileMetrics = await page.evaluate(() => {
  const root = document.querySelector('[data-matter-main="items"]')
  const list = document.querySelector('[data-matter-view="list"]')
  const row = document.querySelector('[data-matter-row="ITM-12"]')
  const r = row?.getBoundingClientRect()
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight },
    docScrollW: document.documentElement.scrollWidth,
    rootClientW: root?.clientWidth,
    rootScrollW: root?.scrollWidth,
    listScrollW: list?.scrollWidth,
    listClientW: list?.clientWidth,
    row: r ? { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right } : null,
    bodyScrollW: document.body.scrollWidth,
  }
})
report.measurements.mobile390 = mobileMetrics
await page.setViewportSize({ width: 1440, height: 900 })
await page.waitForTimeout(300)

// ---------- Dark screenshots ----------
const dark = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
const dp = await dark.newPage()
wire(dp, 'dark')
await dp.goto(url, { waitUntil: 'load', timeout: 30000 })
await dp.waitForTimeout(1400)
await openMatter(dp)
await shot(dp, 'dark.png')
const darkTokens = await dp.evaluate(() => {
  const root = document.querySelector('[data-matter-main="items"]')
  const cs = root ? getComputedStyle(root) : null
  const bodyAttrs = Array.from(document.body.attributes).map(a => [a.name, a.value])
  return {
    bodyAttrs,
    bg: cs?.backgroundColor,
    labelPrimary: cs?.getPropertyValue('--dsw-alias-label-primary').trim(),
    hoverBg: cs?.getPropertyValue('--dsw-alias-interactive-bg-hover').trim(),
  }
})
report.measurements.dark = darkTokens
await dp.locator('[data-display-button]').click()
await dp.waitForSelector('[data-matter-panel="display"]', { timeout: 8000 })
await dp.waitForTimeout(250)
await shot(dp, 'display-panel-dark.png')
await dp.keyboard.press('Escape')
await dp.waitForTimeout(200)
await dp.locator('[data-filter-button]').click()
await dp.waitForSelector('[data-matter-panel="filter"]', { timeout: 8000 })
await dp.waitForTimeout(250)
await shot(dp, 'filter-panel-dark.png')
await dp.keyboard.press('Escape')
await dp.waitForTimeout(200)
await dp.locator('[data-create-button]').click()
await dp.waitForSelector('[role="dialog"]', { timeout: 8000 })
await dp.waitForTimeout(250)
await shot(dp, 'new-dialog-dark.png')
await dp.keyboard.press('Escape')
await dark.close()

// ---------- Geometry / structure assertions on light page ----------
const geom = await page.evaluate(() => {
  const q = s => document.querySelector(s)
  const rect = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom } }
  const style = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) return null; const c = getComputedStyle(e); return { bg: c.backgroundColor, color: c.color, radius: c.borderRadius, fontSize: c.fontSize, fontWeight: c.fontWeight, lineHeight: c.lineHeight, padding: c.padding, minHeight: c.minHeight } }
  const title = q('[data-matter-main="items"] h1')
  const create = q('[data-create-button]')
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
  const activeTab = q('[data-view-tab="list"]')
  const toolbar = q('[data-matter-toolbar]')
  const iconBtns = Array.from(document.querySelectorAll('[data-matter-toolbar] button'))
  const groupBar = q('[data-matter-group="backlog"] > div')
  const groupCaret = q('[data-group-caret]')
  const groupIcon = q('[data-group-icon]')
  const groupLabel = q('[data-group-label]')
  const rowIndent = q('[data-matter-row="ITM-12"] [data-row-indent]')
  const rowId = q('[data-matter-row="ITM-12"] [data-row-id]')
  const statusBtn = q('[data-status-button="ITM-12"]')
  const row = q('[data-matter-row="ITM-12"]')
  const rowHit = q('[data-row-hit="ITM-12"]')
  const propCells = Array.from(document.querySelectorAll('[data-matter-row] [data-row-property]'))
  const updatedCells = Array.from(document.querySelectorAll('[data-matter-row] [data-row-property="updatedAt"]'))
  const assigneeCells = Array.from(document.querySelectorAll('[data-matter-row] [data-row-property="assignee"]'))
  const updatedRights = updatedCells.map(e => Math.round(e.getBoundingClientRect().right * 10) / 10)
  const assigneeRights = assigneeCells.map(e => Math.round(e.getBoundingClientRect().right * 10) / 10)
  const widths = {}
  for (const id of ['assignee', 'schedule', 'progress', 'updatedAt', 'createdAt']) {
    const e = q('[data-matter-row="ITM-1"] [data-row-property="' + id + '"]')
    widths[id] = e ? Math.round(e.getBoundingClientRect().width * 100) / 100 : null
  }
  const header = q('[data-matter-main="items"] header')
  const listRoot = q('[data-matter-view="list"]')
  const headerTitleRow = q('[data-matter-main="items"] header > div:first-child')
  const backItem = Array.from(document.querySelectorAll('[data-matter-row]')).find(r => r.getAttribute('data-matter-row') === 'ITM-12')
  const cellTexts = {}
  for (const id of ['ITM-1', 'ITM-12', 'ITM-6']) {
    const r = q('[data-matter-row="' + id + '"]')
    cellTexts[id] = {
      assignee: (r?.querySelector('[data-row-property="assignee"]')?.textContent ?? '').trim(),
      schedule: (r?.querySelector('[data-row-property="schedule"]')?.textContent ?? '').trim(),
      progress: (r?.querySelector('[data-row-property="progress"]')?.textContent ?? '').trim(),
      updatedAt: (r?.querySelector('[data-row-property="updatedAt"]')?.textContent ?? '').trim(),
      updatedTitle: r?.querySelector('[data-row-property="updatedAt"]')?.getAttribute('title') ?? null,
      createdAtExists: r?.querySelector('[data-row-property="createdAt"]') !== null,
    }
  }
  const subtitle = Array.from(document.querySelectorAll('p')).map(p => p.textContent).includes('条目、文档与决策')
  return {
    title: { rect: rect(title), style: style(title), text: title?.textContent },
    create: { rect: rect(create), text: (create?.textContent ?? '').trim(), style: style(create) },
    subtitle,
    tabs: { count: tabs.length, activeStyle: style(activeTab), activeRect: rect(activeTab), rect: rect('[data-view-tabs]') },
    toolbar: { rect: rect(toolbar), text: (toolbar?.textContent ?? '').trim(), iconCount: iconBtns.length, iconRects: iconBtns.map(b => rect(b)) },
    titleRowRect: rect(headerTitleRow),
    viewBar: rect('[data-matter-toolbar]') && rect(q('[data-matter-toolbar]')) ? rect('[data-main]') : null,
    groupBar: { rect: rect(groupBar), style: style(groupBar), caretRect: rect(groupCaret), statusRect: rect(statusBtn), plusRect: rect(q('[data-group-add]')), iconRect: rect(groupIcon), labelRect: rect(groupLabel) },
    row: { rect: rect(row), style: style(row), hit: rect(rowHit), statusRect: rect(statusBtn), indentRect: rect(rowIndent) },
    rowIdRect: rect(rowId),
    propWidths: widths,
    updatedRightsUnique: Array.from(new Set(updatedRights)),
    assigneeRightsUnique: Array.from(new Set(assigneeRights)),
    cellTexts,
    headerRect: rect(header),
    listRootRect: rect(listRoot),
    groupBarText: (q('[data-matter-group="backlog"]')?.textContent ?? '').trim(),
    dateCellCount: updatedCells.length,
  }
})
report.measurements.geometry = geom
console.log('GEOM', JSON.stringify(geom).slice(0, 4000))

// Structure assertions
check('header title 14/500/20', geom.title.style && geom.title.style.fontSize === '14px' && geom.title.style.fontWeight === '500' && geom.title.style.lineHeight === '20px', geom.title.style)
check('subtitle removed', geom.subtitle === false)
check('create button in title row', geom.create.rect && geom.titleRowRect && geom.create.rect.y >= geom.titleRowRect.y && geom.create.rect.bottom <= geom.titleRowRect.bottom && geom.create.text.includes('新建条目') && geom.create.rect.right <= geom.titleRowRect.right + 1, { create: geom.create.rect, row: geom.titleRowRect })
check('seven pill tabs, active 26px radius 999', geom.tabs.count === 7 && geom.tabs.activeRect && Math.abs(geom.tabs.activeRect.h - 26) < 1 && geom.tabs.activeStyle.radius === '999px' && geom.tabs.activeStyle.bg !== 'rgba(0, 0, 0, 0)', geom.tabs)
check('toolbar has 4 icon buttons 28x28 and no count', geom.toolbar.iconCount === 4 && geom.toolbar.iconRects.every(r => r && Math.abs(r.w - 28) < 1 && Math.abs(r.h - 28) < 1) && !/[0-9]+\s*项/.test(geom.toolbar.text), geom.toolbar)
check('tabs and toolbar share one row', Math.abs(geom.tabs.rect.y - geom.toolbar.rect.y) < 20, { tabs: geom.tabs.rect, toolbar: geom.toolbar.rect })
check('group bar 30px radius 6 tinted', geom.groupBar.style && Math.abs(geom.groupBar.rect.h - 30) < 1 && geom.groupBar.style.radius === '6px' && geom.groupBar.style.bg !== 'rgba(0, 0, 0, 0)', geom.groupBar)
check('group chevron slot matches row leading indent slot', geom.groupBar.caretRect && geom.row.indentRect && Math.abs(geom.groupBar.caretRect.x - geom.row.indentRect.x) < 0.6 && Math.abs(geom.groupBar.caretRect.w - 16) < 0.6 && Math.abs(geom.row.indentRect.w - 16) < 0.6, { caret: geom.groupBar.caretRect, indent: geom.row.indentRect })
check('group status glyph column matches row status column', geom.groupBar.iconRect && geom.row.statusRect && Math.abs(geom.groupBar.iconRect.x - geom.row.statusRect.x) < 0.6 && Math.abs(geom.groupBar.iconRect.w - 28) < 0.6 && Math.abs((geom.groupBar.iconRect.x + geom.groupBar.iconRect.w / 2) - (geom.row.statusRect.x + geom.row.statusRect.w / 2)) < 0.6, { groupGlyphSlot: geom.groupBar.iconRect, rowStatus: geom.row.statusRect })
check('group plus inside bar', geom.groupBar.plusRect && geom.groupBar.rect && geom.groupBar.plusRect.x >= geom.groupBar.rect.x && geom.groupBar.plusRect.right <= geom.groupBar.rect.right + 0.5 && geom.groupBar.plusRect.y >= geom.groupBar.rect.y && geom.groupBar.plusRect.bottom <= geom.groupBar.rect.bottom + 0.5, { plus: geom.groupBar.plusRect, bar: geom.groupBar.rect })
check('group count has no parentheses', !/\(/.test(geom.groupBarText) && /待排期\s*1/.test(geom.groupBarText), geom.groupBarText)
check('row height 36px radius 6', geom.row.rect && Math.abs(geom.row.rect.h - 36) < 0.6 && geom.row.style.radius === '6px', geom.row)
check('fixed property column widths', JSON.stringify(geom.propWidths) === JSON.stringify({ assignee: 56, schedule: 96, progress: 32, updatedAt: 36, createdAt: null }), geom.propWidths)
check('updatedAt column right edges aligned across rows', geom.updatedRightsUnique.length === 1, geom.updatedRightsUnique)
check('assignee column right edges aligned across rows', geom.assigneeRightsUnique.length === 1, geom.assigneeRightsUnique)
check('dates show MM-DD with locale tooltip', geom.cellTexts['ITM-12'].updatedAt === '01-01' && geom.cellTexts['ITM-12'].updatedTitle === '更新于 01-01', geom.cellTexts)
check('row values map to columns', geom.cellTexts['ITM-12'].assignee === 'BOT-2' && geom.cellTexts['ITM-12'].schedule === '01-15 – 01-22' && geom.cellTexts['ITM-1'].progress === '2/12', geom.cellTexts)
check('createdAt hidden by default', geom.cellTexts['ITM-1'].createdAtExists === false)
check('list root same width as header', geom.headerRect && geom.listRootRect && Math.abs(geom.headerRect.w - geom.listRootRect.w) < 1.5 && Math.abs(geom.headerRect.x - geom.listRootRect.x) < 1.5, { header: geom.headerRect, list: geom.listRootRect })
check('row leading slot aligns with header content left and group chevron', Math.abs(geom.row.indentRect.x - geom.title.rect.x) < 0.6 && Math.abs(geom.row.statusRect.x - (geom.title.rect.x + 16)) < 0.6 && Math.abs(geom.groupBar.caretRect.x - geom.title.rect.x) < 0.6, { indent: geom.row.indentRect, status: geom.row.statusRect, caret: geom.groupBar.caretRect, title: geom.title.rect })
check('group name aligns with row id column', geom.groupBar.labelRect && geom.rowIdRect && Math.abs(geom.groupBar.labelRect.x - geom.rowIdRect.x) < 0.6, { groupName: geom.groupBar.labelRect, id: geom.rowIdRect })
check('row content right aligns with header content right', geom.titleRowRect && geom.create.rect && Math.abs(geom.create.rect.right - geom.titleRowRect.right) < 0.6 && Math.abs(geom.updatedRightsUnique[0] - geom.titleRowRect.right) < 0.8, { createRight: geom.create.rect?.right, headerRight: geom.titleRowRect?.right, cellRight: geom.updatedRightsUnique[0] })
check('group plus right edge aligns with row trailing right edge', geom.groupBar.plusRect && Math.abs(geom.groupBar.plusRect.right - geom.updatedRightsUnique[0]) < 0.8 && Math.abs(geom.groupBar.plusRect.right - geom.titleRowRect.right) < 0.8, { plusRight: geom.groupBar.plusRect?.right, cellRight: geom.updatedRightsUnique[0], headerRight: geom.titleRowRect.right })
check('group bar extends 8px around header content', Math.abs(geom.groupBar.rect.x - (geom.title.rect.x - 8)) < 0.6 && Math.abs(geom.groupBar.rect.right - (geom.titleRowRect.right + 8)) < 0.6, { bar: geom.groupBar.rect, title: geom.title.rect, headerRight: geom.titleRowRect.right })

// Display panel assertions
check('display panel has List/Board tabs', displayMetrics.tabs.length === 2 && displayMetrics.tabs[0].selected === 'true' && displayMetrics.tabs[1].disabled === 'true', displayMetrics.tabs)
check('display panel labels include Linear sections', ['分组', '排序', '显示空分组', '列表选项', '紧凑模式', '显示属性'].every(l => displayMetrics.labels.includes(l)), displayMetrics.labels)
check('display property chips are 2-column grid 26px radius 6', displayMetrics.chips.length === 5 && displayMetrics.chipStyle && Math.abs(parseFloat(displayMetrics.chipStyle.h) - 26) < 0.6 && displayMetrics.chipStyle.radius === '6px' && displayMetrics.chipStyle.gridCols && displayMetrics.chipStyle.gridCols.split(' ').length === 2, displayMetrics.chipStyle)
check('filter panel Add filter input + attribute list', filterMetrics.addText === '添加筛选…' && Math.abs(filterMetrics.addH - 30) < 1 && filterMetrics.fieldCount >= 5 && filterMetrics.fields.slice(0, 3).map(f => f.path).join(',') === 'title,status,id', filterMetrics)
const filterRows = filterMetrics.fields
const iconXs = Array.from(new Set(filterRows.map(f => f.iconX)))
const labelXs = Array.from(new Set(filterRows.map(f => f.labelX)))
const rowHeights = Array.from(new Set(filterRows.map(f => f.h)))
const statusRow = filterRows.find(f => f.path === 'status')
check('filter attribute rows share height 28 and aligned icon/text slots', rowHeights.length === 1 && Math.abs(rowHeights[0] - 28) < 0.6 && iconXs.length === 1 && labelXs.length === 1 && filterRows.every(f => Math.abs(f.iconW - 16) < 0.1 && Math.abs(f.iconH - 16) < 0.1 && Math.abs(f.rowCenterY - f.iconCenterY) < 0.6 && Math.abs(f.rowCenterY - f.labelCenterY) < 0.6), { rowHeights, iconXs, labelXs, rows: filterRows.slice(0, 4) })
check('status attribute row uses StatusGlyph at 14px', statusRow && statusRow.hasStatusGlyph && Math.abs(statusRow.svgW - 14) < 0.1 && Math.abs(statusRow.svgH - 14) < 0.1, statusRow)
check('compact row height 30px', compactHeight && Math.abs(compactHeight.height - 30) < 0.6, compactHeight)
check('390px no horizontal overflow', mobileMetrics.rootScrollW <= mobileMetrics.rootClientW + 1 && mobileMetrics.docScrollW <= mobileMetrics.viewport.w + 1 && mobileMetrics.listScrollW <= mobileMetrics.listClientW + 1, mobileMetrics)
check('dark theme tokens active', darkTokens.bodyAttrs.some(a => a[0] === 'data-ds-dark-theme') && darkTokens.bg !== 'rgb(255, 255, 255)', darkTokens)

// ---------- Real interaction checks ----------
// 1. inline status change
const countTodoBefore = await groupCount(page, 'todo')
const countInProgressBefore = await groupCount(page, 'in_progress')
await page.locator('[data-status-button="ITM-4"]').click()
await page.waitForSelector('[role="menu"]', { timeout: 5000 })
const menuState = await page.evaluate(() => ({
  current: document.querySelector('[role="menu"] [data-status-target="todo"]')?.getAttribute('aria-checked'),
  targets: Array.from(document.querySelectorAll('[role="menu"] [data-status-target]')).map(e => e.getAttribute('data-status-target')),
}))
check('status menu shows current and legal targets', menuState.current === 'true' && menuState.targets.includes('in_progress'), menuState)
await page.locator('[role="menu"] [data-status-target="in_progress"]').click()
await page.waitForSelector('[data-matter-group="in_progress"] [data-matter-row="ITM-4"]', { timeout: 8000 })
await page.waitForTimeout(200)
check('inline status moves row and updates counts', (await groupCount(page, 'todo')) === countTodoBefore - 1 && (await groupCount(page, 'in_progress')) === countInProgressBefore + 1 && (await page.locator('[data-status-button="ITM-4"]').getAttribute('aria-label')) === '更改状态：进行中', { countTodoBefore, countInProgressBefore })
// restore ITM-4 to todo
await page.locator('[data-status-button="ITM-4"]').click()
await page.waitForSelector('[role="menu"]', { timeout: 5000 })
await page.locator('[role="menu"] [data-status-target="todo"]').click()
await page.waitForSelector('[data-matter-group="todo"] [data-matter-row="ITM-4"]', { timeout: 8000 })
await page.waitForTimeout(200)

// 2. inline title edit
const titleCell = page.locator('[data-matter-row="ITM-7"] [data-row-hit="ITM-7"] span').nth(1)
await titleCell.dblclick()
const rename = page.locator('input[aria-label="重命名条目"]')
await rename.waitFor({ state: 'visible', timeout: 5000 })
await rename.fill('消防验收（复核）')
await rename.press('Enter')
await page.waitForTimeout(500)
check('inline title edit saves', (await page.locator('[data-matter-row="ITM-7"]').textContent()).includes('消防验收（复核）'), await page.locator('[data-matter-row="ITM-7"]').textContent())

// 3. create item
await page.locator('[data-create-button]').click()
await page.waitForSelector('[role="dialog"]', { timeout: 8000 })
const titleInput = page.locator('[role="dialog"] input[aria-label="标题"]')
await titleInput.waitFor({ state: 'visible', timeout: 5000 })
await titleInput.fill('Linear 对齐验收条目')
await titleInput.press('Enter')
await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 })
const createdRow = page.locator('[data-matter-row]').filter({ hasText: 'Linear 对齐验收条目' }).first()
await createdRow.waitFor({ state: 'visible', timeout: 10000 })
await page.waitForTimeout(300)
check('create item appears selected in todo', (await createdRow.getAttribute('data-selected')) === 'true' && (await rowsCount(page)) === 15 && (await groupCount(page, 'todo')) === 6, { count: await rowsCount(page), todo: await groupCount(page, 'todo') })

// 4. collapse + persistence
await page.locator('[data-matter-group="in_progress"] [data-group-toggle]').click()
await page.waitForTimeout(250)
check('collapse hides group rows', (await page.locator('[data-matter-group="in_progress"] [data-matter-row]').count()) === 0 && (await page.locator('[data-matter-group="in_progress"] [data-group-toggle]').getAttribute('aria-expanded')) === 'false')
await reloadToMatter(page)
check('collapse persists across reload', (await page.locator('[data-matter-group="in_progress"] [data-group-toggle]').getAttribute('aria-expanded')) === 'false' && (await page.locator('[data-matter-group="in_progress"] [data-matter-row]').count()) === 0 && (await rowsCount(page)) === 12, { rows: await rowsCount(page) })
await page.locator('[data-matter-group="in_progress"] [data-group-toggle]').click()
await page.waitForTimeout(200)
check('expand restores group rows', (await page.locator('[data-matter-group="in_progress"] [data-matter-row]').count()) === 3, await page.locator('[data-matter-group="in_progress"] [data-matter-row]').count())

// 5. display properties + compact + sort persistence
await page.locator('[data-display-button]').click()
await page.waitForSelector('[data-matter-panel="display"]', { timeout: 8000 })
await page.locator('[data-matter-panel="display"] [data-list-property="createdAt"]').click()
await page.locator('[data-matter-panel="display"] button[aria-label="紧凑模式"]').click()
await chooseMenu(page, page.locator('[data-matter-panel="display"] button[aria-label="排序"]'), '标题')
await page.locator('[data-matter-panel="display"] button[aria-label="降序"]').click()
await page.waitForTimeout(200)
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
const displayStored = await page.evaluate(() => JSON.parse(localStorage.getItem('matter.view.v2') || '{}'))
check('display changes update storage', Array.isArray(displayStored.listProperties) && displayStored.listProperties.includes('createdAt') && displayStored.compact === true && displayStored.sort?.path === 'title' && displayStored.sort?.dir === 'asc', displayStored)
const createdCell = page.locator('[data-matter-row="ITM-1"] [data-row-property="createdAt"]')
const createdText = ((await createdCell.textContent()) ?? '').trim()
const createdTitle = await createdCell.getAttribute('title')
check('createdAt column appears immediately', /^\d{2}-\d{2}$/.test(createdText) && createdTitle === '创建于 ' + createdText, { createdText, createdTitle })
await reloadToMatter(page)
const persisted = await page.evaluate(() => ({
  density: document.querySelector('[data-matter-view="list"]')?.getAttribute('data-density'),
  height: document.querySelector('[data-matter-row="ITM-1"]')?.getBoundingClientRect().height,
  createdAt: document.querySelector('[data-matter-row="ITM-1"] [data-row-property="createdAt"]')?.textContent,
  stored: JSON.parse(localStorage.getItem('matter.view.v2') || '{}'),
}))
check('display options persist after reload', persisted.density === 'compact' && Math.abs(persisted.height - 30) < 0.6 && persisted.createdAt === createdText && persisted.stored.listProperties.includes('createdAt'), persisted)
await page.locator('[data-display-button]').click()
await page.waitForSelector('[data-matter-panel="display"]', { timeout: 8000 })
await page.locator('[data-matter-panel="display"] button').filter({ hasText: '重置' }).click()
await page.waitForTimeout(200)
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
const resetState = await page.evaluate(() => ({
  density: document.querySelector('[data-matter-view="list"]')?.getAttribute('data-density'),
  height: document.querySelector('[data-matter-row="ITM-1"]')?.getBoundingClientRect().height,
  createdAtCount: document.querySelectorAll('[data-row-property="createdAt"]').length,
}))
check('display reset restores defaults', resetState.density === 'normal' && Math.abs(resetState.height - 36) < 0.6 && resetState.createdAtCount === 0, resetState)

// 6. search + filtered empty
await page.locator('[data-search-toggle]').click()
const searchInput = page.locator('[data-search-field] input')
await searchInput.waitFor({ state: 'visible', timeout: 5000 })
await searchInput.fill('装修')
await page.waitForTimeout(250)
const searchRows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-matter-row]')).map(r => r.getAttribute('data-matter-row')))
check('search filters rows live', searchRows.length === 2 && searchRows.includes('ITM-3') && searchRows.includes('ITM-10'), searchRows)
await searchInput.press('Escape')
await page.waitForTimeout(250)
check('search Escape clears and restores rows', (await rowsCount(page)) === 15 && (await page.locator('[data-search-field]').count()) === 0, await rowsCount(page))
await page.locator('[data-search-toggle]').click()
await searchInput.waitFor({ state: 'visible', timeout: 5000 })
await searchInput.fill('zzz-no-match')
await page.waitForTimeout(300)
check('filtered empty state shows title and clear action', (await page.locator('[data-matter-state="empty"]').textContent()).includes('没有匹配的条目') && (await page.locator('[data-matter-state="empty"] button').textContent()).includes('清除筛选'), await page.locator('[data-matter-state="empty"]').textContent())
await page.locator('[data-matter-state="empty"] button').click()
await page.waitForTimeout(300)
check('clear filter restores rows', (await rowsCount(page)) === 15, await rowsCount(page))
await page.locator('[data-search-toggle]').click()
await page.waitForTimeout(200)

// 7. filter panel: attribute quick-add + condition edit + clear
await page.locator('[data-filter-button]').click()
await page.waitForSelector('[data-matter-panel="filter"]', { timeout: 8000 })
await page.locator('[data-matter-panel="filter"] [data-filter-field="status"]').click()
await page.waitForTimeout(400)
const backlogFilterRows = await rowsCount(page)
check('filter attribute quick-add adds condition and filters', backlogFilterRows === 1 && (await page.locator('[data-filter-button]').getAttribute('aria-label')) === '筛选 · 1', { rows: backlogFilterRows, label: await page.locator('[data-filter-button]').getAttribute('aria-label') })
await page.locator('[data-matter-panel="filter"] button[aria-label="值"]').click()
await page.waitForSelector('[role="menu"]', { timeout: 5000 })
await page.waitForTimeout(200)
await shot(page, 'filter-status-menu.png')
const statusMenuGlyphs = await page.evaluate(() => Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]')).map(i => ({ text: (i.textContent ?? '').trim(), glyph: i.querySelector('[data-status-glyph]')?.getAttribute('data-status-glyph') ?? null })))
report.measurements.statusValueMenu = statusMenuGlyphs
await page.locator('[role="menuitem"]').filter({ hasText: '待办' }).first().click()
await page.waitForTimeout(400)
check('filter value select updates rows', (await rowsCount(page)) === 6 && (await page.locator('[data-matter-panel="filter"] button[aria-label="值"]').textContent()).includes('待办'), await rowsCount(page))
check('status value menu uses StatusGlyph for all seven statuses', statusMenuGlyphs.filter(i => i.glyph !== null).length === 7, statusMenuGlyphs)
await shot(page, 'filter-status-condition.png')
const ghostMetrics = await page.evaluate(() => {
  const condition = document.querySelector('[data-filter-condition]')
  const selects = Array.from(condition?.querySelectorAll('button[aria-haspopup="menu"]') ?? []).map(b => { const c = getComputedStyle(b); const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label'), bg: c.backgroundColor, borderTop: c.borderTopWidth, borderColor: c.borderTopColor, h: Math.round(r.height * 100) / 100, hasStatusGlyph: b.querySelector('[data-status-glyph]') !== null } })
  const row = condition?.getBoundingClientRect()
  const fieldBtn = condition?.querySelector('button[aria-label="字段"]')
  const iconSlot = fieldBtn?.firstElementChild
  return { selects, rowH: row ? Math.round(row.height * 100) / 100 : null, fieldIconW: iconSlot ? Math.round(iconSlot.getBoundingClientRect().width * 100) / 100 : null }
})
report.measurements.filterCondition = ghostMetrics
check('condition field/operator/value are ghost selects', ghostMetrics.selects.length === 3 && ghostMetrics.selects.every(s => s.bg === 'rgba(0, 0, 0, 0)' && s.borderTop === '0px' && Math.abs(s.h - 28) < 0.6) && ghostMetrics.fieldIconW === 16 && ghostMetrics.selects.some(s => s.hasStatusGlyph), ghostMetrics)
await page.locator('[data-matter-panel="filter"] button').filter({ hasText: '清除' }).click()
await page.waitForTimeout(400)
check('filter clear restores all rows', (await rowsCount(page)) === 15 && (await page.locator('[data-filter-button]').getAttribute('aria-label')) === '筛选', await rowsCount(page))
await page.locator('[data-matter-panel="filter"] [data-filter-add]').click()
await page.waitForTimeout(300)
const valueInput = page.locator('[data-matter-panel="filter"] input[aria-label="值"]')
await valueInput.waitFor({ state: 'visible', timeout: 5000 })
await valueInput.fill('装修')
await page.waitForTimeout(400)
const textSelectMetrics = await page.evaluate(() => {
  const condition = document.querySelector('[data-filter-condition]')
  const selects = Array.from(condition?.querySelectorAll('button[aria-haspopup="menu"]') ?? []).map(b => { const c = getComputedStyle(b); return { label: b.getAttribute('aria-label'), bg: c.backgroundColor, borderTop: c.borderTopWidth, h: Math.round(b.getBoundingClientRect().height * 100) / 100 } })
  const wrap = condition?.querySelector('input[aria-label="值"]')?.parentElement
  const c = wrap ? getComputedStyle(wrap) : null
  return { selects, inputBg: c?.backgroundColor ?? null, inputBorder: c?.borderTopWidth ?? null, inputH: wrap ? Math.round(wrap.getBoundingClientRect().height * 100) / 100 : null }
})
report.measurements.filterTextCondition = textSelectMetrics
check('text condition selects and input are ghost controls', textSelectMetrics.selects.length === 2 && textSelectMetrics.selects.every(s => s.bg === 'rgba(0, 0, 0, 0)' && s.borderTop === '0px' && Math.abs(s.h - 28) < 0.6) && textSelectMetrics.inputBg === 'rgba(0, 0, 0, 0)' && Math.abs(textSelectMetrics.inputH - 28) < 0.6, textSelectMetrics)
check('filter text condition filters rows', (await rowsCount(page)) === 2, await rowsCount(page))
await page.locator('[data-matter-panel="filter"] button').filter({ hasText: '清除' }).click()
await page.waitForTimeout(300)
await page.keyboard.press('Escape')
await page.waitForTimeout(200)

// 8. refresh
const beforeRefreshRows = await rowsCount(page)
await page.locator('[data-refresh-button]').click()
await page.waitForTimeout(700)
check('refresh keeps rows and clears busy', (await rowsCount(page)) === beforeRefreshRows && (await page.locator('[data-matter-view="list"]').getAttribute('aria-busy')) === 'false' && (await page.locator('[data-refresh-button]').isEnabled()), { beforeRefreshRows, after: await rowsCount(page) })

report.finishedAt = new Date().toISOString()
check('no console errors', report.consoleErrors.length === 0, report.consoleErrors)
check('no page errors', report.pageErrors.length === 0, report.pageErrors)
check('no failed requests', report.failedRequests.length === 0, report.failedRequests)
check('no external requests', report.externalRequests.length === 0, report.externalRequests)

const failed = report.checks.filter(c => !c.ok)
report.summary = { total: report.checks.length, passed: report.checks.length - failed.length, failed: failed.length }
writeFileSync(OUT + '/report.json', JSON.stringify(report, null, 2))
console.log('SUMMARY ' + JSON.stringify(report.summary))
if (failed.length > 0) console.log('FAILED_CHECKS ' + JSON.stringify(failed))
await browser.close()
process.exit(failed.length === 0 ? 0 : 1)
