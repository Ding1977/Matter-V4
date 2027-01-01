// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DocumentDetailPage } from '../src/client/apply/views/DocumentDetailPage.tsx'
import type {
  DocumentDetailClient,
  Item,
  MatterBotsClient,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../src/client/contract/index.ts'
import { createMockBotsClient, createMockItemClient, serializeDocumentBlocks } from '../src/client/domain/index.ts'
import { byText, click, flush, mount } from './component-harness.tsx'

vi.mock('../src/client/apply/views/BlockNoteSurface.tsx', async () => {
  const { MockBlockNoteSurface } = await import('./blocknote-mock.tsx')
  return { BlockNoteSurface: MockBlockNoteSurface }
})

const t = createTranslator()
const BASE = Date.UTC(2027, 0, 1, 10, 0, 0)

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'ITM-1',
    title: 'Matter V4',
    status: 'todo',
    rev: 1,
    createdAt: BASE,
    updatedAt: BASE,
    parentId: null,
    capabilities: ['document', 'assignment'],
    fields: {
      document: { blocks: serializeDocumentBlocks([]) },
      assignment: { assignee: 'BOT-1' },
    },
    ...overrides,
  }
}

function makeItemClient(items: readonly Item[], logs: { decisions: readonly Item[]; itemEvents: readonly StoredEvent[] }) {
  const base = createMockItemClient({ items })
  const events = vi.fn(async () => ({ events: logs.itemEvents }))
  const answer = vi.fn(async (decisionId: string, request: { readonly answer: string }) => {
    const current = logs.decisions.find(entry => entry.id === decisionId) ?? await base.get(decisionId)
    if (current === undefined) throw new Error(`decision ${decisionId} not found`)
    const fields = current.fields.decision ?? {}
    return {
      ...current,
      rev: current.rev + 1,
      fields: { ...current.fields, decision: { ...fields, state: 'answered', answer: request.answer } },
    }
  })
  const list = vi.fn(async (query?: Parameters<typeof base.list>[0]) => {
    if (query?.capability === 'decision') return { items: logs.decisions }
    return base.list(query)
  })
  const client: DocumentDetailClient = {
    get: vi.fn(base.get.bind(base)),
    list,
    create: base.create.bind(base),
    update: base.update.bind(base),
    attach: base.attach.bind(base),
    detach: base.detach.bind(base),
    setFields: vi.fn(base.setFields.bind(base)),
    derive: base.derive.bind(base),
    capabilities: vi.fn(base.capabilities.bind(base)),
    answer,
    events,
  }
  return { client, base, events, answer, list }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('DocumentDetailPage bots integration', () => {
  it('fetches get, decisions, item events, listBots, listRuns, and bots events in parallel and renders the activity tab', async () => {
    const initialRun: Run = {
      id: 'RUN-7',
      itemId: 'ITM-1',
      botId: 'BOT-1',
      status: 'succeeded',
      attempts: 2,
      maxAttempts: 2,
      sessionId: 'matter-RUN-7-2',
      summary: 'done',
      evidence: [{ kind: 'session', label: '会话记录', value: 'matter-RUN-7-2' }],
      createdAt: BASE,
      updatedAt: BASE,
    }
    const { client, events } = makeItemClient([makeItem()], { decisions: [], itemEvents: [] })
    const itemsClient = createMockItemClient({ items: [makeItem()] })
    const botsClient = createMockBotsClient({ items: itemsClient, runs: [initialRun], now: () => BASE })
    const listBots = vi.spyOn(botsClient, 'listBots')
    const listRuns = vi.spyOn(botsClient, 'listRuns')
    const botsEvents = vi.spyOn(botsClient, 'events')
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client,
      botsClient,
      itemId: 'ITM-1',
    }))
    await flush()
    await flush()
    expect(events).toHaveBeenCalledWith({ itemId: 'ITM-1', limit: 50 })
    expect(listBots).toHaveBeenCalledTimes(1)
    expect(listRuns).toHaveBeenCalledWith({ itemId: 'ITM-1' })
    expect(botsEvents).toHaveBeenCalledWith({ itemId: 'ITM-1' })
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
    const panel = mounted.container.querySelector('[data-matter-aside-panel="timeline"]')
    expect(panel?.textContent).toContain('店员 Bot')
    expect(panel?.textContent).toContain('Attempt 2/2')
    expect(panel?.textContent).toContain('Latest: RUN-7')
    expect(panel?.textContent).toContain('Session matter-RUN-7-2')
    expect(panel?.textContent).toContain('Wrote back 1 evidence items')
    await mounted.unmount()
  })

  it('assigns from the activity tab, refreshes item events, dispatches, polls to done, and refreshes decisions', async () => {
    vi.useFakeTimers()
    const logs = {
      decisions: [] as readonly Item[],
      itemEvents: [] as readonly StoredEvent[],
    }
    const items = [makeItem({ capabilities: ['document'], fields: { document: { blocks: serializeDocumentBlocks([]) } } })]
    const { client, events } = makeItemClient(items, logs)
    const sharedItems = createMockItemClient({ items })
    const botsClient = createMockBotsClient({ items: sharedItems, now: () => 500 })
    const assignSpy = vi.spyOn(botsClient, 'assign')
    const dispatchSpy = vi.spyOn(botsClient, 'dispatch')
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client,
      botsClient,
      itemId: 'ITM-1',
    }))
    await advance(0)
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
    expect(mounted.container.querySelector('[data-assignee-chip]')?.textContent).toContain(en['execution.unassigned'])
    expect(mounted.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(true)

    logs.itemEvents = [{
      seq: 1,
      kind: 'item/updated',
      itemId: 'ITM-1',
      payload: {
        at: BASE,
        actor: 'user:owner',
        changed: ['fields.assignment'],
        item: { status: 'todo', fields: { assignment: { assignee: 'BOT-1' } } },
      },
    }] as unknown as StoredEvent[]
    await click(mounted.container.querySelector('[data-assignee-chip]'))
    await advance(0)
    await click(document.querySelector('[data-bot-option="BOT-1"]'))
    await advance(0)
    expect(assignSpy).toHaveBeenCalledWith('ITM-1', { botId: 'BOT-1' })
    expect(mounted.container.querySelector('[data-assignee-chip]')?.textContent).toContain('店员 Bot')
    expect(mounted.container.querySelector('[data-timeline-entry="item:item/updated"]')?.textContent)
      .toContain('Assigned to 店员 Bot')
    expect(mounted.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(false)

    logs.decisions = [{
      id: 'ITM-2',
      title: '升级：Matter V4',
      status: 'todo',
      rev: 1,
      createdAt: BASE,
      updatedAt: BASE,
      parentId: null,
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'decision',
          state: 'open',
          prompt: '执行失败',
          options: ['retry', 'cancel'],
          recommended: 'retry',
        },
      },
    }] as Item[]

    await click(mounted.container.querySelector('[data-execution-dispatch]'))
    await advance(0)
    expect(dispatchSpy).toHaveBeenCalledWith('ITM-1')
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('queued')
    expect(mounted.container.querySelector('[data-timeline-entry="run:run/queued"]')).not.toBeNull()

    await botsClient.advanceRun('RUN-1')
    await advance(1000)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('running')
    expect(mounted.container.querySelector('[data-timeline-entry="run:run/started"]')?.textContent)
      .toContain('Attempt 1 · session matter-RUN-1-1')

    await botsClient.advanceRun('RUN-1')
    await advance(1000)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('succeeded')
    expect(mounted.container.querySelector('h1')?.textContent).toBe('Matter V4')
    expect(mounted.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    expect(events).toHaveBeenCalled()
    expect(mounted.container.querySelector('[data-timeline-entry="run:run/succeeded"]')?.textContent)
      .toContain('Attempt 1 succeeded · 1 evidence')
    expect(mounted.container.querySelector('[data-matter-chip="decision"]')?.textContent).toContain('Decisions 1 open')

    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_decision']))
    const decisionCard = mounted.container.querySelector('[data-decision-card="ITM-2"]')
    expect(decisionCard).not.toBeNull()
    await click(byText(decisionCard, 'button', en['decision.submit']))
    await advance(0)
    expect(mounted.container.querySelector('[data-decision-card="ITM-2"]')?.getAttribute('data-decision-state')).toBe('answered')
    expect(mounted.container.querySelector('[data-matter-chip="decision"]')?.textContent).toContain('Decisions 0 open')
    await mounted.unmount()
  })

  it('creates a same-origin bots client when embedded with a remote Item client', async () => {
    const { client } = makeItemClient([makeItem()], { decisions: [], itemEvents: [] })
    const remoteLike = { ...client, subscribeEvents: vi.fn(async () => undefined) } as DocumentDetailClient
    const requestedPaths: string[] = []
    const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      requestedPaths.push(url)
      const body = JSON.parse(String(init?.body)) as { readonly method?: string; readonly rpcId?: string }
      const method = body.method ?? ''
      const value = method.endsWith('listBots')
        ? []
        : method.endsWith('listRuns')
          ? { runs: [] }
          : { events: [] }
      return new Response(JSON.stringify({
        type: 'server-response',
        rpcId: body.rpcId,
        result: { ok: true, value },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      const mounted = await mount(createElement(DocumentDetailPage, {
        t,
        client: remoteLike,
        itemId: 'ITM-1',
      }))
      await flush()
      await flush()
      expect(requestedPaths.some(url => url.includes('/api/matterBots/listBots'))).toBe(true)
      expect(requestedPaths.some(url => url.includes('/api/matterBots/listRuns'))).toBe(true)
      expect(requestedPaths.some(url => url.includes('/api/matterBots/events'))).toBe(true)
      await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
      expect(mounted.container.querySelector('[data-assignee-chip]')?.hasAttribute('disabled')).toBe(false)
      await mounted.unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the page usable when bot list, run, and event loads fail', async () => {
    const { client } = makeItemClient([makeItem()], { decisions: [], itemEvents: [] })
    const failingBots: MatterBotsClient = {
      listBots: vi.fn(async () => { throw new Error('bots down') }),
      listRuns: vi.fn(async () => { throw new Error('runs down') }),
      events: vi.fn(async () => { throw new Error('events down') }),
      assign: vi.fn(),
      dispatch: vi.fn(),
      getRun: vi.fn(),
    }
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client,
      botsClient: failingBots,
      itemId: 'ITM-1',
    }))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
    expect(mounted.container.querySelector('[data-execution-bots-error]')?.textContent).toBe(en['execution.bots_error'])
    await mounted.unmount()
  })
})
