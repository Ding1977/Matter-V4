// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { ExecutionPanel } from '../src/client/apply/views/ExecutionPanel.tsx'
import type {
  Bot,
  ExternalExecutor,
  ExternalTask,
  Item,
  MatterBotsClient,
  Run,
  RunStoredEvent,
} from '../src/client/contract/index.ts'
import { createMockBotsClient, createMockItemClient, RemoteClientError } from '../src/client/domain/index.ts'
import { byText, click, flush, mount, pressKey } from './component-harness.tsx'

const t = createTranslator()
const BOTS: readonly Bot[] = [
  { id: 'BOT-1', name: '店员 Bot', owner: 'user:owner', folder: 'clerk', preset: 'default', createdAt: 1, updatedAt: 1 },
  { id: 'BOT-2', name: '调研 Bot', owner: 'user:owner', folder: 'research', preset: 'default', createdAt: 2, updatedAt: 2 },
]
const EXECUTORS: readonly ExternalExecutor[] = [
  { id: 'EXT-1', name: '外部系统', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 },
]

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function assignedItem(assignee = 'BOT-1'): Item {
  return {
    id: 'ITM-1',
    title: 'Matter V4',
    status: 'todo',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: ['assignment'],
    fields: { assignment: { assignee } },
  }
}

function makeExternalTask(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    status: 'in_progress',
    deadlineAt: 1000,
    lastReceiptSeq: 1,
    evidence: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'RUN-1',
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'queued',
    attempts: 0,
    maxAttempts: 2,
    evidence: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

interface HarnessProps {
  readonly initialItem: Item
  readonly client?: MatterBotsClient
  readonly initialRuns?: readonly Run[]
  readonly bots?: readonly Bot[]
  readonly botsError?: string
  readonly onPoll?: () => void
  readonly onRunsSpy?: (runs: readonly Run[]) => void
  readonly onEventsSpy?: (events: readonly RunStoredEvent[]) => void
}

function Harness({
  initialItem,
  client,
  initialRuns = [],
  bots = BOTS,
  botsError,
  onPoll,
  onRunsSpy,
  onEventsSpy,
}: HarnessProps) {
  const [item, setItem] = useState<Item>(initialItem)
  const [runs, setRuns] = useState<readonly Run[]>(initialRuns)
  const [events, setEvents] = useState<readonly RunStoredEvent[]>([])
  return createElement(ExecutionPanel, {
    t,
    item,
    bots,
    runs,
    runEvents: events,
    ...(client === undefined ? {} : { client }),
    ...(botsError === undefined ? {} : { botsError }),
    ...(onPoll === undefined ? {} : { onPoll }),
    onItemChange: (updated: Item) => { setItem(updated) },
    onRunsChange: (next: readonly Run[]) => {
      setRuns(next)
      onRunsSpy?.(next)
    },
    onRunEventsChange: (next: readonly RunStoredEvent[]) => {
      setEvents(next)
      onEventsSpy?.(next)
    },
  })
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('ExecutionPanel', () => {
  it('renders unassigned, no-run, and disabled dispatch states statically', () => {
    const item: Item = {
      id: 'ITM-1',
      title: 'Matter V4',
      status: 'todo',
      rev: 1,
      createdAt: 1,
      updatedAt: 1,
      parentId: null,
      capabilities: [],
      fields: {},
    }
    const html = renderToStaticMarkup(createElement(ExecutionPanel, { t, item, bots: BOTS, runs: [] }))
    expect(html).toContain('data-matter-execution')
    expect(html).toContain(en['execution.title'])
    expect(html).toContain(en['execution.unassigned'])
    expect(html).toContain(en['execution.no_runs'])
    expect(html).toContain(en['execution.dispatch'])
    expect(html).toContain('disabled=""')
  })

  it('opens the assignee popover focusing the first bot, closes on Escape returning focus, and assigns on select', async () => {
    const items = createMockItemClient({
      items: [{
        id: 'ITM-1',
        title: 'Matter V4',
        status: 'todo',
        rev: 1,
        createdAt: 1,
        updatedAt: 1,
        parentId: null,
        capabilities: [],
        fields: {},
      }],
    })
    const client = createMockBotsClient({ items })
    const assignSpy = vi.spyOn(client, 'assign')
    const mounted = await mount(createElement(Harness, { initialItem: assignedItem(), client }))
    const trigger = mounted.container.querySelector('[data-assignee-chip]')
    expect(trigger?.textContent).toContain('店员 Bot')
    await click(trigger)
    await flush()
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const options = Array.from(document.querySelectorAll('[data-bot-option]'))
    expect(options).toHaveLength(2)
    expect(document.activeElement).toBe(options[0])
    await pressKey(document, 'Escape')
    await flush()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    await click(trigger)
    await flush()
    await click(document.querySelector('[data-bot-option="BOT-2"]'))
    await flush()
    expect(assignSpy).toHaveBeenCalledWith('ITM-1', { botId: 'BOT-2' })
    expect(mounted.container.querySelector('[data-assignee-chip]')?.textContent).toContain('调研 Bot')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(mounted.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(false)
    await mounted.unmount()
  })

  it('shows empty picker hints and assign or dispatch errors', async () => {
    const failingAssign: MatterBotsClient = {
      listBots: vi.fn(async () => []),
      listRuns: vi.fn(async () => ({ runs: [] })),
      assign: vi.fn(async () => { throw new RemoteClientError('bot/not-found', 'missing bot') }),
      dispatch: vi.fn(async () => { throw new RemoteClientError('bot/run-active', 'active') }),
      getRun: vi.fn(async () => null),
      events: vi.fn(async () => ({ events: [] })),
    }
    const emptyBots = await mount(createElement(ExecutionPanel, {
      t,
      item: assignedItem(),
      bots: [],
      runs: [],
      client: failingAssign,
    }))
    await click(emptyBots.container.querySelector('[data-assignee-chip]'))
    await flush()
    expect(document.querySelector('[data-bot-picker]')?.textContent).toContain(en['execution.no_bots'])
    await pressKey(document, 'Escape')
    await emptyBots.unmount()

    const withErrorProp = await mount(createElement(ExecutionPanel, {
      t,
      item: assignedItem(),
      bots: [],
      runs: [],
      client: failingAssign,
      botsError: en['execution.bots_error'],
    }))
    expect(withErrorProp.container.querySelector('[data-execution-bots-error]')?.textContent)
      .toBe(en['execution.bots_error'])
    await click(withErrorProp.container.querySelector('[data-assignee-chip]'))
    await flush()
    expect(document.querySelector('[data-bot-picker]')?.textContent).toContain(en['execution.bots_error'])
    await pressKey(document, 'Escape')
    await withErrorProp.unmount()

    const assignFailure = await mount(createElement(Harness, { initialItem: assignedItem(), client: failingAssign }))
    await click(assignFailure.container.querySelector('[data-assignee-chip]'))
    await flush()
    await click(document.querySelector('[data-bot-option="BOT-1"]'))
    await flush()
    expect(assignFailure.container.querySelector('[data-execution-error="bot/not-found"]')?.textContent)
      .toContain('Action failed: bot/not-found')
    expect(assignFailure.container.querySelector('[data-execution-error="bot/not-found"]')?.textContent)
      .toContain('missing bot')
    await assignFailure.unmount()

    const dispatchFailure = await mount(createElement(Harness, { initialItem: assignedItem(), client: failingAssign }))
    await click(dispatchFailure.container.querySelector('[data-execution-dispatch]'))
    await flush()
    expect(dispatchFailure.container.querySelector('[data-execution-error="bot/run-active"]')?.textContent)
      .toContain('Action failed: bot/run-active')
    await dispatchFailure.unmount()

    const nonErrorClient: MatterBotsClient = {
      ...failingAssign,
      assign: vi.fn(async () => { throw 'raw-failure' }),
    }
    const rawFailure = await mount(createElement(Harness, { initialItem: assignedItem(), client: nonErrorClient }))
    await click(rawFailure.container.querySelector('[data-assignee-chip]'))
    await flush()
    await click(document.querySelector('[data-bot-option="BOT-1"]'))
    await flush()
    expect(rawFailure.container.querySelector('[data-execution-error="client/error"]')?.textContent)
      .toContain('raw-failure')
    await rawFailure.unmount()
  })

  it('disables dispatch while a run is active or no client is present', async () => {
    const active = makeRun({ status: 'running', attempts: 1, sessionId: 'matter-RUN-1-1' })
    const mounted = await mount(createElement(ExecutionPanel, {
      t,
      item: assignedItem(),
      bots: BOTS,
      runs: [active],
    }))
    const button = mounted.container.querySelector('[data-execution-dispatch]')
    expect(button?.hasAttribute('disabled')).toBe(true)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('running')
    expect(mounted.container.querySelector('[data-execution-status]')?.textContent).toContain(en['bot_status.running'])
    expect(mounted.container.querySelector('[data-execution-status]')?.textContent).toContain('Attempt 1/2')
    expect(mounted.container.querySelector('[data-execution-latest]')?.textContent).toContain('Session matter-RUN-1-1')
    await mounted.unmount()
  })

  it('shows the external executor and status and disables Bot dispatch while an external task is active', async () => {
    const items = createMockItemClient({ items: [assignedItem()] })
    const client = createMockBotsClient({ items })
    const mounted = await mount(createElement(ExecutionPanel, {
      t,
      item: assignedItem(),
      bots: BOTS,
      runs: [],
      client,
      executors: EXECUTORS,
      externalTasks: [makeExternalTask({
        summary: '正在核对',
        evidence: [{ kind: 'text', label: '报告', value: '验收通过' }],
      })],
    }))
    const chip = mounted.container.querySelector('[data-assignee-chip]')
    expect(chip?.textContent).toContain('外部系统')
    expect(chip?.hasAttribute('disabled')).toBe(true)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status'))
      .toBe('in_progress')
    expect(mounted.container.querySelector('[data-execution-external-status="in_progress"]')?.textContent)
      .toBe(en['external.status.in_progress'])
    expect(mounted.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(true)
    const latest = mounted.container.querySelector('[data-execution-external-task="TASK-1"]')
    expect(latest?.textContent).toContain('Task TASK-1')
    expect(latest?.textContent).toContain('正在核对')
    expect(latest?.textContent).toContain('Wrote back 1 evidence items')
    await click(chip)
    await flush()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await mounted.unmount()
  })

  it('keeps the original Bot execution behavior when external tasks are absent or terminal', async () => {
    const items = createMockItemClient({ items: [assignedItem()] })
    const client = createMockBotsClient({ items })
    const terminal = await mount(createElement(ExecutionPanel, {
      t,
      item: assignedItem(),
      bots: BOTS,
      runs: [],
      client,
      executors: EXECUTORS,
      externalTasks: [makeExternalTask({ status: 'completed' })],
    }))
    const chip = terminal.container.querySelector('[data-assignee-chip]')
    expect(chip?.textContent).toContain('店员 Bot')
    expect(chip?.hasAttribute('disabled')).toBe(false)
    expect(terminal.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('none')
    expect(terminal.container.querySelector('[data-execution-status]')?.textContent)
      .toContain(en['execution.no_runs'])
    expect(terminal.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(false)
    await terminal.unmount()

    const absent = await mount(createElement(ExecutionPanel, {
      t,
      item: assignedItem(),
      bots: BOTS,
      runs: [],
      client,
    }))
    expect(absent.container.querySelector('[data-assignee-chip]')?.textContent).toContain('店员 Bot')
    expect(absent.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(false)
    await absent.unmount()
  })

  it('dispatches, polls every second to terminal status, then stops polling', async () => {
    vi.useFakeTimers()
    const items = createMockItemClient({
      items: [{
        ...assignedItem(),
        capabilities: ['assignment'],
        fields: { assignment: { assignee: 'BOT-1' } },
      }],
    })
    const client = createMockBotsClient({ items, now: () => 100 })
    const getRunSpy = vi.spyOn(client, 'getRun')
    const eventsSpy = vi.spyOn(client, 'events')
    const onPoll = vi.fn()
    const onRunsSpy = vi.fn()
    const onEventsSpy = vi.fn()
    const mounted = await mount(createElement(Harness, {
      initialItem: assignedItem(),
      client,
      onPoll,
      onRunsSpy,
      onEventsSpy,
    }))
    await click(mounted.container.querySelector('[data-execution-dispatch]'))
    await advance(0)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('queued')
    expect(onRunsSpy).toHaveBeenCalled()
    expect(getRunSpy).toHaveBeenCalledWith('RUN-1')
    expect(eventsSpy).toHaveBeenCalledWith({ itemId: 'ITM-1', since: 0 })
    expect(onPoll).toHaveBeenCalledTimes(1)
    expect(onEventsSpy).toHaveBeenLastCalledWith([
      expect.objectContaining({ kind: 'run/queued', seq: 1 }),
    ])

    await client.advanceRun('RUN-1')
    await advance(1000)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('running')
    expect(mounted.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(true)
    expect(onEventsSpy).toHaveBeenLastCalledWith([
      expect.objectContaining({ kind: 'run/queued', seq: 1 }),
      expect.objectContaining({ kind: 'run/started', seq: 2 }),
    ])

    await client.advanceRun('RUN-1')
    await advance(1000)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('succeeded')
    expect(mounted.container.textContent).toContain(en['bot_status.succeeded'])
    expect(mounted.container.textContent).toContain('Attempt 1/2')
    expect(mounted.container.querySelector('[data-execution-latest]')?.textContent)
      .toContain('Wrote back 1 evidence items')
    expect(mounted.container.querySelector('[data-execution-latest]')?.textContent)
      .toContain('Session matter-RUN-1-1')
    const callsAtTerminal = getRunSpy.mock.calls.length
    await advance(3000)
    expect(getRunSpy.mock.calls.length).toBe(callsAtTerminal)
    expect(mounted.container.querySelector('[data-execution-dispatch]')?.hasAttribute('disabled')).toBe(false)
    await mounted.unmount()
  })

  it('keeps polling after a failed tick and shows an already-terminal latest run', async () => {
    vi.useFakeTimers()
    const client: MatterBotsClient = {
      listBots: vi.fn(async () => BOTS),
      listRuns: vi.fn(async () => ({ runs: [] })),
      assign: vi.fn(),
      dispatch: vi.fn(async () => makeRun({ status: 'queued' })),
      getRun: vi.fn(async () => makeRun({
        status: 'succeeded',
        attempts: 1,
        sessionId: 'matter-RUN-1-1',
        evidence: [{ kind: 'text', label: 'Note', value: 'ok' }],
      })),
      events: vi.fn(async () => ({ events: [] })),
    }
    const mounted = await mount(createElement(Harness, { initialItem: assignedItem(), client, initialRuns: [makeRun({ status: 'queued' })] }))
    await advance(0)
    expect(mounted.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('succeeded')
    expect(mounted.container.querySelector('[data-execution-latest]')?.textContent).toContain('Wrote back 1 evidence items')
    await mounted.unmount()

    let failingCalls = 0
    const failedTick = await mount(createElement(Harness, { initialItem: assignedItem(), client: {
      ...client,
      getRun: vi.fn(async () => {
        failingCalls += 1
        if (failingCalls === 1) return makeRun({ status: 'running', attempts: 1, sessionId: 'matter-RUN-1-1' })
        throw new Error('offline')
      }),
    }, initialRuns: [makeRun({ status: 'queued' })] }))
    await advance(0)
    expect(failedTick.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('running')
    await advance(1000)
    expect(failedTick.container.querySelector('[data-execution-status]')?.getAttribute('data-execution-status')).toBe('running')
    await failedTick.unmount()
  })
})
