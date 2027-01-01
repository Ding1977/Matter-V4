import { describe, expect, it } from 'vitest'
import { buildEscalationDecision, truncateChars, truncateUtf8Bytes, willRetry } from '../src/escalation.ts'
import type { Item } from '@matter/item'
import type { Run } from '../src/types.ts'
import { canTransitionRun, isActiveRun, isRunStatus, RUN_STATUSES } from '../src/types.ts'

function item(title: string): Item {
  return {
    id: 'ITM-1',
    title,
    status: 'in_progress',
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: ['assignment'],
    fields: { assignment: { assignee: 'BOT-3' } },
  }
}

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 'RUN-7',
    itemId: 'ITM-1',
    botId: 'BOT-3',
    status: 'running',
    attempts: 2,
    maxAttempts: 2,
    evidence: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe('retry and escalation pure functions', () => {
  it('decides whether to retry from attempts and maxAttempts', () => {
    expect(willRetry(1, 2)).toBe(true)
    expect(willRetry(2, 2)).toBe(false)
    expect(willRetry(2, 5)).toBe(true)
  })

  it('truncates characters and UTF-8 bytes without splitting code points', () => {
    expect(truncateChars('abcdef', 6)).toBe('abcdef')
    expect(truncateChars('abcdef', 4)).toBe('abcd')
    expect(truncateUtf8Bytes('abc', 3)).toBe('abc')
    expect(truncateUtf8Bytes('abc中文', 4)).toBe('abc')
    expect(truncateUtf8Bytes('中文', 4)).toBe('中')
    expect(truncateUtf8Bytes('中文', 6)).toBe('中文')
  })

  it('builds the escalation decision fields, actor, and truncated title', () => {
    const plan = buildEscalationDecision({
      item: item('Fix the bug'),
      run: run(),
      error: { code: 'worker/failed', message: 'boom' },
      sessionId: 'matter-RUN-7-2',
    })
    expect(plan).toEqual({
      title: '升级：Fix the bug',
      capabilities: ['decision'],
      actor: 'bot:BOT-3',
      fields: {
        kind: 'decision',
        prompt: 'ITM-1 的执行失败：worker/failed boom（run: RUN-7, session: matter-RUN-7-2）',
        options: ['retry', 'cancel'],
        recommended: 'retry',
        sessionId: 'matter-RUN-7-2',
      },
    })
    const longTitle = buildEscalationDecision({
      item: item('x'.repeat(500)),
      run: run(),
      error: { code: 'worker/timeout', message: 'slow' },
      sessionId: 's',
    })
    expect(longTitle.title).toHaveLength(500)
    expect(longTitle.title.startsWith('升级：')).toBe(true)
  })
})

describe('Run status helpers', () => {
  it('validates statuses, transitions, and active state', () => {
    for (const status of RUN_STATUSES) {
      expect(isRunStatus(status)).toBe(true)
    }
    expect(isRunStatus('bogus')).toBe(false)
    expect(isRunStatus(5)).toBe(false)
    expect(canTransitionRun('queued', 'running')).toBe(true)
    expect(canTransitionRun('queued', 'succeeded')).toBe(false)
    expect(canTransitionRun('running', 'succeeded')).toBe(true)
    expect(canTransitionRun('running', 'queued')).toBe(true)
    expect(canTransitionRun('running', 'failed')).toBe(true)
    expect(canTransitionRun('failed', 'escalated')).toBe(true)
    expect(canTransitionRun('failed', 'running')).toBe(false)
    expect(canTransitionRun('succeeded', 'running')).toBe(false)
    expect(canTransitionRun('escalated', 'failed')).toBe(false)
    expect(isActiveRun(run({ status: 'queued' }))).toBe(true)
    expect(isActiveRun(run({ status: 'running' }))).toBe(true)
    expect(isActiveRun(run({ status: 'succeeded' }))).toBe(false)
  })
})
