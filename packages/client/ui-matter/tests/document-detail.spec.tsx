// @vitest-environment jsdom
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DetailAside } from '../src/client/apply/views/DetailAside.tsx'
import { DocumentBody } from '../src/client/apply/views/DocumentBody.tsx'
import { DocumentDetailPage } from '../src/client/apply/views/DocumentDetailPage.tsx'
import { EmbeddedItemView } from '../src/client/apply/views/EmbeddedItemView.tsx'
import { EvidencePanel } from '../src/client/apply/views/EvidencePanel.tsx'
import type { CapabilityDescriptor, DocumentBlock, Item } from '../src/client/contract/index.ts'
import { createMockItemClient, serializeDocumentBlocks, type DecisionCard as DecisionCardModel } from '../src/client/domain/index.ts'
import { byText, click, flush, mount, pressKey, type } from './component-harness.tsx'

vi.mock('../src/client/apply/views/BlockNoteSurface.tsx', async () => {
  const { MockBlockNoteSurface } = await import('./blocknote-mock.tsx')
  return { BlockNoteSurface: MockBlockNoteSurface }
})

const t = createTranslator()

afterEach(() => {
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

const CAPABILITIES: readonly CapabilityDescriptor[] = [
  { id: 'document', label: 'Document', fields: { blocks: { type: 'string' } }, version: 1 },
  { id: 'acceptance', label: 'Acceptance', fields: { criteria: { type: 'string[]' } }, version: 1 },
  {
    id: 'decision',
    label: 'Decision',
    fields: {
      kind: { type: 'enum', enum: ['decision', 'question', 'approval'], default: 'decision' },
      state: { type: 'enum', enum: ['open', 'answered'], default: 'open' },
      prompt: { type: 'string' },
      options: { type: 'string[]' },
      recommended: { type: 'string' },
      answer: { type: 'string' },
      sessionId: { type: 'string' },
    },
    version: 1,
  },
  { id: 'phase', label: 'Phase', fields: { name: { type: 'string' } }, version: 1 },
]

const INITIAL_BLOCKS: readonly DocumentBlock[] = [
  { id: 'b1', type: 'paragraph', content: [{ type: 'text', text: '正文', styles: {} }] },
]

function makeDocItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'ITM-20',
    title: '远程契约迁移说明',
    status: 'in_progress',
    rev: 1,
    createdAt: Date.UTC(2026, 11, 30, 0, 0, 0),
    updatedAt: Date.UTC(2026, 11, 31, 14, 20, 0),
    parentId: null,
    capabilities: ['document', 'acceptance'],
    fields: {
      document: { blocks: serializeDocumentBlocks(INITIAL_BLOCKS) },
      acceptance: { criteria: ['三条准则', '全链路可重放'] },
    },
    ...overrides,
  }
}

function decisionItem(id: string, title: string, parentId: string | null, fields: Record<string, unknown>): Item {
  return {
    id,
    title,
    status: 'todo',
    rev: 1,
    createdAt: Date.UTC(2026, 11, 30, 0, 0, 0),
    updatedAt: Date.UTC(2026, 11, 30, 0, 0, 0),
    parentId,
    capabilities: ['decision'],
    fields: { decision: fields },
  }
}

const DECISIONS: readonly Item[] = [
  decisionItem('DEC-1', '是否采用方案 B？', 'ITM-20', {
    kind: 'decision',
    state: 'open',
    prompt: '方案 B 以服务端为准',
    options: ['方案 A', '方案 B'],
    recommended: '方案 B',
  }),
  decisionItem('DEC-2', '其他项目的审批', null, {
    kind: 'approval',
    state: 'open',
    options: ['approve', 'reject'],
    recommended: 'approve',
  }),
  decisionItem('DEC-3', '开放问题', 'ITM-20', {
    kind: 'question',
    state: 'open',
  }),
]

const CHILD_ITEM: Item = {
  id: 'ITM-12',
  title: '接入远程契约的 SSE 重放',
  status: 'in_progress',
  rev: 1,
  createdAt: Date.UTC(2026, 11, 29, 0, 0, 0),
  updatedAt: Date.UTC(2026, 11, 30, 0, 0, 0),
  parentId: 'ITM-20',
  capabilities: ['phase'],
  fields: { phase: { name: 'M3a' } },
}

