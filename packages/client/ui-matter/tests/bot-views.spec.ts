import { describe, expect, it } from 'vitest'
import type {
  Bot,
  ExternalStoredEvent,
  Item,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../src/client/contract/index.ts'
import {
  toBotsViewModel,
  toExecutionViewModel,
  toItemTimelineViewModel,
  toRunEvidenceViewModel,
  type DshSessionEventLike,
} from '../src/client/domain/index.ts'

const BOT_1: Bot = {
  id: 'BOT-1',
  name: '店员 Bot',
  description: '负责拆解与跟进',
  owner: 'user:owner',
  folder: 'clerk',
  preset: 'default',
  provider: 'matter-scripted',
  model: 'scripted',
  createdAt: 1,
  updatedAt: 1,
}

const BOT_2: Bot = {
  id: 'BOT-2',
  name: '调研 Bot',
  owner: 'user:owner',
  folder: 'research',
  preset: 'default',
  createdAt: 2,
  updatedAt: 2,
}

function run(overrides: Partial<Run>): Run {
  return {
    id: 'RUN-1',
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'queued',
    attempts: 0,
    maxAttempts: 2,
    evidence: [],
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  }
}

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 'ITM-1',
    title: 'Matter V4',
    status: 'todo',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: [],
    fields: {},
    ...overrides,
  }
}

function runEvent(kind: string, seq: number, payload: unknown, extra: Record<string, unknown> = {}): RunStoredEvent {
  return {
    seq,
    kind,
    itemId: 'ITM-1',
    runId: 'RUN-1',
    botId: 'BOT-1',
    payload,
    ...extra,
  } as RunStoredEvent
}

function itemEvent(seq: number, kind: string, payload: unknown): StoredEvent {
  return { seq, kind, itemId: 'ITM-1', payload } as StoredEvent
}

describe('toBotsViewModel', () => {
  it('attaches runs newest first, counts active runs, and ignores unknown bot runs', () => {
    const runs: Run[] = [
      run({ id: 'RUN-1', createdAt: 10, status: 'succeeded' }),
      run({ id: 'RUN-2', createdAt: 20, status: 'queued' }),
      run({ id: 'RUN-3', createdAt: 30, status: 'running' }),
      run({ id: 'RUN-4', createdAt: 30, status: 'failed' }),
      run({ id: 'RUN-5', botId: 'BOT-2', createdAt: 5, status: 'escalated' }),
      run({ id: 'RUN-9', botId: 'BOT-99', createdAt: 5, status: 'running' }),
    ]
    const model = toBotsViewModel([BOT_1, BOT_2], runs)
    expect(model.totalBots).toBe(2)
    expect(model.runningCount).toBe(2)
    expect(model.bots[0]?.runs.map(entry => entry.id)).toEqual(['RUN-4', 'RUN-3', 'RUN-2', 'RUN-1'])
    expect(model.bots[0]?.latestRun?.id).toBe('RUN-4')
    expect(model.bots[0]?.runningCount).toBe(2)
    expect(model.bots[0]?.provider).toBe('matter-scripted')
    expect(model.bots[1]?.runs.map(entry => entry.id)).toEqual(['RUN-5'])
    expect(model.bots[1]?.latestRun?.id).toBe('RUN-5')
    expect(model.bots[1]?.runningCount).toBe(0)
    const empty = toBotsViewModel([BOT_2], [])
    expect(empty.bots[0]?.latestRun).toBeUndefined()
    expect(empty.runningCount).toBe(0)
  })
})

