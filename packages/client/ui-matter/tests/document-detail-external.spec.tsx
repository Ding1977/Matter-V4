// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DocumentDetailPage } from '../src/client/apply/views/DocumentDetailPage.tsx'
import type {
  DocumentDetailClient,
  ExternalExecutor,
  ExternalStoredEvent,
  ExternalTask,
  Item,
} from '../src/client/contract/index.ts'
import {
  createMockBotsClient,
  createMockExternalClient,
  createMockItemClient,
  serializeDocumentBlocks,
} from '../src/client/domain/index.ts'
import { byText, click, flush, mount } from './component-harness.tsx'

vi.mock('../src/client/apply/views/BlockNoteSurface.tsx', async () => {
  const { MockBlockNoteSurface } = await import('./blocknote-mock.tsx')
  return { BlockNoteSurface: MockBlockNoteSurface }
})

const t = createTranslator()
const BASE = Date.UTC(2027, 0, 1, 10, 0, 0)
const EXECUTORS: readonly ExternalExecutor[] = [
  { id: 'EXT-1', name: '外部系统', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 },
]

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
    status: 'open',
    rev: 1,
    createdAt: BASE,
    updatedAt: BASE,
    parentId: null,
    capabilities: ['document'],
    fields: { document: { blocks: serializeDocumentBlocks([]) } },
    ...overrides,
  }
}

function makeTask(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    status: 'dispatched',
    deadlineAt: BASE + 1000,
    lastReceiptSeq: 0,
    evidence: [],
    createdAt: BASE,
    updatedAt: BASE,
    ...overrides,
  }
}