function makeClient(items: readonly Item[] = [makeDocItem(), ...DECISIONS, CHILD_ITEM]) {
  const base = createMockItemClient({ items, capabilities: CAPABILITIES })
  return {
    get: vi.fn(base.get.bind(base)),
    list: vi.fn(base.list.bind(base)),
    create: base.create.bind(base),
    update: base.update.bind(base),
    attach: base.attach.bind(base),
    detach: base.detach.bind(base),
    setFields: vi.fn(base.setFields.bind(base)),
    derive: base.derive.bind(base),
    capabilities: vi.fn(base.capabilities.bind(base)),
    answer: vi.fn(async (itemId: string, request: { readonly answer: string }) =>
      base.setFields(itemId, 'decision', { values: { answer: request.answer, state: 'answered' }, actor: 'user:local' })),
    events: vi.fn(async () => ({ events: [] })),
  }
}

async function sleep(ms: number): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

describe('DocumentDetailPage', () => {
  it('renders the loading skeleton statically before data arrives', () => {
    const client = makeClient()
    const html = renderToStaticMarkup(createElement(DocumentDetailPage, { t, client, itemId: 'ITM-20' }))
    expect(html).toContain('data-matter-detail="loading"')
    expect(html).toContain(en['state.loading'])
  })

  it('loads the document header, chips, body, and aside tabs', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client,
      itemId: 'ITM-20',
      width: 'standard',
    }))
    await flush()
    await flush()
    const { container } = mounted
    expect(container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    expect(container.querySelector('[data-matter-item="ITM-20"]')).not.toBeNull()
    expect(container.querySelector('[data-matter-detail-column]')?.getAttribute('data-width')).toBe('standard')
    expect(container.querySelector('h1')?.textContent).toBe('远程契约迁移说明')
    expect(container.querySelector('[data-matter-detail-header]')?.textContent).toContain('#20 · Updated 12-31 14:20')
    expect(container.querySelector('[data-matter-detail-header]')?.textContent).not.toContain('ITM-20')
    expect(container.textContent).toContain(en['status.in_progress'])
    expect(container.querySelector('[data-matter-chip="id"]')?.textContent).toContain('#20')
    expect(container.querySelector('nav')?.textContent).toContain('#20')
    expect(container.querySelector('[data-matter-chip="acceptance"]')?.textContent).toContain('Acceptance 0/2')
    expect(container.querySelector('[data-matter-chip="decision"]')?.textContent).toContain('Decisions 2 open')
    expect(container.querySelector('nav')?.getAttribute('aria-label')).toBe(en['detail.breadcrumb_label'])
    expect(container.querySelector('button[aria-label="Back to list"]')?.textContent).toContain(en['detail.back'])
    expect(container.querySelector('button[aria-label="Refresh"]')).not.toBeNull()
    expect(container.querySelector('button[aria-label="More actions"]')).not.toBeNull()
    expect(container.querySelector('[data-mock-blocknote]')?.getAttribute('data-block-count')).toBe('1')

    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map(tab => tab.textContent)
    expect(tabs).toEqual([
      en['detail.tab_acceptance'],
      en['detail.tab_evidence'],
      en['detail.tab_decision'],
      en['detail.tab_timeline'],
    ])
    expect(container.querySelector('[data-matter-aside-panel="acceptance"]')).not.toBeNull()
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)

    await click(container.querySelector('input[type="checkbox"]'))
    expect(container.querySelector('[data-matter-chip="acceptance"]')?.textContent).toContain('Acceptance 1/2')

    await click(byText(container, '[role="tab"]', en['detail.tab_evidence']))
    expect(container.querySelector('[data-matter-tab="evidence"]')?.textContent).toContain(en['evidence.empty'])

    await click(byText(container, '[role="tab"]', en['detail.tab_decision']))
    expect(container.querySelectorAll('[data-decision-card]')).toHaveLength(2)
    expect(container.querySelector('[data-decision-card="DEC-1"]')).not.toBeNull()
    expect(container.querySelector('[data-decision-card="DEC-2"]')).toBeNull()
    expect(container.querySelector('[data-decision-card="DEC-3"]')).not.toBeNull()

    const firstCard = container.querySelector('[data-decision-card="DEC-1"]')
    expect(firstCard?.querySelector('[aria-pressed="true"]')?.textContent).toContain('方案 B')
    await click(byText(firstCard, 'button', en['decision.submit']))
    await flush()
    expect(client.answer).toHaveBeenCalledWith('DEC-1', { answer: '方案 B' })
    expect(container.querySelector('[data-decision-card="DEC-1"]')?.getAttribute('data-decision-state')).toBe('answered')
    expect(container.querySelector('[data-decision-card="DEC-1"]')?.textContent).toContain('Answer: 方案 B')
    expect(container.querySelector('[data-matter-chip="decision"]')?.textContent).toContain('Decisions 1 open')
    await mounted.unmount()
  })

  it('navigates aside tabs with arrow, Home, and End keys', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(DocumentDetailPage, { t, client, itemId: 'ITM-20' }))
    await flush()
    await flush()
    const { container } = mounted
    const selectedTab = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent
    const acceptance = byText<HTMLButtonElement>(container, '[role="tab"]', en['detail.tab_acceptance'])
    if (acceptance === undefined) throw new Error('tab missing')
    await pressKey(acceptance, 'ArrowRight')
    expect(selectedTab()).toBe(en['detail.tab_evidence'])
    const evidence = byText<HTMLButtonElement>(container, '[role="tab"]', en['detail.tab_evidence'])
    if (evidence === undefined) throw new Error('tab missing')
    await pressKey(evidence, 'End')
    expect(selectedTab()).toBe(en['detail.tab_timeline'])
    const timeline = byText<HTMLButtonElement>(container, '[role="tab"]', en['detail.tab_timeline'])
    if (timeline === undefined) throw new Error('tab missing')
    await pressKey(timeline, 'ArrowRight')
    expect(selectedTab()).toBe(en['detail.tab_acceptance'])
    const acceptanceAgain = byText<HTMLButtonElement>(container, '[role="tab"]', en['detail.tab_acceptance'])
    if (acceptanceAgain === undefined) throw new Error('tab missing')
    await pressKey(acceptanceAgain, 'Home')
    expect(selectedTab()).toBe(en['detail.tab_acceptance'])
    await pressKey(acceptanceAgain, 'ArrowLeft')
    expect(selectedTab()).toBe(en['detail.tab_timeline'])
    await mounted.unmount()
  })

  it('passes session events into the evidence tab', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client,
      itemId: 'ITM-20',
      sessionEvents: [
        { type: 'deliverables/presented', seq: 1, time: 10, data: { files: [{ path: 'out/report.md', description: '最终报告' }] } },
        { type: 'workspace/changes', seq: 2, time: 11, data: { files: [{ path: 'src/a.ts', display: 'a.ts', added: 7, deleted: 2 }] } },
      ],
    }))
    await flush()
    await flush()
    const { container } = mounted
    await click(byText(container, '[role="tab"]', en['detail.tab_evidence']))
    const panel = container.querySelector('[data-matter-tab="evidence"]')
    expect(panel?.querySelector('[data-evidence-presented="out/report.md"]')?.textContent).toContain('最终报告')
    expect(panel?.querySelector('[data-evidence-change="src/a.ts"]')?.textContent).toContain('+7 / -2')
    await mounted.unmount()
  })

  it('renders the error state and recovers on Retry', async () => {
    const client = makeClient()
    client.get.mockRejectedValueOnce(new Error('boom'))
    const mounted = await mount(createElement(DocumentDetailPage, { t, client, itemId: 'ITM-20' }))
    await flush()
    expect(mounted.container.querySelector('[data-matter-detail="error"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['detail.load_error_title'])
    await click(byText(mounted.container, 'button', en['state.retry']))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await mounted.unmount()
  })

  it('shows the missing state for an unknown or absent item and navigates back', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(DocumentDetailPage, { t, client, itemId: 'NOPE' }))
    await flush()
    expect(mounted.container.querySelector('[data-matter-detail="missing"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['detail.not_found_title'])
    await click(byText(mounted.container, 'button', en['detail.back_action']))
    expect(window.location.pathname).toBe('/items')
    await mounted.unmount()

    window.history.replaceState(null, '', '/')
    const second = makeClient()
    const missingRoute = await mount(createElement(DocumentDetailPage, { t, client: second }))
    await flush()
    expect(missingRoute.container.querySelector('[data-matter-detail="missing"]')).not.toBeNull()
    expect(second.get).not.toHaveBeenCalled()
    await missingRoute.unmount()
  })

  it('resolves the item id from params, route params, path, and query string', async () => {
    const fromParams = makeClient()
    const paramsMount = await mount(createElement(DocumentDetailPage, { t, client: fromParams, params: { id: 'ITM-20' } }))
    await flush()
    await flush()
    expect(paramsMount.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await paramsMount.unmount()

    const fromRoute = makeClient()
    const routeMount = await mount(createElement(DocumentDetailPage, { t, client: fromRoute, route: { params: { id: 'ITM-20' } } }))
    await flush()
    await flush()
    expect(routeMount.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await routeMount.unmount()

    window.history.replaceState(null, '', '/items/ITM-20')
    const fromPath = makeClient()
    const pathMount = await mount(createElement(DocumentDetailPage, { t, client: fromPath }))
    await flush()
    await flush()
    expect(pathMount.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await pathMount.unmount()

    window.history.replaceState(null, '', '/?item=ITM-20')
    const fromQuery = makeClient()
    const queryMount = await mount(createElement(DocumentDetailPage, { t, client: fromQuery }))
    await flush()
    await flush()
    expect(queryMount.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await queryMount.unmount()

    window.history.replaceState(null, '', '/?doc=ITM-20')
    const fromDocQuery = makeClient()
    const docQueryMount = await mount(createElement(DocumentDetailPage, { t, client: fromDocQuery }))
    await flush()
    await flush()
    expect(docQueryMount.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    await docQueryMount.unmount()
  })

  it('refreshes, opens the more menu, and respects navigation overrides', async () => {
    const client = makeClient()
    const onBack = vi.fn()
    const onRefresh = vi.fn()
    const mounted = await mount(createElement(DocumentDetailPage, { t, client, itemId: 'ITM-20', onBack, onRefresh }))
    await flush()
    await flush()
    await click(mounted.container.querySelector('button[aria-label="Refresh"]'))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(client.get).toHaveBeenCalledTimes(1)
    await click(mounted.container.querySelector('button[aria-label="Back to list"]'))
    expect(onBack).toHaveBeenCalledTimes(1)

    await click(mounted.container.querySelector('button[aria-label="More actions"]'))
    const menuItem = byText(document.body, '[role="menuitem"]', en['detail.refresh'])
    await click(menuItem)
    expect(onRefresh).toHaveBeenCalledTimes(2)
    await click(mounted.container.querySelector('button[aria-label="More actions"]'))
    await click(byText(document.body, '[role="menuitem"]', en['detail.back_action']))
    expect(onBack).toHaveBeenCalledTimes(2)
    await mounted.unmount()

    const refreshClient = makeClient()
    const refreshMount = await mount(createElement(DocumentDetailPage, { t, client: refreshClient, itemId: 'ITM-20' }))
    await flush()
    await flush()
    await click(refreshMount.container.querySelector('button[aria-label="Refresh"]'))
    await flush()
    await flush()
    expect(refreshClient.get).toHaveBeenCalledTimes(2)
    await refreshMount.unmount()
  })

  it('handles decision answer failures inside the decision panel', async () => {
    const client = makeClient()
    client.answer.mockRejectedValueOnce(new Error('rejected'))
    const mounted = await mount(createElement(DocumentDetailPage, { t, client, itemId: 'ITM-20' }))
    await flush()
    await flush()
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_decision']))
    const card = mounted.container.querySelector('[data-decision-card="DEC-1"]')
    await click(byText(card, 'button', en['decision.submit']))
    await flush()
    expect(card?.textContent).toContain(en['decision.error'])
    expect(card?.getAttribute('data-decision-state')).toBe('open')
    await mounted.unmount()
  })
})

describe('DocumentBody', () => {
  const bodyElement = (client: ReturnType<typeof makeClient>, item: Item, extra: Record<string, unknown> = {}) =>
    createElement(DocumentBody, {
      t,
      item,
      client,
      onReload: vi.fn(),
      autosaveDelayMs: 5,
      ...extra,
    })

  it('debounces edits into setFields and shows save status', async () => {
    vi.useFakeTimers()
    try {
      const client = makeClient()
      const item = makeDocItem()
      const onItemSaved = vi.fn()
      const mounted = await mount(bodyElement(client, item, { onItemSaved }))
      const { container } = mounted
      expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('idle')
      expect(container.querySelector('[data-mock-blocknote]')?.getAttribute('data-block-count')).toBe('1')
      await click(container.querySelector('[data-mock-append]'))
      expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('saving')
      expect(container.querySelector('[role="status"]')?.textContent).toBe(en['document.saving'])
      expect(client.setFields).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(5) })
      expect(client.setFields).toHaveBeenCalledTimes(1)
      const call = client.setFields.mock.calls[0]
      expect(call?.[0]).toBe('ITM-20')
      expect(call?.[1]).toBe('document')
      expect(call?.[2].actor).toBe('user:local')
      const blocks = String(call?.[2].values.blocks ?? '')
      expect(blocks).toContain('edited')
      expect(blocks).toContain('"b1"')
      expect(onItemSaved).toHaveBeenCalledTimes(1)
      expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('saved')
      expect(container.querySelector('[role="status"]')?.textContent).toBe(en['document.saved'])
      await mounted.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushes queued edits that arrive while a save is in flight', async () => {
    const client = makeClient()
    const item = makeDocItem()
    const resolvers: ((saved: Item) => void)[] = []
    client.setFields.mockImplementation(() => new Promise<Item>((resolve) => { resolvers.push(resolve) }))
    const mounted = await mount(bodyElement(client, item, { autosaveDelayMs: 5 }))
    const { container } = mounted
    await click(container.querySelector('[data-mock-append]'))
    await sleep(20)
    expect(resolvers).toHaveLength(1)
    await click(container.querySelector('[data-mock-append]'))
    expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('saving')
    await act(async () => { resolvers[0]?.({ ...item, rev: 2 }) })
    await flush()
    expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('saving')
    await sleep(20)
    expect(resolvers).toHaveLength(2)
    expect(String(client.setFields.mock.calls[1]?.[2].values.blocks ?? '').match(/edited/g)).toHaveLength(2)
    await act(async () => { resolvers[1]?.({ ...item, rev: 3 }) })
    await flush()
    expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('saved')
    await mounted.unmount()
  })

  it('goes read-only with a reload action when the saved revision is ahead of the baseline', async () => {
    const client = makeClient()
    const item = makeDocItem()
    client.setFields.mockResolvedValueOnce({ ...item, rev: 5 })
    const onReload = vi.fn()
    const mounted = await mount(bodyElement(client, item, { onReload }))
    const { container } = mounted
    await click(container.querySelector('[data-mock-append]'))
    await sleep(25)
    expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('conflict')
    expect(container.querySelector('[data-matter-conflict]')?.textContent).toContain(en['document.conflict_notice'])
    expect(container.querySelector('[data-mock-blocknote]')?.getAttribute('data-editable')).toBe('false')
    expect(container.querySelector('[data-mock-append]')).toHaveProperty('disabled', true)
    await click(byText(container, 'button', en['document.reload']))
    expect(onReload).toHaveBeenCalledTimes(1)
    await mounted.unmount()
  })

  it('treats conflict error codes and messages as conflicts', async () => {
    const firstClient = makeClient()
    const conflictError = Object.assign(new Error('nope'), { code: 'item/conflict' })
    firstClient.setFields.mockRejectedValueOnce(conflictError)
    const first = await mount(bodyElement(firstClient, makeDocItem()))
    await click(first.container.querySelector('[data-mock-append]'))
    await sleep(25)
    expect(first.container.querySelector('[data-matter-conflict]')).not.toBeNull()
    await first.unmount()

    const secondClient = makeClient()
    secondClient.setFields.mockRejectedValueOnce(new Error('Item revision conflict'))
    const second = await mount(bodyElement(secondClient, makeDocItem()))
    await click(second.container.querySelector('[data-mock-append]'))
    await sleep(25)
    expect(second.container.querySelector('[data-matter-conflict]')).not.toBeNull()
    await second.unmount()
  })

  it('shows a save error with Retry and keeps editing possible', async () => {
    const client = makeClient()
    const item = makeDocItem()
    client.setFields.mockRejectedValueOnce(new Error('boom'))
    const mounted = await mount(bodyElement(client, item))
    const { container } = mounted
    await click(container.querySelector('[data-mock-append]'))
    await sleep(25)
    expect(container.querySelector('[data-matter-save-error]')?.textContent).toContain(en['document.save_error'])
    expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('error')
    expect(container.querySelector('[data-mock-blocknote]')?.getAttribute('data-editable')).toBe('true')
    await click(byText(container, 'button', en['state.retry']))
    await flush()
    expect(container.querySelector('[data-matter-body-state]')?.getAttribute('data-matter-body-state')).toBe('saved')
    expect(client.setFields).toHaveBeenCalledTimes(2)
    await mounted.unmount()
  })

  it('renders the read-only fallback for malformed and unsupported block trees', () => {
    const client = makeClient()
    const malformed = makeDocItem({ fields: { document: { blocks: '{bad' } } })
    const malformedHtml = renderToStaticMarkup(bodyElement(client, malformed))
    expect(malformedHtml).toContain(en['document.malformed_notice'])
    expect(malformedHtml).toContain(en['document.empty'])
    expect(malformedHtml).not.toContain('data-matter-editor-slot')

    const unsupported = makeDocItem({ fields: { document: { blocks: JSON.stringify([{ type: 'video', props: {} }]) } } })
    const unsupportedHtml = renderToStaticMarkup(bodyElement(client, unsupported))
    expect(unsupportedHtml).toContain(en['document.readonly_notice'])
    expect(unsupportedHtml).toContain(en['document.empty'])

    const fallbackMarkdown = makeDocItem({
      fields: {
        document: {
          blocks: JSON.stringify([
            { type: 'paragraph', content: [{ type: 'text', text: '只读正文', styles: {} }] },
            { type: 'video' },
          ]),
        },
      },
    })
    const markdownHtml = renderToStaticMarkup(bodyElement(client, fallbackMarkdown))
    expect(markdownHtml).toContain(en['document.readonly_notice'])
    expect(markdownHtml).toContain('只读正文')
  })

  it('inserts an embedded view block and disables editing without a client', async () => {
    const client = makeClient()
    const mounted = await mount(bodyElement(client, makeDocItem()))
    const { container } = mounted
    await click(byText(container, 'button', en['document.insert_view']))
    expect(container.querySelector('[data-mock-blocknote]')?.getAttribute('data-block-count')).toBe('2')
    const blocksText = container.querySelector('[data-mock-blocks]')?.textContent ?? ''
    expect(blocksText).toContain('"type":"matterItemView"')
    expect(blocksText).toContain('"parentId":"ITM-20"')
    await sleep(25)
    expect(String(client.setFields.mock.calls[0]?.[2].values.blocks ?? '')).toContain('matterItemView')
    await mounted.unmount()

    const withoutClient = await mount(createElement(DocumentBody, {
      t,
      item: makeDocItem(),
      onReload: vi.fn(),
    }))
    expect(withoutClient.container.querySelector('[data-mock-blocknote]')?.getAttribute('data-editable')).toBe('false')
    expect(byText(withoutClient.container, 'button', en['document.insert_view'])).toHaveProperty('disabled', true)
    await withoutClient.unmount()
  })

  it('flushes a dirty document on blur and on unmount', async () => {
    const client = makeClient()
    const mounted = await mount(bodyElement(client, makeDocItem(), { autosaveDelayMs: 100000 }))
    const { container } = mounted
    await click(container.querySelector('[data-mock-append]'))
    const body = container.querySelector('[data-matter-body]')
    if (body === null) throw new Error('body missing')
    await act(async () => {
      body.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    })
    await flush()
    expect(client.setFields).toHaveBeenCalledTimes(1)
    await mounted.unmount()

    const unmountClient = makeClient()
    const unmounting = await mount(bodyElement(unmountClient, makeDocItem(), { autosaveDelayMs: 100000 }))
    await click(unmounting.container.querySelector('[data-mock-append]'))
    await unmounting.unmount()
    await flush()
    expect(unmountClient.setFields).toHaveBeenCalledTimes(1)
  })
})

describe('DetailAside', () => {
  it('renders acceptance criteria locally when uncontrolled and reports controlled toggles', async () => {
    const item = makeDocItem()
    const mounted = await mount(createElement(DetailAside, { t, item }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-aside-panel="acceptance"]')).not.toBeNull()
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(container.textContent).toContain('三条准则')
    await click(container.querySelector('input[type="checkbox"]'))
    expect((container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true)
    expect(container.querySelector('[data-done="true"]')).not.toBeNull()
    await mounted.unmount()

    const onCompletedCriteriaChange = vi.fn()
    const controlled = await mount(createElement(DetailAside, {
      t,
      item,
      completedCriteria: ['三条准则'],
      onCompletedCriteriaChange,
    }))
    const boxes = Array.from(controlled.container.querySelectorAll('input[type="checkbox"]'))
    expect((boxes[0] as HTMLInputElement).checked).toBe(true)
    await click(boxes[1])
    expect(onCompletedCriteriaChange).toHaveBeenLastCalledWith(['三条准则', '全链路可重放'])
    await click(controlled.container.querySelector('input[type="checkbox"]'))
    expect(onCompletedCriteriaChange).toHaveBeenLastCalledWith([])
    await controlled.unmount()
  })

  it('shows the empty acceptance hint when no criteria exist', async () => {
    const item = makeDocItem({ capabilities: ['document'], fields: { document: { blocks: '[]' } } })
    const mounted = await mount(createElement(DetailAside, { t, item }))
    expect(mounted.container.textContent).toContain(en['acceptance.empty'])
    await mounted.unmount()
  })

  it('opens evidence and decision tabs and passes cards to the decision panel', async () => {
    const item = makeDocItem()
    const cards: readonly DecisionCardModel[] = [
      {
        id: 'DEC-9',
        title: '采用方案 B？',
        kind: 'decision',
        state: 'open',
        options: ['A', 'B'],
        recommended: 'B',
        createdAt: 1,
        updatedAt: 2,
      },
    ]
    const mounted = await mount(createElement(DetailAside, {
      t,
      item,
      initialTab: 'evidence',
      evidence: {
        presented: [{ path: 'out/a.md', description: '报告' }],
        changes: [{ path: 'src/a.ts', display: 'a.ts', added: 2, deleted: 1 }],
      },
    }))
    expect(mounted.container.querySelector('[data-matter-tab="evidence"]')?.textContent).toContain('out/a.md')
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_decision']))
    expect(mounted.container.textContent).toContain(en['decision.empty'])
    await mounted.unmount()

    const withCards = await mount(createElement(DetailAside, { t, item, decisionCards: cards }))
    await click(byText(withCards.container, '[role="tab"]', en['detail.tab_decision']))
    const card = withCards.container.querySelector('[data-decision-card="DEC-9"]')
    expect(card?.querySelector('[aria-pressed="true"]')?.textContent).toContain('B')
    await withCards.unmount()
  })
})

describe('EvidencePanel', () => {
  it('renders empty, deliverables, changes, counts, and tags', () => {
    const emptyHtml = renderToStaticMarkup(createElement(EvidencePanel, { t }))
    expect(emptyHtml).toContain(en['evidence.empty'])

    const html = renderToStaticMarkup(createElement(EvidencePanel, {
      t,
      evidence: {
        presented: [{ path: 'out/report.md', description: '最终报告' }, { path: 'out/raw.bin' }],
        changes: [
          { path: 'src/a.ts', display: 'a.ts', added: 7, deleted: 2 },
          { path: 'img.png', display: 'img.png', added: 0, deleted: 0, binary: true, oversized: true },
        ],
      },
    }))
    expect(html).toContain('out/report.md')
    expect(html).toContain('最终报告')
    expect(html).toContain('out/raw.bin')
    expect(html).toContain('a.ts')
    expect(html).toContain('+7 / -2')
    expect(html).toContain(en['evidence.binary'])
    expect(html).toContain(en['evidence.oversized'])

    const presentedOnly = renderToStaticMarkup(createElement(EvidencePanel, {
      t,
      evidence: { presented: [{ path: 'out/only.md' }], changes: [] },
    }))
    expect(presentedOnly).toContain(en['evidence.changes_empty'])

    const changesOnly = renderToStaticMarkup(createElement(EvidencePanel, {
      t,
      evidence: { presented: [], changes: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 0 }] },
    }))
    expect(changesOnly).toContain(en['evidence.deliverables_empty'])
  })

  it('projects session events and client event pages', async () => {
    const mounted = await mount(createElement(EvidencePanel, {
      t,
      sessionEvents: [
        { type: 'deliverables/presented', seq: 1, time: 1, data: { files: [{ path: 'from/session.md' }] } },
      ],
    }))
    expect(mounted.container.querySelector('[data-evidence-presented="from/session.md"]')).not.toBeNull()
    await mounted.unmount()

    const events = vi.fn(async () => ({
      events: [
        { seq: 1, kind: 'deliverables/presented', itemId: 'ITM-20', payload: { files: [{ path: 'from/client.md' }], at: 10 } },
        { seq: 2, kind: 'workspace/changes', itemId: 'ITM-20', payload: { files: [{ path: 'b.ts', display: 'b.ts', added: 3, deleted: 1 }], at: 'bad' } },
        { seq: 3, kind: 'item/updated', itemId: 'ITM-20', payload: 'raw' },
        { seq: 4, kind: 'item/updated', itemId: 'ITM-20', payload: {} },
      ],
    }))
    const client = { events } as never
    const fromClient = await mount(createElement(EvidencePanel, { t, client, itemId: 'ITM-20' }))
    await flush()
    expect(events).toHaveBeenCalledWith({ itemId: 'ITM-20', limit: 50 })
    expect(fromClient.container.querySelector('[data-evidence-presented="from/client.md"]')).not.toBeNull()
    expect(fromClient.container.querySelector('[data-evidence-change="b.ts"]')?.textContent).toContain('+3 / -1')
    await fromClient.unmount()

    const failingClient = { events: vi.fn(async () => { throw new Error('boom') }) } as never
    const failed = await mount(createElement(EvidencePanel, { t, client: failingClient, itemId: 'ITM-20' }))
    await flush()
    expect(failed.container.textContent).toContain(en['evidence.empty'])
    await failed.unmount()
  })
})

describe('EmbeddedItemView', () => {
  const block = {
    id: 'embed-1',
    type: 'matterItemView' as const,
    props: {
      view: 'list' as const,
      parentId: 'ITM-20',
      groupBy: 'status' as const,
      sort: { path: 'createdAt', dir: 'asc' as const },
      limit: 20,
    },
  }

  it('renders the static title bar and loading state', () => {
    const html = renderToStaticMarkup(createElement(EmbeddedItemView, { t, block }))
    expect(html).toContain(en['embed.title'])
    expect(html).toContain(en['embed.readonly'])
    expect(html).toContain(en['embed.loading'])
    expect(html).toContain('list({ parentId: ITM-20 })')
  })

  it('loads live items, switches view projections without refetching, and handles empty states', async () => {
    const client = makeClient()
    const onViewChange = vi.fn()
    const mounted = await mount(createElement(EmbeddedItemView, { t, client, block, onViewChange }))
    await flush()
    await flush()
    expect(client.list).toHaveBeenCalledWith({ parentId: 'ITM-20', orderBy: [{ path: 'createdAt', dir: 'asc' }], limit: 20 })
    expect(client.capabilities).toHaveBeenCalledTimes(1)
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')).not.toBeNull()
    expect(mounted.container.querySelector('[data-matter-embed="list"]')).not.toBeNull()

    const viewsGroup = mounted.container.querySelector('[role="group"]')
    await click(byText(viewsGroup, 'button', en['view.table']))
    expect(onViewChange).toHaveBeenCalledWith('table')
    await mounted.render(createElement(EmbeddedItemView, {
      t,
      client,
      block: { ...block, props: { ...block.props, view: 'table' } },
      onViewChange,
    }))
    expect(mounted.container.querySelector('[data-matter-view="table"]')).not.toBeNull()
    expect(client.list).toHaveBeenCalledTimes(1)
    await click(byText(mounted.container.querySelector('[role="group"]'), 'button', en['view.board']))
    expect(onViewChange).toHaveBeenCalledWith('board')
    await mounted.render(createElement(EmbeddedItemView, {
      t,
      client,
      block: { ...block, props: { ...block.props, view: 'board', capability: 'phase' } },
      onViewChange,
    }))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-matter-view="board"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain('list({ parentId: ITM-20, capability: phase })')
    expect(client.list).toHaveBeenCalledTimes(2)
    await mounted.unmount()

    const emptyClient = makeClient([makeDocItem()])
    const empty = await mount(createElement(EmbeddedItemView, { t, client: emptyClient, block, onViewChange }))
    await flush()
    await flush()
    expect(empty.container.textContent).toContain(en['embed.empty'])
    await empty.unmount()

    const noClient = await mount(createElement(EmbeddedItemView, { t, block }))
    await flush()
    expect(noClient.container.textContent).toContain(en['embed.empty'])
    await noClient.unmount()
  })

  it('shows the error state with Retry and disables switching when not editable', async () => {
    const client = makeClient()
    client.list.mockRejectedValueOnce(new Error('boom'))
    const mounted = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: { ...block, props: { ...block.props, capability: 'phase', parentId: undefined } },
      editable: false,
    }))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[role="alert"]')?.textContent).toContain(en['embed.error'])
    expect(mounted.container.querySelector('[role="group"] button')).toHaveProperty('disabled', true)
    await click(byText(mounted.container, 'button', en['state.retry']))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain('list({ capability: phase })')
    await mounted.unmount()
  })
})
