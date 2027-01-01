// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DetailAside } from '../src/client/apply/views/DetailAside.tsx'
import { TimelinePanel } from '../src/client/apply/views/TimelinePanel.tsx'
import type {
  Bot,
  EvidenceRef,
  ExternalExecutor,
  ExternalStoredEvent,
  Item,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../src/client/contract/index.ts'
import type { DshSessionEventLike } from '../src/client/domain/index.ts'
import { byText, click, mount } from './component-harness.tsx'

const t = createTranslator()

afterEach(() => {
  document.body.innerHTML = ''
})

const BOTS: readonly Bot[] = [
  { id: 'BOT-1', name: '店员 Bot', owner: 'user:owner', folder: 'clerk', preset: 'default', createdAt: 1, updatedAt: 1 },
]

const BASE = Date.UTC(2027, 0, 1, 10, 2, 0)

const EXECUTORS: readonly ExternalExecutor[] = [
  { id: 'EXT-1', name: '外部系统', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 },
]

function externalEvent(
  seq: number,
  kind: ExternalStoredEvent['kind'],
  payload: unknown,
  extra: Record<string, unknown> = {},
): ExternalStoredEvent {
  return {
    seq,
    kind,
    taskId: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    payload,
    ...extra,
  } as ExternalStoredEvent
}

function itemEvent(seq: number, kind: string, payload: unknown): StoredEvent {
  return { seq, kind, itemId: 'ITM-1', payload } as StoredEvent
}

function runEvent(
  seq: number,
  kind: RunStoredEvent['kind'],
  payload: unknown,
  runId = 'RUN-1',
): RunStoredEvent {
  return { seq, kind, itemId: 'ITM-1', runId, botId: 'BOT-1', payload } as RunStoredEvent
}

function run(overrides: Partial<Run>): Run {
  return {
    id: 'RUN-1',
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'succeeded',
    attempts: 1,
    maxAttempts: 2,
    evidence: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe('TimelinePanel', () => {
  it('renders empty and session-only timelines', async () => {
    const empty = await mount(createElement(TimelinePanel, { t, itemEvents: [], runEvents: [] }))
    expect(empty.container.textContent).toContain(en['timeline.title'])
    expect(empty.container.textContent).toContain(en['timeline.empty'])
    await empty.unmount()

    const sessionEvents: DshSessionEventLike[] = [
      { type: 'assistant/message', seq: 1, time: BASE, data: { sessionId: 'matter-RUN-1-1' } },
    ]
    const sessionOnly = await mount(createElement(TimelinePanel, {
      t,
      itemEvents: [],
      runEvents: [],
      sessionEvents,
    }))
    const row = sessionOnly.container.querySelector('[data-timeline-entry="session:assistant/message"]')
    expect(row?.getAttribute('data-timeline-session')).toBe('matter-RUN-1-1')
    expect(row?.textContent).toContain('10:02')
    expect(row?.textContent).toContain(en['field.empty'])
    expect(row?.textContent).toContain('assistant/message')
    await sessionOnly.unmount()
  })

  it('merges item, run, and session entries and localizes summaries with bot actor tags', async () => {
    const itemEvents: StoredEvent[] = [
      itemEvent(1, 'item/created', {
        at: BASE,
        actor: 'user:owner',
        item: { title: 'Matter V4', status: 'open' },
      }),
      itemEvent(2, 'item/updated', {
        at: BASE + 60_000,
        actor: 'user:owner',
        changed: ['fields.assignment'],
        item: { fields: { assignment: { assignee: 'BOT-1' } } },
      }),
      itemEvent(3, 'item/updated', {
        at: BASE + 120_000,
        actor: 'bot:BOT-1',
        changed: ['status'],
        item: { status: 'done' },
      }),
      itemEvent(4, 'item/updated', {
        at: BASE + 130_000,
        actor: 'user:owner',
        changed: ['title', 'description'],
      }),
      itemEvent(5, 'item/updated', { at: BASE + 140_000, actor: 'user:owner' }),
      itemEvent(6, 'capability/attached', { at: BASE + 150_000, actor: 'user:owner', capabilityId: 'assignment' }),
    ]
    const runEvents: RunStoredEvent[] = [
      runEvent(1, 'run/queued', { at: BASE + 120_000, actor: 'user:owner', attempt: 1 }),
      runEvent(2, 'run/started', {
        at: BASE + 120_000,
        actor: 'bot:BOT-1',
        attempt: 1,
        sessionId: 'matter-RUN-1-1',
      }),
      runEvent(3, 'run/failed', {
        at: BASE + 180_000,
        actor: 'bot:BOT-1',
        attempt: 1,
        sessionId: 'matter-RUN-1-1',
        error: { code: 'worker/failed', message: 'boom' },
        willRetry: true,
      }),
      runEvent(4, 'run/failed', {
        at: BASE + 190_000,
        actor: 'bot:BOT-1',
        attempt: 2,
        sessionId: 'matter-RUN-1-2',
        error: { code: 'worker/timeout', message: 'slow' },
        willRetry: false,
        escalationError: 'item deleted',
      }),
      runEvent(5, 'run/queued', { at: BASE + 195_000, actor: 'bot:BOT-1', attempt: 2 }),
      runEvent(6, 'run/succeeded', {
        at: BASE + 240_000,
        actor: 'bot:BOT-1',
        attempt: 2,
        sessionId: 'matter-RUN-1-2',
        summary: 'done',
        evidence: [
          { kind: 'deliverable', label: '报告', value: 'out/report.md' },
          { kind: 'session', label: '会话记录', value: 'matter-RUN-1-2' },
        ] satisfies EvidenceRef[],
      }),
      runEvent(7, 'run/escalated', { at: BASE + 250_000, actor: 'bot:BOT-1', decisionItemId: 'ITM-9' }),
      runEvent(8, 'bot/created', { at: BASE - 60_000, actor: 'user:owner', name: '店员 Bot' }),
    ]
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'turn/end', seq: 1, time: BASE + 120_000, data: { sessionId: 'matter-RUN-1-1' } },
    ]
    const runs: readonly Run[] = [run({ id: 'RUN-1', maxAttempts: 2 })]
    const mounted = await mount(createElement(TimelinePanel, {
      t,
      itemEvents,
      runEvents,
      sessionEvents,
      bots: BOTS,
      runs,
    }))
    const { container } = mounted
    const entries = Array.from(container.querySelectorAll('[data-timeline-entry]'))
    expect(entries.map(entry => entry.getAttribute('data-timeline-entry'))).toEqual([
      'run:bot/created',
      'item:item/created',
      'item:item/updated',
      'item:item/updated',
      'run:run/queued',
      'run:run/started',
      'session:turn/end',
      'item:item/updated',
      'item:item/updated',
      'item:capability/attached',
      'run:run/failed',
      'run:run/failed',
      'run:run/queued',
      'run:run/succeeded',
      'run:run/escalated',
    ])
    expect(container.textContent).toContain('Created bot 店员 Bot')
    expect(container.textContent).toContain('Created item Matter V4')
    expect(container.textContent).toContain('Assigned to 店员 Bot')
    expect(container.textContent).toContain('Status → Done')
    expect(container.textContent).toContain('Changed title, description')
    expect(container.textContent).toContain(en['timeline.item_updated'])
    expect(container.textContent).toContain('Attached assignment')
    expect(container.textContent).toContain('Dispatched (RUN-1, max 2 attempts)')
    expect(container.textContent).toContain('Attempt 1 · session matter-RUN-1-1')
    expect(container.textContent).toContain('Attempt 1 failed: worker/failed (will retry)')
    expect(container.textContent).toContain('Attempt 2 failed: worker/timeout (gave up)')
    expect(container.textContent).toContain('Requeued attempt 2 (RUN-1)')
    expect(container.textContent).toContain('Attempt 2 succeeded · 2 evidence')
    expect(container.textContent).toContain('Escalated to decision ITM-9')

    const botTags = Array.from(container.querySelectorAll('[data-timeline-actor="bot:BOT-1"]'))
    expect(botTags.length).toBeGreaterThan(0)
    expect(botTags[0]?.querySelector('[data-tone="info"]')?.textContent).toBe('bot:BOT-1')
    const userRow = container.querySelector('[data-timeline-actor="user:owner"]')
    expect(userRow?.querySelector('[data-tone="info"]')).toBeNull()
    expect(userRow?.querySelector('[title="Actor user:owner"]')).not.toBeNull()

    const succeededRow = container.querySelector('[data-timeline-entry="run:run/succeeded"]')
    const toggle = succeededRow?.querySelector('[data-timeline-evidence-toggle]')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    expect(toggle?.textContent).toBe('View evidence (2)')
    expect(succeededRow?.querySelector('[data-timeline-evidence-list]')).toBeNull()
    await click(toggle)
    expect(succeededRow?.querySelector('[data-timeline-evidence-toggle]')?.textContent).toBe('Hide evidence (2)')
    expect(succeededRow?.querySelector('[data-timeline-evidence-toggle]')?.getAttribute('aria-expanded')).toBe('true')
    const labels = Array.from(succeededRow?.querySelectorAll('[data-timeline-evidence-label]') ?? [])
    expect(labels.map(label => label.getAttribute('data-timeline-evidence-label'))).toEqual(['报告', '会话记录'])
    expect(succeededRow?.textContent).toContain('out/report.md')
    await click(succeededRow?.querySelector('[data-timeline-evidence-toggle]'))
    expect(succeededRow?.querySelector('[data-timeline-evidence-list]')).toBeNull()
    await mounted.unmount()
  })

  it('falls back for minimal and unknown summaries', async () => {
    const itemEvents: StoredEvent[] = [
      itemEvent(1, 'item/created', { at: BASE }),
      itemEvent(2, 'unknown/kind', { at: BASE + 1000, actor: 'user:owner' }),
      itemEvent(3, 'capability/attached', { at: BASE + 7000, actor: 'user:owner' }),
    ]
    const runEvents: RunStoredEvent[] = [
      runEvent(1, 'run/queued', { at: BASE + 2000, actor: 'user:owner', attempt: 1 }, 'RUN-404'),
      runEvent(2, 'run/failed', { at: BASE + 3000, actor: 'bot:BOT-1', attempt: 1, willRetry: false }, 'RUN-404'),
      runEvent(3, 'run/succeeded', { at: BASE + 4000, actor: 'bot:BOT-1', attempt: 1, evidence: [] }, 'RUN-404'),
      runEvent(4, 'run/escalated', { at: BASE + 5000, actor: 'bot:BOT-1' }, 'RUN-404'),
      runEvent(5, 'bot/created', { at: BASE + 6000, actor: 'user:owner' }, 'RUN-404'),
    ]
    const mounted = await mount(createElement(TimelinePanel, { t, itemEvents, runEvents }))
    const text = mounted.container.textContent ?? ''
    expect(text).toContain('Created item ITM-1')
    expect(text).toContain('unknown/kind')
    expect(text).toContain('Dispatched (RUN-404)')
    expect(text).toContain('Attempt 1 failed: worker/failed (gave up)')
    expect(text).toContain('Attempt 1 succeeded · 0 evidence')
    expect(text).toContain('Escalated to decision')
    expect(text).toContain('Created bot')
    expect(text).toContain('Attached')
    expect(mounted.container.querySelector('[data-timeline-entry="run:run/succeeded"] [data-timeline-evidence-toggle]')).toBeNull()
    await mounted.unmount()
  })
})

describe('TimelinePanel external source', () => {
  it('renders external rows in four-source tie order, localizes summaries, keeps external actor text, and folds completion evidence', async () => {
    const externalEvents: ExternalStoredEvent[] = [
      externalEvent(1, 'external/dispatched', {
        actor: 'user:owner',
        at: BASE,
        executorId: 'EXT-1',
        deadlineAt: BASE + 1000,
      }),
      externalEvent(2, 'external/accepted', { actor: 'external:EXT-1', at: BASE + 1000, receiptSeq: 1 }),
      externalEvent(3, 'external/progress', { actor: 'external:EXT-1', at: BASE + 2000, receiptSeq: 2 }),
      externalEvent(4, 'external/progress', {
        actor: 'external:EXT-1',
        at: BASE + 3000,
        receiptSeq: 2,
        summary: '正在核对',
      }),
      externalEvent(5, 'external/completed', {
        actor: 'external:EXT-1',
        at: BASE + 4000,
        receiptSeq: 3,
        summary: 'done',
        evidence: [
          { kind: 'deliverable', label: '合同', value: 'https://external.example/contract.pdf' },
          { kind: 'text', label: '报告', value: '验收通过' },
        ],
      }),
      externalEvent(6, 'external/completed', {
        actor: 'external:EXT-1',
        at: BASE + 5000,
        receiptSeq: 4,
        evidence: [],
      }),
      externalEvent(7, 'external/rejected', {
        actor: 'external:EXT-1',
        at: BASE + 6000,
        receiptSeq: 5,
        summary: 'no',
      }),
      externalEvent(8, 'external/rejected', { actor: 'external:EXT-1', at: BASE + 7000, receiptSeq: 6 }),
      externalEvent(9, 'external/failed', {
        actor: 'external:EXT-1',
        at: BASE + 8000,
        receiptSeq: 7,
        summary: 'boom',
      }),
      externalEvent(10, 'external/failed', { actor: 'external:EXT-1', at: BASE + 9000, receiptSeq: 8 }),
      externalEvent(11, 'external/overdue', {
        actor: 'system',
        at: BASE + 10_000,
        deadlineAt: BASE,
      }, { taskId: 'TASK-2', executorId: 'EXT-404' }),
      externalEvent(12, 'external/escalated', {
        actor: 'system',
        at: BASE + 11_000,
        decisionItemId: 'ITM-9',
        reason: 'overdue',
      }),
      externalEvent(13, 'external/dispatched', {
        actor: 'user:owner',
        at: BASE + 12_000,
        executorId: 'EXT-404',
        deadlineAt: BASE + 20_000,
      }, { executorId: 'EXT-404' }),
    ]
    const mounted = await mount(createElement(TimelinePanel, {
      t,
      itemEvents: [itemEvent(1, 'item/created', { at: BASE, actor: 'user:owner', item: { title: 'Matter V4' } })],
      runEvents: [runEvent(1, 'run/queued', { at: BASE, actor: 'user:owner', attempt: 1 })],
      sessionEvents: [{ type: 'turn/end', seq: 1, time: BASE, data: { sessionId: 'matter-RUN-1-1' } }],
      externalEvents,
      executors: EXECUTORS,
    }))
    const rows = Array.from(mounted.container.querySelectorAll('[data-timeline-entry]'))
    expect(rows.slice(0, 4).map(row => row.getAttribute('data-timeline-entry'))).toEqual([
      'item:item/created',
      'run:run/queued',
      'external:external/dispatched',
      'session:turn/end',
    ])
    const text = mounted.container.textContent ?? ''
    expect(text).toContain('Dispatched task TASK-1 to 外部系统')
    expect(text).toContain('Task TASK-1 accepted (receipt 1)')
    expect(text).toContain('Task TASK-1 in progress (receipt 2)')
    expect(text).toContain('Task TASK-1 in progress (receipt 2): 正在核对')
    expect(text).toContain('Task TASK-1 completed · 2 evidence · done')
    expect(text).toContain('Task TASK-1 completed · 0 evidence')
    expect(text).toContain('Task TASK-1 rejected (receipt 5): no')
    expect(text).toContain('Task TASK-1 rejected (receipt 6)')
    expect(text).toContain('Task TASK-1 failed (receipt 7): boom')
    expect(text).toContain('Task TASK-1 failed (receipt 8)')
    expect(text).toContain('Task TASK-2 overdue')
    expect(text).toContain('Task TASK-1 escalated to decision ITM-9 (overdue)')
    expect(text).toContain('Dispatched task TASK-1 to EXT-404')

    const externalRow = mounted.container.querySelector('[data-timeline-actor="external:EXT-1"]')
    expect(externalRow?.querySelector('[data-tone="info"]')).toBeNull()
    expect(externalRow?.querySelector('[title="Actor external:EXT-1"]')).not.toBeNull()

    const completedRows = Array.from(
      mounted.container.querySelectorAll('[data-timeline-entry="external:external/completed"]'),
    )
    expect(completedRows).toHaveLength(2)
    const withEvidence = completedRows[0]
    const withoutEvidence = completedRows[1]
    expect(withoutEvidence?.querySelector('[data-timeline-evidence-toggle]')).toBeNull()
    const toggle = withEvidence?.querySelector('[data-timeline-evidence-toggle]')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    expect(toggle?.textContent).toBe('View evidence (2)')
    await click(toggle)
    expect(withEvidence?.querySelector('[data-timeline-evidence-toggle]')?.textContent).toBe('Hide evidence (2)')
    const labels = Array.from(withEvidence?.querySelectorAll('[data-timeline-evidence-label]') ?? [])
    expect(labels.map(label => label.getAttribute('data-timeline-evidence-label'))).toEqual(['合同', '报告'])
    expect(withEvidence?.textContent).toContain('验收通过')
    await mounted.unmount()
  })
})

describe('DetailAside timeline tab', () => {
  const item: Item = {
    id: 'ITM-1',
    title: 'Matter V4',
    status: 'open',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: ['acceptance'],
    fields: { acceptance: { criteria: ['one'] } },
  }

  it('keeps old three tabs and renders execution plus timeline on the fourth tab', async () => {
    const mounted = await mount(createElement(DetailAside, {
      t,
      item,
      bots: BOTS,
      runs: [run({ id: 'RUN-1', status: 'succeeded', attempts: 1, sessionId: 'matter-RUN-1-1' })],
      itemEvents: [itemEvent(1, 'item/created', { at: BASE, actor: 'user:owner', item: { title: 'Matter V4' } })],
      runEvents: [runEvent(1, 'run/succeeded', {
        at: BASE,
        actor: 'bot:BOT-1',
        attempt: 1,
        sessionId: 'matter-RUN-1-1',
        evidence: [{ kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' }],
      })],
    }))
    const tabs = Array.from(mounted.container.querySelectorAll('[role="tab"]')).map(tab => tab.textContent)
    expect(tabs).toEqual([
      en['detail.tab_acceptance'],
      en['detail.tab_evidence'],
      en['detail.tab_decision'],
      en['detail.tab_timeline'],
    ])
    expect(mounted.container.querySelector('[data-matter-aside-panel="acceptance"]')).not.toBeNull()
    await click(byText(mounted.container, '[role="tab"]', en['detail.tab_timeline']))
    const panel = mounted.container.querySelector('[data-matter-aside-panel="timeline"]')
    expect(panel?.querySelector('[data-matter-tab="timeline"]')).not.toBeNull()
    expect(panel?.textContent).toContain(en['execution.title'])
    expect(panel?.textContent).toContain(en['timeline.title'])
    expect(panel?.textContent).toContain('Attempt 1 succeeded · 1 evidence')
    await mounted.unmount()
  })
})