function dispatchedEvent(): ExternalStoredEvent {
  return {
    seq: 1,
    kind: 'external/dispatched',
    taskId: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    payload: { actor: 'user:owner', at: BASE, executorId: 'EXT-1', deadlineAt: BASE + 1000 },
  } as ExternalStoredEvent
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('DocumentDetailPage external integration', () => {
  it('fetches executors, tasks, and external events in parallel and renders a terminal external timeline', async () => {
    const itemClient = createMockItemClient({ items: [makeItem()] })
    const botsClient = createMockBotsClient({ items: itemClient })
    const completedTask = makeTask({
      status: 'completed',
      lastReceiptSeq: 3,
      summary: '验收通过',
      evidence: [{ kind: 'text', label: '报告', value: '验收通过' }],
    })
    const externalEvents: ExternalStoredEvent[] = [
      dispatchedEvent(),
      {
        seq: 2,
        kind: 'external/completed',
        taskId: 'TASK-1',
        itemId: 'ITM-1',
        executorId: 'EXT-1',
        payload: {
          actor: 'external:EXT-1',
          at: BASE + 2000,
          receiptSeq: 3,
          summary: '验收通过',
          evidence: [{ kind: 'text', label: '报告', value: '验收通过' }],
        },
      } as ExternalStoredEvent,
    ]
    const externalClient = createMockExternalClient({
      items: itemClient,
      executors: EXECUTORS,
      tasks: [completedTask],
      events: externalEvents,
    })
    const listExecutors = vi.spyOn(externalClient, 'listExecutors')
    const listTasks = vi.spyOn(externalClient, 'listTasks')
    const events = vi.spyOn(externalClient, 'events')
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client: itemClient as DocumentDetailClient,
      botsClient,
      externalClient,
      itemId: 'ITM-1',
    }))
    await flush()
    await flush()
    expect(listExecutors).toHaveBeenCalledTimes(1)
    expect(listTasks).toHaveBeenCalledTimes(1)
    expect(listTasks).toHaveBeenCalledWith({ itemId: 'ITM-1' })
    expect(events).toHaveBeenCalledTimes(1)
    expect(events).toHaveBeenCalledWith({ itemId: 'ITM-1' })
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
    const panel = mounted.container.querySelector('[data-matter-aside-panel="timeline"]')
    expect(panel?.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('none')
    expect(panel?.textContent).toContain('Dispatched task TASK-1 to 外部系统')
    const completedRow = panel?.querySelector('[data-timeline-entry="external:external/completed"]')
    expect(completedRow?.textContent).toContain('Task TASK-1 completed · 1 evidence · 验收通过')
    const toggle = completedRow?.querySelector('[data-timeline-evidence-toggle]')
    expect(toggle?.textContent).toBe('View evidence (1)')
    await click(toggle)
    expect(completedRow?.textContent).toContain('报告')
    expect(panel?.querySelector('[data-timeline-actor="external:EXT-1"]')?.querySelector('[data-tone="info"]'))
      .toBeNull()
    await mounted.unmount()
  })

  it('polls listTasks and events every second while an external task is active and stops at terminal status', async () => {
    vi.useFakeTimers()
    const itemClient = createMockItemClient({ items: [makeItem({ status: 'in_progress' })] })
    const botsClient = createMockBotsClient({ items: itemClient })
    const externalClient = createMockExternalClient({
      items: itemClient,
      executors: EXECUTORS,
      tasks: [makeTask({ status: 'dispatched' })],
      events: [dispatchedEvent()],
      now: () => BASE + 5000,
    })
    const listExecutors = vi.spyOn(externalClient, 'listExecutors')
    const listTasks = vi.spyOn(externalClient, 'listTasks')
    const events = vi.spyOn(externalClient, 'events')
    const mounted = await mount(createElement(DocumentDetailPage, {
      t,
      client: itemClient as DocumentDetailClient,
      botsClient,
      externalClient,
      itemId: 'ITM-1',
    }))
    await advance(0)
    await advance(0)
    expect(listExecutors).toHaveBeenCalledTimes(1)
    expect(listTasks.mock.calls[0]).toEqual([{ itemId: 'ITM-1' }])
    expect(events.mock.calls[0]).toEqual([{ itemId: 'ITM-1' }])
    expect(events.mock.calls.some(([query]) =>
      query?.itemId === 'ITM-1' && query?.since === 1)).toBe(true)
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
    const panel = mounted.container.querySelector('[data-matter-aside-panel="timeline"]')
    expect(panel?.querySelector('[data-assignee-chip]')?.textContent).toContain('外部系统')
    expect(panel?.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('dispatched')
    expect(panel?.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(true)

    await externalClient.advanceTask('TASK-1')
    await advance(1000)
    expect(panel?.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('accepted')
    expect(panel?.querySelector('[data-execution-external-status="accepted"]')?.textContent)
      .toBe(en['external.status.accepted'])
    expect(panel?.querySelector('[data-timeline-actor="external:EXT-1"]')?.textContent)
      .toContain('Task TASK-1 accepted (receipt 1)')

    await externalClient.advanceTask('TASK-1')
    await advance(1000)
    expect(panel?.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('in_progress')
    expect(panel?.querySelector('[data-execution-external-status="in_progress"]')?.textContent)
      .toBe(en['external.status.in_progress'])
    expect(panel?.textContent).toContain('Task TASK-1 in progress (receipt 2)')

    await externalClient.advanceTask('TASK-1')
    await advance(1000)
    expect(panel?.textContent).toContain('Task TASK-1 completed · 1 evidence · Mock external task completed')
    const completedRow = panel?.querySelector('[data-timeline-entry="external:external/completed"]')
    expect(completedRow?.querySelector('[data-timeline-evidence-toggle]')).not.toBeNull()
    expect((await itemClient.get('ITM-1'))?.status).toBe('done')
    expect(mounted.container.querySelector('[data-matter-detail-header]')?.textContent)
      .toContain(en['status.done'])
    const tasksAtTerminal = listTasks.mock.calls.length
    const eventsAtTerminal = events.mock.calls.length
    await advance(3000)
    expect(listTasks.mock.calls.length).toBe(tasksAtTerminal)
    expect(events.mock.calls.length).toBe(eventsAtTerminal)
    await mounted.unmount()
  })
})