describe('toExecutionViewModel', () => {
  it('resolves the assignee, latest run, active run, and dispatch eligibility', () => {
    const assigned = item({
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
    })
    const active = toExecutionViewModel(assigned, [BOT_1, BOT_2], [
      run({ id: 'RUN-1', itemId: 'ITM-1', createdAt: 1, status: 'succeeded' }),
      run({ id: 'RUN-2', itemId: 'ITM-1', createdAt: 2, status: 'running' }),
      run({ id: 'RUN-3', itemId: 'ITM-2', createdAt: 3, status: 'queued' }),
    ])
    expect(active.assignee).toBe('BOT-1')
    expect(active.assigneeName).toBe('店员 Bot')
    expect(active.latestRun?.id).toBe('RUN-2')
    expect(active.activeRun?.id).toBe('RUN-2')
    expect(active.hasActiveRun).toBe(true)
    expect(active.canDispatch).toBe(false)

    const ready = toExecutionViewModel(assigned, [BOT_1, BOT_2], [
      run({ id: 'RUN-2', itemId: 'ITM-1', createdAt: 2, status: 'running' }),
      run({ id: 'RUN-3', itemId: 'ITM-1', createdAt: 2, status: 'queued' }),
      run({ id: 'RUN-1', itemId: 'ITM-1', createdAt: 1, status: 'succeeded' }),
    ])
    expect(ready.activeRun?.id).toBe('RUN-3')
  })

  it('falls back to the raw assignee id and rejects unassigned or invalid assignment values', () => {
    const unknownBot = item({ fields: { assignment: { assignee: 'BOT-9' } } })
    const model = toExecutionViewModel(unknownBot, [BOT_1], [])
    expect(model.assignee).toBe('BOT-9')
    expect(model.assigneeName).toBe('BOT-9')
    expect(model.latestRun).toBeUndefined()
    expect(model.hasActiveRun).toBe(false)
    expect(model.canDispatch).toBe(true)

    const unassigned = toExecutionViewModel(item(), [BOT_1], [])
    expect(unassigned.assignee).toBeUndefined()
    expect(unassigned.assigneeName).toBeUndefined()
    expect(unassigned.canDispatch).toBe(false)

    const nonString = toExecutionViewModel(item({ fields: { assignment: { assignee: 7 } } }), [BOT_1], [])
    expect(nonString.assignee).toBeUndefined()
    const empty = toExecutionViewModel(item({ fields: { assignment: { assignee: '' } } }), [BOT_1], [])
    expect(empty.assignee).toBeUndefined()
  })
})

