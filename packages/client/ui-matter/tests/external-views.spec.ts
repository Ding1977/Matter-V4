import { describe, expect, it } from 'vitest'
import type { ExternalExecutor, ExternalTask } from '../src/client/contract/index.ts'
import {
  toExternalExecutionViewModel,
  toExternalTaskViewModel,
} from '../src/client/domain/index.ts'

const EXECUTORS: readonly ExternalExecutor[] = [
  { id: 'EXT-1', name: '外部系统', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 },
  { id: 'EXT-2', name: '验收机器人', type: 'robot', owner: 'user:owner', createdAt: 2, updatedAt: 2 },
]

function task(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    status: 'dispatched',
    deadlineAt: 1000,
    lastReceiptSeq: 0,
    evidence: [],
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  }
}

describe('toExternalTaskViewModel', () => {
  it('resolves the executor name and type and flags active tasks', () => {
    const evidence = [{ kind: 'text' as const, label: 'Note', value: 'ok' }]
    const view = toExternalTaskViewModel(task({
      status: 'in_progress',
      summary: 'working',
      escalationItemId: 'ITM-9',
      evidence,
      lastReceiptSeq: 2,
    }), EXECUTORS)
    expect(view).toEqual({
      taskId: 'TASK-1',
      itemId: 'ITM-1',
      executorId: 'EXT-1',
      executorName: '外部系统',
      executorType: 'system',
      status: 'in_progress',
      active: true,
      deadlineAt: 1000,
      lastReceiptSeq: 2,
      summary: 'working',
      evidence,
      escalationItemId: 'ITM-9',
    })
  })

  it('falls back to the raw executor id and marks terminal tasks inactive', () => {
    const view = toExternalTaskViewModel(task({ executorId: 'EXT-404', status: 'completed' }), EXECUTORS)
    expect(view.executorName).toBe('EXT-404')
    expect(view.executorType).toBeUndefined()
    expect(view.active).toBe(false)
    const accepted = toExternalTaskViewModel(task({ status: 'accepted', executorId: 'EXT-2' }), EXECUTORS)
    expect(accepted.executorName).toBe('验收机器人')
    expect(accepted.executorType).toBe('robot')
    expect(accepted.active).toBe(true)
  })
})

describe('toExternalExecutionViewModel', () => {
  it('picks the newest active task and latest task for the Item only', () => {
    const tasks = [
      task({ id: 'TASK-1', status: 'completed', createdAt: 5 }),
      task({ id: 'TASK-2', status: 'accepted', createdAt: 10 }),
      task({ id: 'TASK-10', status: 'dispatched', createdAt: 10 }),
      task({ id: 'TASK-3', itemId: 'ITM-2', status: 'in_progress', createdAt: 99, executorId: 'EXT-2' }),
    ]
    const model = toExternalExecutionViewModel('ITM-1', tasks, EXECUTORS)
    expect(model.hasActiveTask).toBe(true)
    expect(model.latestTask?.taskId).toBe('TASK-10')
    expect(model.activeTask?.taskId).toBe('TASK-10')
    expect(model.activeTask?.executorName).toBe('外部系统')
    expect(model.activeTask?.status).toBe('dispatched')
  })

  it('returns the latest terminal task without an active task and handles empty inputs', () => {
    const tasks = [
      task({ id: 'TASK-1', status: 'failed', createdAt: 20 }),
      task({ id: 'TASK-2', status: 'completed', createdAt: 10 }),
    ]
    const model = toExternalExecutionViewModel('ITM-1', tasks, EXECUTORS)
    expect(model.activeTask).toBeUndefined()
    expect(model.hasActiveTask).toBe(false)
    expect(model.latestTask?.taskId).toBe('TASK-1')
    expect(model.latestTask?.status).toBe('failed')

    const empty = toExternalExecutionViewModel('ITM-9', tasks, EXECUTORS)
    expect(empty.activeTask).toBeUndefined()
    expect(empty.latestTask).toBeUndefined()
    expect(empty.hasActiveTask).toBe(false)
  })
})
