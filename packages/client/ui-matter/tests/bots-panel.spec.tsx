// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { BotsPanel } from '../src/client/apply/views/BotsPanel.tsx'
import type { Bot, MatterBotsClient, Run } from '../src/client/contract/index.ts'
import { createMockBotsClient } from '../src/client/domain/index.ts'
import { byText, click, flush, mount } from './component-harness.tsx'

const t = createTranslator()

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function bot(id: string, name: string, extra: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    owner: 'user:owner',
    folder: id.toLowerCase(),
    preset: 'default',
    createdAt: Number(id.split('-')[1] ?? 0),
    updatedAt: 1,
    ...extra,
  }
}

function run(id: string, overrides: Partial<Run> = {}): Run {
  return {
    id,
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'succeeded',
    attempts: 1,
    maxAttempts: 2,
    evidence: [],
    createdAt: Number(id.split('-')[1] ?? 0),
    updatedAt: 1,
    ...overrides,
  }
}

function cssText(): string {
  return readFileSync(join(process.cwd(), 'packages/client/ui-matter/src/client/apply/views/bots-panel.module.css'), 'utf8')
}

describe('BotsPanel', () => {
  it('renders the loading skeleton statically before data arrives', () => {
    const html = renderToStaticMarkup(createElement(BotsPanel, { t }))
    expect(html).toContain('data-matter-bots-panel')
    expect(html).toContain(en['bots.title'])
    expect(html).toContain(en['state.loading'])
    expect(html).toContain(en['bots.refresh'])
  })

  it('lists bots, selects the first by default, and switches recent runs per bot', async () => {
    const client = createMockBotsClient({
      bots: [
        bot('BOT-1', '店员 Bot', { description: '负责拆解与跟进', folder: 'clerk' }),
        bot('BOT-2', '调研 Bot', { folder: 'research' }),
      ],
      runs: [
        run('RUN-1', { botId: 'BOT-1', itemId: 'ITM-10', status: 'succeeded', attempts: 2, evidence: [{ kind: 'session', label: '会话记录', value: 'matter-RUN-1-2' }] }),
        run('RUN-2', { botId: 'BOT-1', itemId: 'ITM-11', status: 'escalated', attempts: 2, escalationItemId: 'ITM-13' }),
        run('RUN-3', { botId: 'BOT-1', itemId: 'ITM-12', status: 'failed', attempts: 1, error: { code: 'worker/failed', message: 'boom' } }),
        run('RUN-4', { botId: 'BOT-1', itemId: 'ITM-14', status: 'running', attempts: 1 }),
        run('RUN-5', { botId: 'BOT-2', itemId: 'ITM-15', status: 'queued', attempts: 0, instructions: 'first task' }),
      ],
      now: () => 10,
    })
    const mounted = await mount(createElement(BotsPanel, { t, client }))
    await flush()
    await flush()
    const { container } = mounted
    expect(container.querySelector('[data-matter-bots-panel]')).not.toBeNull()
    expect(container.textContent).toContain('2 bots')
    expect(container.querySelectorAll('[data-bot-row]')).toHaveLength(2)
    expect(container.querySelector('[data-bot-row="BOT-1"]')?.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('[data-bot-row="BOT-1"]')?.textContent).toContain('负责拆解与跟进')
    expect(container.querySelector('[data-bot-row="BOT-1"]')?.textContent).toContain('clerk')
    expect(container.querySelector('[data-bot-row="BOT-2"]')?.textContent).not.toContain('负责拆解')
    expect(container.querySelectorAll('[data-run-row]')).toHaveLength(4)
    expect(container.querySelector('[data-run-row="RUN-4"]')?.getAttribute('data-run-status')).toBe('running')
    expect(container.querySelector('[data-run-row="RUN-4"]')?.textContent).toContain(en['bot_status.running'])
    expect(container.querySelector('[data-run-row="RUN-4"]')?.textContent).toContain('Attempt 1')
    expect(container.querySelector('[data-run-row="RUN-4"] [data-state]')?.getAttribute('data-state')).toBe('ongoing')
    expect(container.querySelector('[data-run-row="RUN-1"]')?.textContent).toContain(en['bots.run_evidence_count'].replace('{count}', '1'))
    expect(container.querySelector('[data-run-row="RUN-1"]')?.textContent).toContain('#10')
    expect(container.querySelector('[data-run-row="RUN-1"]')?.textContent).not.toContain('ITM-10')
    expect(container.querySelector('[data-run-row="RUN-2"]')?.textContent).toContain('Escalated to #13')
    expect(container.querySelector('[data-run-row="RUN-2"] [data-state]')?.getAttribute('data-state')).toBe('warning')
    expect(container.querySelector('[data-run-row="RUN-3"]')?.textContent).toContain('worker/failed: boom')
    expect(container.querySelector('[data-run-row="RUN-3"] [data-state]')?.getAttribute('data-state')).toBe('error')
    expect(container.querySelector('[data-run-row="RUN-1"] [data-state]')?.getAttribute('data-state')).toBe('done')

    await click(container.querySelector('[data-bot-row="BOT-2"]'))
    expect(container.querySelector('[data-bot-row="BOT-2"]')?.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelectorAll('[data-run-row]')).toHaveLength(1)
    const queuedRow = container.querySelector('[data-run-row="RUN-5"]')
    expect(queuedRow?.textContent).toContain(en['bot_status.queued'])
    expect(queuedRow?.textContent).toContain('first task')
    expect(queuedRow?.textContent).toContain('Attempt 1')
    expect(queuedRow?.querySelector('[data-state]')?.getAttribute('data-state')).toBe('idle')
    await mounted.unmount()
  })

  it('keeps an initially selected bot, handles fallbacks, and refreshes on demand', async () => {
    const base = createMockBotsClient({
      bots: [bot('BOT-1', '店员 Bot'), bot('BOT-2', '调研 Bot')],
      runs: [],
    })
    const listBots = vi.fn(async () => {
      const bots = await base.listBots()
      return bots.slice(0, bots.length === 2 ? 2 : 1)
    })
    const listRuns = vi.fn(base.listRuns.bind(base))
    const client: MatterBotsClient = {
      listBots,
      assign: base.assign.bind(base),
      dispatch: base.dispatch.bind(base),
      getRun: base.getRun.bind(base),
      listRuns,
      events: base.events.bind(base),
    }
    const mounted = await mount(createElement(BotsPanel, { t, client, initialSelectedBotId: 'BOT-2' }))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-bot-row="BOT-2"]')?.getAttribute('aria-selected')).toBe('true')
    expect(mounted.container.textContent).toContain(en['bots.runs_empty_title'])
    expect(listBots).toHaveBeenCalledTimes(1)
    expect(listRuns).toHaveBeenCalledWith({ limit: 50 })

    await click(byText(mounted.container, 'button', en['bots.refresh']))
    await flush()
    await flush()
    expect(listBots).toHaveBeenCalledTimes(2)
    expect(listRuns).toHaveBeenCalledTimes(2)
    await mounted.unmount()

    const fallbackSelection = await mount(createElement(BotsPanel, { t, client, initialSelectedBotId: 'BOT-404' }))
    await flush()
    await flush()
    expect(fallbackSelection.container.querySelector('[data-bot-row="BOT-1"]')?.getAttribute('aria-selected')).toBe('true')
    await fallbackSelection.unmount()
  })

  it('renders empty, succeeded-without-evidence, failed-without-error, escalated-without-id, and error states', async () => {
    const empty = await mount(createElement(BotsPanel, {
      t,
      client: createMockBotsClient({ bots: [], runs: [] }),
    }))
    await flush()
    await flush()
    expect(empty.container.textContent).toContain(en['bots.empty_title'])
    await empty.unmount()

    const explicit = createMockBotsClient({
      bots: [bot('BOT-1', '店员 Bot')],
      runs: [
        run('RUN-1', { status: 'succeeded', summary: 'summary only', evidence: [] }),
        run('RUN-2', { status: 'failed' }),
        run('RUN-3', { status: 'escalated' }),
        run('RUN-4', { status: 'queued', summary: 'queued summary' }),
      ],
    })
    const withRuns = await mount(createElement(BotsPanel, { t, client: explicit }))
    await flush()
    await flush()
    expect(withRuns.container.querySelector('[data-run-row="RUN-1"]')?.textContent).toContain('summary only')
    expect(withRuns.container.querySelector('[data-run-row="RUN-2"]')?.textContent).toContain(en['bot_status.failed'])
    expect(withRuns.container.querySelector('[data-run-row="RUN-3"]')?.textContent).toContain(en['bot_status.escalated'])
    expect(withRuns.container.querySelector('[data-run-row="RUN-4"]')?.textContent).toContain('queued summary')
    await withRuns.unmount()

    let attempts = 0
    const failing: MatterBotsClient = {
      listBots: vi.fn(async () => {
        attempts += 1
        if (attempts === 1) throw new Error('offline')
        return [bot('BOT-1', '店员 Bot')]
      }),
      listRuns: vi.fn(async () => ({ runs: [] })),
      assign: vi.fn(),
      dispatch: vi.fn(),
      getRun: vi.fn(),
      events: vi.fn(async () => ({ events: [] })),
    }
    const errorState = await mount(createElement(BotsPanel, { t, client: failing }))
    await flush()
    await flush()
    expect(errorState.container.textContent).toContain(en['bots.error_title'])
    await click(byText(errorState.container, 'button', en['state.retry']))
    await flush()
    await flush()
    expect(errorState.container.querySelector('[data-bot-row="BOT-1"]')).not.toBeNull()
    await errorState.unmount()
  })

  it('defines 390px stacked layout and coarse pointer targets in CSS', () => {
    const css = cssText()
    expect(css).toContain('grid-template-columns: 240px minmax(0, 1fr)')
    expect(css).toContain('@container matter-bots (max-width: 640px)')
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(css).toContain('@media (hover: hover)')
    expect(css).toContain('@media (pointer: coarse)')
    expect(css).not.toContain('data-theme')
    expect(css).not.toContain('http://')
  })
})