describe('toItemTimelineViewModel', () => {
  it('merges item, run, and session events with item -> run -> session tie order', () => {
    const itemEvents: StoredEvent[] = [
      itemEvent(1, 'item/created', {
        at: 100,
        actor: 'user:owner',
        item: { title: 'Matter', status: 'todo', fields: { assignment: { assignee: 'BOT-1' } } },
      }),
      itemEvent(2, 'item/updated', {
        at: 200,
        actor: 'bot:BOT-1',
        item: { status: 'done' },
        changed: ['status', 3],
      }),
      itemEvent(3, 'capability/attached', { at: 150, actor: 'user:owner', capabilityId: 'assignment' }),
    ]
    const runEvents: RunStoredEvent[] = [
      runEvent('run/queued', 1, { at: 200, actor: 'user:owner', attempt: 1 }, { runId: 'RUN-1' }),
      runEvent('run/started', 2, {
        at: 200,
        actor: 'bot:BOT-1',
        attempt: 1,
        sessionId: 'matter-RUN-1-1',
      }),
      runEvent('run/failed', 3, {
        at: 300,
        actor: 'bot:BOT-1',
        attempt: 2,
        sessionId: 'matter-RUN-1-2',
        error: { code: 'worker/failed', message: 'boom' },
        willRetry: true,
        escalationError: 'none',
      }),
      runEvent('run/succeeded', 4, {
        at: 300,
        actor: 'bot:BOT-1',
        attempt: 2,
        sessionId: 'matter-RUN-1-2',
        summary: 'done',
        evidence: [
          { kind: 'deliverable', label: 'Report', value: 'out/report.md' },
          { kind: 'session', label: 'Session', value: 'matter-RUN-1-2' },
          { kind: 'text', label: 'Note', value: 'ok' },
          { kind: 'bogus', label: 'Bad', value: 'x' },
          { kind: 1, label: 'Bad', value: 'x' },
          { kind: 'text', label: 3, value: 'bad' },
          { kind: 'text', label: 'Bad', value: 4 },
          'not-an-object',
        ],
      }),
      runEvent('run/escalated', 5, { at: 400, actor: 'bot:BOT-1', decisionItemId: 'ITM-9' }),
      runEvent('bot/created', 6, { at: 50, actor: 'user:owner', name: '店员 Bot', folder: 'clerk', preset: 'default' }),
    ]
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'assistant/message', seq: 1, time: 200, data: { sessionId: 'matter-RUN-1-1', text: 'ok' } },
      { type: 'turn/end', seq: 2, time: 200, data: { sessionId: 9 } },
      { type: 'step/start', seq: 3, time: 300, data: 'raw' },
      { type: 'user/message', seq: 4, time: Number.NaN, data: null },
    ]
    const entries = toItemTimelineViewModel(itemEvents, runEvents, sessionEvents)
    expect(entries.map(entry => `${entry.source}:${entry.kind}:${String(entry.seq)}`)).toEqual([
      'session:user/message:4',
      'run:bot/created:6',
      'item:item/created:1',
      'item:capability/attached:3',
      'item:item/updated:2',
      'run:run/queued:1',
      'run:run/started:2',
      'session:assistant/message:1',
      'session:turn/end:2',
      'run:run/failed:3',
      'run:run/succeeded:4',
      'session:step/start:3',
      'run:run/escalated:5',
    ])
    const created = entries.find(entry => entry.kind === 'item/created')
    expect(created?.actor).toBe('user:owner')
    expect(created?.itemStatus).toBe('todo')
    expect(created?.itemTitle).toBe('Matter')
    expect(created?.assignee).toBe('BOT-1')
    const updated = entries.find(entry => entry.kind === 'item/updated')
    expect(updated?.changed).toEqual(['status'])
    expect(updated?.itemStatus).toBe('done')
    const attached = entries.find(entry => entry.kind === 'capability/attached')
    expect(attached?.capabilityId).toBe('assignment')
    const failed = entries.find(entry => entry.kind === 'run/failed')
    expect(failed?.errorCode).toBe('worker/failed')
    expect(failed?.errorMessage).toBe('boom')
    expect(failed?.willRetry).toBe(true)
    expect(failed?.escalationError).toBe('none')
    expect(failed?.attempt).toBe(2)
    expect(failed?.sessionId).toBe('matter-RUN-1-2')
    const succeeded = entries.find(entry => entry.kind === 'run/succeeded')
    expect(succeeded?.summary).toBe('done')
    expect(succeeded?.evidence).toHaveLength(3)
    expect(entries.find(entry => entry.kind === 'run/escalated')?.decisionItemId).toBe('ITM-9')
    expect(entries.find(entry => entry.kind === 'bot/created')?.botName).toBe('店员 Bot')
    expect(entries.find(entry => entry.kind === 'run/queued')?.runId).toBe('RUN-1')
    expect(entries.find(entry => entry.kind === 'assistant/message')?.sessionId).toBe('matter-RUN-1-1')
    const sessionTurn = entries.find(entry => entry.kind === 'turn/end')
    expect(sessionTurn?.sessionId).toBeUndefined()
    expect(entries.find(entry => entry.kind === 'step/start')?.time).toBe(300)
    expect(entries.find(entry => entry.kind === 'user/message')?.time).toBe(0)
  })

  it('tolerates malformed payloads and defaults the optional session source', () => {
    const itemEvents = [
      itemEvent(1, 'item/updated', 'raw'),
      itemEvent(2, 'item/updated', { at: 'bad', actor: 4, item: 'bad', changed: 'bad' }),
      itemEvent(3, 'item/updated', { at: Number.NaN, item: { fields: 'bad' } }),
      itemEvent(4, 'item/updated', { item: { fields: { assignment: 'bad' } }, changed: [] }),
    ]
    const runEvents = [
      runEvent('run/failed', 1, 'raw'),
      runEvent('run/failed', 2, { at: Infinity, attempt: 'bad', error: 'bad', willRetry: 'yes', evidence: 'bad' }, {
        runId: undefined,
        botId: undefined,
        itemId: undefined,
      }),
      runEvent('run/started', 3, { at: 1, attempt: Number.NaN, sessionId: 2, actor: 3 }),
    ]
    const entries = toItemTimelineViewModel(itemEvents, runEvents)
    expect(entries).toHaveLength(7)
    const first = entries[0]
    expect(first?.time).toBe(0)
    expect(first?.actor).toBeUndefined()
    expect(first?.changed).toBeUndefined()
    expect(first?.itemStatus).toBeUndefined()
    expect(first?.assignee).toBeUndefined()
    expect(first?.runId).toBeUndefined()
    expect(first?.botId).toBeUndefined()
    expect(first?.itemId).toBe('ITM-1')
    expect(first?.errorCode).toBeUndefined()
    expect(first?.willRetry).toBeUndefined()
    expect(first?.evidence).toBeUndefined()
    expect(first?.attempt).toBeUndefined()
    const failedEvent = entries.find(entry => entry.kind === 'run/failed' && entry.seq === 2)
    expect(failedEvent?.time).toBe(0)
    expect(failedEvent?.runId).toBeUndefined()
    expect(failedEvent?.botId).toBeUndefined()
    expect(failedEvent?.itemId).toBeUndefined()
    expect(failedEvent?.attempt).toBeUndefined()
    expect(failedEvent?.willRetry).toBeUndefined()
    expect(failedEvent?.evidence).toBeUndefined()
  })
})

