import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.HOME + '/.npm-global/lib/node_modules/playwright-core')
const url = readFileSync('.playwright-mcp/web-host/host-url.txt', 'utf8').trim()
const OUT = '.playwright-mcp/m7-linear2'
mkdirSync(OUT, { recursive: true })
const report = {
  startedAt: new Date().toISOString(),
  url: url.replace(/token=.*/, 'token=<redacted>'),
  checks: [],
  shots: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  externalRequests: [],
  observations: {},
}
function check(name, ok, detail) {
  report.checks.push({ name, ok: Boolean(ok), detail })
  if (!ok) console.log('FAIL ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.on('console', m => { if (m.type() === 'error') report.consoleErrors.push(m.text()) })
page.on('pageerror', e => report.pageErrors.push(e.message))
page.on('requestfailed', r => report.failedRequests.push({ url: r.url().replace(/token=[^&]+/, 'token=<redacted>'), reason: r.failure()?.errorText }))
page.on('request', r => {
  try {
    const host = new URL(r.url()).hostname
    if (host !== '127.0.0.1' && host !== 'localhost') report.externalRequests.push(r.url())
  } catch {}
})
async function dismiss() {
  for (let i = 0; i < 8; i++) {
    const cont = page.getByRole('button', { name: '继续', exact: true })
    if (await cont.count()) { await cont.first().click().catch(() => {}); await page.waitForTimeout(400); continue }
    const close = page.locator('[role="dialog"] button[aria-label="关闭"]')
    if (await close.count()) { await close.first().click().catch(() => {}); await page.waitForTimeout(400); continue }
    if (await page.locator('[role="dialog"]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); continue }
    break
  }
}
async function openMatter() {
  await dismiss()
  const matter = page.getByText('Matter', { exact: true }).first()
  await matter.waitFor({ state: 'visible', timeout: 20000 })
  await matter.click()
  await page.waitForSelector('[data-matter-main="items"]', { timeout: 20000 })
  await page.waitForSelector('[data-matter-row]', { timeout: 20000 })
  await page.waitForTimeout(500)
  await page.waitForFunction(() => !(document.body.innerText || '').includes('无法创建默认工作区'), null, { timeout: 12000 }).catch(() => {})
}
async function shot(name) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  await page.waitForTimeout(150)
  await page.screenshot({ path: OUT + '/' + name })
  report.shots.push(name)
}
function inspect(svg) {
  if (!svg) return null
  return {
    fill: svg.getAttribute('fill'),
    style: svg.getAttribute('style'),
    viewBox: svg.getAttribute('viewBox'),
    paths: Array.from(svg.querySelectorAll('path')).map(p => p.getAttribute('d')),
    rects: Array.from(svg.querySelectorAll('rect')).map(r => ({
      x: r.getAttribute('x'), y: r.getAttribute('y'), w: r.getAttribute('width'), h: r.getAttribute('height'),
      rx: r.getAttribute('rx'), fillOpacity: r.getAttribute('fill-opacity'), opacity: r.getAttribute('opacity'),
    })),
  }
}

await page.goto(url, { waitUntil: 'load', timeout: 30000 })
await page.waitForTimeout(1400)
await openMatter()
await page.evaluate(() => { localStorage.removeItem('matter.views.v1') })
await page.reload({ waitUntil: 'load', timeout: 30000 })
await page.waitForTimeout(1200)
await openMatter()

// 1. list glyphs: five levels, monochrome currentColor, v3 shapes
const levelOfRow = { urgent: 'ITM-1', high: 'ITM-2', medium: 'ITM-4', low: 'ITM-7', none: 'ITM-5' }
const glyphs = {}
for (const [level, id] of Object.entries(levelOfRow)) {
  glyphs[level] = await page.evaluate(({ id, level }) => {
    const svg = document.querySelector(`[data-matter-row="${id}"] svg[data-priority-glyph="${level}"]`)
    if (!svg) return null
    return {
      fill: svg.getAttribute('fill'),
      style: svg.getAttribute('style'),
      viewBox: svg.getAttribute('viewBox'),
      paths: Array.from(svg.querySelectorAll('path')).map(p => p.getAttribute('d')),
      rects: Array.from(svg.querySelectorAll('rect')).map(r => ({
        x: r.getAttribute('x'), y: r.getAttribute('y'), w: r.getAttribute('width'), h: r.getAttribute('height'),
        rx: r.getAttribute('rx'), fillOpacity: r.getAttribute('fill-opacity'), opacity: r.getAttribute('opacity'),
      })),
    }
  }, { id, level })
}
report.observations.glyphs = glyphs
const expectedUrgent = 'M3 1C1.91067 1 1 1.91067 1 3V13C1 14.0893 1.91067 15 3 15H13C14.0893 15 15 14.0893 15 13V3C15 1.91067 14.0893 1 13 1H3ZM7 4L9 4L8.75391 8.99836H7.25L7 4ZM9 11C9 11.5523 8.55228 12 8 12C7.44772 12 7 11.5523 7 11C7 10.4477 7.44772 10 8 10C8.55228 10 9 10.4477 9 11Z'
check('all five priority levels have glyphs in list', Object.values(glyphs).every(Boolean), Object.keys(glyphs))
check('every glyph uses fill=currentColor with no inline color', Object.values(glyphs).every(g => g?.fill === 'currentColor' && g?.style === null), Object.fromEntries(Object.entries(glyphs).map(([k, g]) => [k, { fill: g?.fill, style: g?.style }])))
check('every glyph uses 16x16 viewBox', Object.values(glyphs).every(g => g?.viewBox === '0 0 16 16'))
check('urgent is boxed exclamation path', glyphs.urgent?.paths?.length === 1 && glyphs.urgent.paths[0] === expectedUrgent && glyphs.urgent.rects.length === 0, glyphs.urgent)
const opacities = g => g?.rects?.map(r => Number(r.fillOpacity ?? r.opacity))
check('high lights all three bars (1,1,1)', JSON.stringify(opacities(glyphs.high)) === JSON.stringify([1, 1, 1]), glyphs.high)
check('medium dims shortest bar (1,1,0.4)', JSON.stringify(opacities(glyphs.medium)) === JSON.stringify([1, 1, 0.4]), glyphs.medium)
check('low dims first two bars (1,0.4,0.4)', JSON.stringify(opacities(glyphs.low)) === JSON.stringify([1, 0.4, 0.4]), glyphs.low)
check('none draws three 0.9 dashes', glyphs.none?.rects?.length === 3 && glyphs.none.rects.every(r => r.opacity === '0.9' && r.h === '1.5' && r.fillOpacity === null), glyphs.none)
const barGeometry = JSON.stringify(glyphs.high?.rects?.map(r => [r.x, r.y, r.w, r.h, r.rx]))
check('bars match v3 geometry', barGeometry === JSON.stringify([['1.5', '8', '3', '6', '1'], ['6.5', '5', '3', '9', '1'], ['11.5', '2', '3', '12', '1']]), glyphs.high?.rects)
await shot('17-priority-list.png')

// 2. filter priority value menu: five monochrome glyphs, v3 shapes
await page.locator('[data-filter-button]').click()
await page.waitForSelector('[data-matter-panel="filter"]', { timeout: 8000 })
await page.locator('[data-filter-add]').click()
await page.waitForSelector('[data-filter-field="priority.level"]', { timeout: 8000 })
await page.locator('[data-filter-field="priority.level"]').click()
await page.waitForSelector('[data-filter-value="urgent"]', { timeout: 8000 })
await page.waitForTimeout(200)
const menu = await page.evaluate(() => {
  const list = document.querySelector('[data-filter-value-list]') ?? document.querySelector('[role="listbox"]')
  const values = Array.from(document.querySelectorAll('[data-filter-value]')).map(el => {
    const svg = el.querySelector('svg[data-priority-glyph]')
    return {
      value: el.getAttribute('data-filter-value'),
      text: el.textContent,
      glyph: svg?.getAttribute('data-priority-glyph') ?? null,
      fill: svg?.getAttribute('fill') ?? null,
      style: svg?.getAttribute('style') ?? null,
      bars: Array.from(svg?.querySelectorAll('rect') ?? []).map(r => Number(r.getAttribute('fill-opacity') ?? r.getAttribute('opacity'))),
      paths: svg?.querySelectorAll('path').length ?? 0,
    }
  })
  return { hasList: Boolean(list), values }
})
report.observations.filterMenu = menu
check('priority value menu shows five values', menu.values.map(v => v.value).join(',') === 'none,low,medium,high,urgent', menu.values)
check('priority value menu labels are 无/低/中/高/紧急', menu.values.map(v => v.text).join(',') === '无,低,中,高,紧急', menu.values.map(v => v.text))
check('priority value menu glyphs are monochrome currentColor', menu.values.every(v => v.glyph === v.value && v.fill === 'currentColor' && v.style === null), menu.values)
check('priority value menu glyph shapes match levels', JSON.stringify(menu.values.map(v => v.paths === 1 ? 'path' : v.bars)) === JSON.stringify([[0.9, 0.9, 0.9], [1, 0.4, 0.4], [1, 1, 0.4], [1, 1, 1], 'path']), menu.values)
await shot('18-priority-filter-values.png')

report.consoleErrorCount = report.consoleErrors.length
report.pageErrorCount = report.pageErrors.length
check('console errors zero', report.consoleErrors.length === 0, report.consoleErrors)
check('page errors zero', report.pageErrors.length === 0, report.pageErrors)
writeFileSync(OUT + '/wp7-report.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify({ checks: report.checks, consoleErrors: report.consoleErrors, pageErrors: report.pageErrors, shots: report.shots }, null, 2))
await browser.close()
