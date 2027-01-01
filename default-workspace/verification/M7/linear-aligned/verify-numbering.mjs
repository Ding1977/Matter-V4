import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.HOME + '/.npm-global/lib/node_modules/playwright-core')
const url = readFileSync('.playwright-mcp/web-host/host-url.txt', 'utf8').trim()
const OUT = '.playwright-mcp/m7-numbering'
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

await page.goto(url, { waitUntil: 'load', timeout: 30000 })
await page.waitForTimeout(1400)
await openMatter()
await page.evaluate(() => { localStorage.removeItem('matter.views.v1') })
await page.reload({ waitUntil: 'load', timeout: 30000 })
await page.waitForTimeout(1200)
await openMatter()

// 1. list rows show #n, never ITM-n
const list = await page.evaluate(() => {
  const ids = Array.from(document.querySelectorAll('[data-matter-row] [data-row-id]')).map(el => el.textContent)
  const row12 = document.querySelector('[data-matter-row="ITM-12"]')
  return {
    rowCount: document.querySelectorAll('[data-matter-row]').length,
    ids,
    row12Text: row12?.textContent ?? '',
    row12Id: row12?.querySelector('[data-row-id]')?.textContent ?? '',
    rowsWithRawId: Array.from(document.querySelectorAll('[data-matter-row]')).filter(row => (row.querySelector('[data-row-id]')?.textContent ?? '').includes('ITM-')).length,
  }
})
report.observations.list = list
check('list has 14 seeded rows', list.rowCount === 14, list.rowCount)
check('every row number renders as #n', list.ids.length === 14 && list.ids.every(id => /^#\d+$/.test(id)), list.ids)
check('row ITM-12 shows #12', list.row12Id === '#12' && list.row12Text.includes('#12'), { row12Id: list.row12Id, row12Text: list.row12Text })
check('no row shows raw ITM-n number', list.rowsWithRawId === 0, list.rowsWithRawId)
await shot('01-list-light.png')

// 2. search recognizes #12, 12, ITM-12
const searchToggle = page.locator('[data-search-toggle]')
await searchToggle.click()
const searchInput = page.locator('[data-search-field] input')
await searchInput.waitFor({ state: 'visible', timeout: 8000 })
const searchResults = {}
for (const query of ['#12', '12', 'ITM-12']) {
  await searchInput.fill(query)
  await page.waitForTimeout(350)
  const rows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-matter-row]')).map(el => el.getAttribute('data-matter-row')))
  searchResults[query] = rows
  check('search ' + query + ' matches ITM-12', rows.length === 1 && rows[0] === 'ITM-12', rows)
}
report.observations.search = searchResults
await searchInput.fill('')
await page.waitForTimeout(350)
check('clearing search restores all rows', (await page.locator('[data-matter-row]').count()) === 14)
await page.keyboard.press('Escape')

// 3. filter id field normalizes #12 and echoes #12
await page.locator('[data-filter-button]').click()
await page.waitForSelector('[data-matter-panel="filter"]', { timeout: 8000 })
await page.locator('[data-filter-add]').click()
await page.waitForSelector('[data-filter-field="id"]', { timeout: 8000 })
await page.locator('[data-filter-field="id"]').click()
await page.waitForSelector('[data-filter-condition="0"] input', { timeout: 8000 })
const filterInput = page.locator('[data-filter-condition="0"] input')
await filterInput.fill('#12')
await page.waitForTimeout(500)
const filterState = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('[data-matter-row]')).map(el => el.getAttribute('data-matter-row'))
  const input = document.querySelector('[data-filter-condition="0"] input')
  return {
    rows,
    inputValue: input?.value ?? '',
    filterBadge: document.querySelector('[data-filter-button]')?.getAttribute('aria-label') ?? '',
  }
})
report.observations.filter = filterState
check('filter id=#12 narrows to ITM-12', filterState.rows.length === 1 && filterState.rows[0] === 'ITM-12', filterState)
check('filter value echoes #12', filterState.inputValue === '#12', filterState.inputValue)
await shot('02-filter-id.png')
await page.locator('[data-matter-panel="filter"] button').filter({ hasText: '清除' }).click()
await page.waitForTimeout(300)
check('clearing filter restores 14 rows', (await page.locator('[data-matter-row]').count()) === 14)
await page.keyboard.press('Escape')

// 4. detail page shows #12 in breadcrumb, meta, and chip while URL/data keep ITM-12
await page.locator('[data-matter-row="ITM-12"] [data-row-hit="ITM-12"]').click()
await page.waitForSelector('[data-matter-detail="document"]', { timeout: 20000 })
await page.waitForSelector('[data-matter-chip="id"]', { timeout: 20000 })
await page.waitForTimeout(500)
const detail = await page.evaluate(() => ({
  itemAttr: document.querySelector('[data-matter-detail="document"]')?.getAttribute('data-matter-item') ?? '',
  chipId: document.querySelector('[data-matter-chip="id"]')?.textContent ?? '',
  headerMeta: document.querySelector('[data-matter-detail-header] .meta')?.textContent
    ?? document.querySelector('[data-matter-detail-header]')?.textContent?.slice(0, 120) ?? '',
  breadcrumb: document.querySelector('[data-matter-detail-topbar] nav')?.textContent ?? '',
  crumbId: document.querySelector('[data-matter-detail-topbar] nav [class*="crumbId"]')?.textContent ?? '',
  search: window.location.search,
}))
report.observations.detail = detail
check('detail chip shows #12', detail.chipId.includes('#12') && !detail.chipId.includes('ITM-12'), detail.chipId)
check('detail meta shows #12', detail.headerMeta.includes('#12') && !detail.headerMeta.includes('ITM-12'), detail.headerMeta)
check('detail breadcrumb shows #12', detail.breadcrumb.includes('#12') && !detail.breadcrumb.includes('ITM-12'), { breadcrumb: detail.breadcrumb, crumbId: detail.crumbId })
check('detail URL and data attribute keep internal ITM-12', detail.itemAttr === 'ITM-12' && detail.search.includes('item=ITM-12'), { itemAttr: detail.itemAttr, search: detail.search })
await shot('03-detail.png')

report.consoleErrorCount = report.consoleErrors.length
report.pageErrorCount = report.pageErrors.length
check('console errors zero', report.consoleErrors.length === 0, report.consoleErrors)
check('page errors zero', report.pageErrors.length === 0, report.pageErrors)
writeFileSync(OUT + '/report.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify({ checks: report.checks, consoleErrors: report.consoleErrors, pageErrors: report.pageErrors, shots: report.shots }, null, 2))
await browser.close()