describe('toItemTimelineViewModel external source', () => {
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

  it('merges the optional fourth external source with item -> run -> external -> session tie order', () => {
    const itemEvents: StoredEvent[] = [
      itemEvent(1, 'item/created', { at: 200, actor: 'user:owner', item: { title: 'Matter', status: 'todo' } }),
    ]
    const runEvents: RunStoredEvent[] = [
      runEvent('run/queued', 1, { at: 200, actor: 'user:owner', attempt: 1 }),
    ]
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'assistant/message', seq: 1, time: 200, data: { sessionId: 'matter-RUN-1-1' } },
    ]
    const externalEvents: ExternalStoredEvent[] = [
      externalEvent(1, 'external/dispatched', {
        actor: 'user:owner',
        at: 200,
        executorId: 'EXT-1',
        deadlineAt: 999,
      }),
      externalEvent(2, 'external/accepted', { actor: 'external:EXT-1', at: 200, receiptSeq: 1 }),
      externalEvent(3, 'external/progress', {
        actor: 'external:EXT-1',
        at: 300,
        receiptSeq: 2,
        summary: 'half',
      }),
      externalEvent(4, 'external/completed', {
        actor: 'external:EXT-1',
        at: 400,
        receiptSeq: 3,
        summary: 'done',
        evidence: [
          { kind: 'text', label: 'Report', value: 'ok' },
          { kind: 'bogus', label: 'Bad', value: 'x' },
          'not-an-object',
        ],
      }),
      externalEvent(5, 'external/rejected', {
        actor: 'external:EXT-1',
        at: 500,
        receiptSeq: 4,
        summary: 'no',
        escalationError: 'item deleted',
      }),
      externalEvent(6, 'external/failed', {
        actor: 'external:EXT-1',
        at: 600,
        receiptSeq: 5,
      }),
      externalEvent(7, 'external/overdue', { actor: 'system', at: 700, deadlineAt: 999 }),
      externalEvent(8, 'external/escalated', {
        actor: 'system',
        at: 800,
        decisionItemId: 'ITM-9',
        reason: 'overdue',
      }),
    ]
    const entries = toItemTimelineViewModel(itemEvents, runEvents, sessionEvents, externalEvents)
    expect(entries.map(entry => `${entry.source}:${entry.kind}:${String(entry.seq)}`)).toEqual([
      'item:item/created:1',
      'run:run/queued:1',
      'external:external/dispatched:1',
      'external:external/accepted:2',
      'session:assistant/message:1',
      'external:external/progress:3',
      'external:external/completed:4',
      'external:external/rejected:5',
      'external:external/failed:6',
      'external:external/overdue:7',
      'external:external/escalated:8',
    ])
    const accepted = entries.find(entry => entry.kind === 'external/accepted')
    expect(accepted?.actor).toBe('external:EXT-1')
    expect(accepted?.taskId).toBe('TASK-1')
    expect(accepted?.executorId).toBe('EXT-1')
    expect(accepted?.receiptSeq).toBe(1)
    const completed = entries.find(entry => entry.kind === 'external/completed')
    expect(completed?.summary).toBe('done')
    expect(completed?.receiptSeq).toBe(3)
    expect(completed?.evidence).toHaveLength(1)
    expect(completed?.evidence?.[0]).toEqual({ kind: 'text', label: 'Report', value: 'ok' })
    const rejected = entries.find(entry => entry.kind === 'external/rejected')
    expect(rejected?.escalationError).toBe('item deleted')
    const escalated = entries.find(entry => entry.kind === 'external/escalated')
    expect(escalated?.decisionItemId).toBe('ITM-9')
    expect(escalated?.reason).toBe('overdue')
    const overdue = entries.find(entry => entry.kind === 'external/overdue')
    expect(overdue?.receiptSeq).toBeUndefined()
    expect(overdue?.time).toBe(700)
  })

  it('tolerates malformed external payloads and keeps old three-argument calls compatible', () => {
    const malformed = [
      externalEvent(1, 'external/progress', 'raw'),
      externalEvent(2, 'external/completed', { at: 'bad', actor: 7, evidence: 'bad' }, {
        taskId: 8,
        itemId: 9,
        executorId: 10,
      }),
    ]
    const entries = toItemTimelineViewModel([], [], [], malformed)
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      source: 'external',
      kind: 'external/progress',
      time: 0,
      taskId: 'TASK-1',
      executorId: 'EXT-1',
      itemId: 'ITM-1',
      receiptSeq: undefined,
      summary: undefined,
      evidence: undefined,
      actor: undefined,
    })
    expect(entries[1]).toMatchObject({
      source: 'external',
      kind: 'external/completed',
      time: 0,
      taskId: undefined,
      itemId: undefined,
      executorId: undefined,
      evidence: undefined,
    })
    const legacy = toItemTimelineViewModel(
      [itemEvent(1, 'item/created', { at: 1, item: { title: 'Legacy' } })],
      [],
    )
    expect(legacy.map(entry => entry.source)).toEqual(['item'])
  })
})

