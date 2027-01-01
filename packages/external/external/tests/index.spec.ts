import { describe, expect, it } from 'vitest'
import * as domain from '../src/index.ts'

describe('@matter/external public entry', () => {
  it('re-exports error codes, constants, helpers, stores, and services', () => {
    expect(domain.EXTERNAL_ERROR_CODES).toHaveLength(9)
    expect(domain.EXTERNAL_LIMITS.defaultDeadlineMs).toBe(86400000)
    expect(domain.EXTERNAL_LIMITS.summaryMaxBytes).toBe(4096)
    expect(domain.EXTERNAL_OWNER).toBe('user:owner')
    expect(domain.EXTERNAL_SYSTEM_ACTOR).toBe('system')
    expect(domain.EXECUTOR_TYPES).toEqual(['human', 'robot', 'system'])
    expect(domain.RECEIPT_STATUSES).toEqual(['accepted', 'in_progress', 'completed', 'rejected', 'failed'])
    expect(domain.EXTERNAL_TASK_STATUSES).toContain('overdue')
    expect(domain.EXTERNAL_EVENT_KINDS).toEqual([
      'external/dispatched',
      'external/accepted',
      'external/progress',
      'external/completed',
      'external/rejected',
      'external/failed',
      'external/overdue',
      'external/escalated',
    ])
    expect(domain.isExecutorType('robot')).toBe(true)
    expect(domain.isExecutorType('alien')).toBe(false)
    expect(domain.isExecutorType(1)).toBe(false)
    expect(domain.isReceiptStatus('completed')).toBe(true)
    expect(domain.isReceiptStatus('overdue')).toBe(false)
    expect(domain.isReceiptStatus(1)).toBe(false)
    expect(domain.isExternalTaskStatus('dispatched')).toBe(true)
    expect(domain.isExternalTaskStatus('bogus')).toBe(false)
    expect(domain.isExternalTaskStatus(1)).toBe(false)
    expect(domain.isActiveTask('dispatched')).toBe(true)
    expect(domain.isActiveTask('completed')).toBe(false)
    expect(domain.isTerminalTask('overdue')).toBe(true)
    expect(domain.isTerminalTask('in_progress')).toBe(false)
    expect(domain.canTransitionTask('dispatched', 'completed')).toBe(true)
    expect(domain.canTransitionTask('in_progress', 'accepted')).toBe(false)
    expect(domain.canTransitionTask('completed', 'in_progress')).toBe(false)
    expect(domain.EVIDENCE_KINDS).toEqual(['deliverable', 'session', 'text'])
    expect(domain.MemoryExternalStore).toBeDefined()
    expect(domain.MemoryExternalTaskStore).toBeDefined()
    expect(domain.ExecutorService).toBeDefined()
    expect(domain.TaskService).toBeDefined()
    expect(domain.ReceiptService).toBeDefined()
    expect(domain.buildExternalEscalationDecision).toBeDefined()
    expect(domain.generateReceiptToken).toBeDefined()
    expect(domain.hashReceiptToken).toBeDefined()
  })
})