describe('toRunEvidenceViewModel', () => {
  it('merges run evidence with session deliverables and keeps all references', () => {
    const runs: Run[] = [
      run({
        id: 'RUN-1',
        evidence: [
          { kind: 'deliverable', label: 'Report', value: 'out/report.md' },
          { kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' },
        ],
      }),
      run({
        id: 'RUN-2',
        evidence: [
          { kind: 'deliverable', label: 'Duplicate', value: 'out/report.md' },
          { kind: 'deliverable', label: 'Summary', value: 'out/summary.md' },
        ],
      }),
    ]
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'deliverables/presented', seq: 1, time: 1, data: { files: [{ path: 'out/report.md', description: 'Report' }] } },
      { type: 'workspace/changes', seq: 2, time: 2, data: { files: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 0 }] } },
    ]
    const evidence = toRunEvidenceViewModel(runs, sessionEvents)
    expect(evidence.presented).toEqual([
      { path: 'out/report.md', description: 'Report' },
      { path: 'out/summary.md', description: 'Summary' },
    ])
    expect(evidence.changes).toHaveLength(1)
    expect(evidence.references).toHaveLength(4)
    expect(evidence.references[1]).toEqual({ kind: 'session', label: '会话记录', value: 'matter-RUN-1-1' })
  })
})
