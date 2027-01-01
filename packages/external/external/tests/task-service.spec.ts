import { describe, expect, it } from 'vitest'
import { hashReceiptToken } from '../src/token.ts'
import { TaskService } from '../src/task-service.ts'
import { createClock, createDomain, createExecutor, createItem, codeOf, sampleTask } from './helpers.ts'

describe('TaskService dispatch', () => {
  it('creates a dispatched task with defaults, returns one-time token, emits event, and advances Item', () => {
    const clock = createClock(2000)
    const domain = createDomain(clock.now)
    createExecutor(domain, { name: 'Robot', type: 'robot' })
    const item = createItem(domain, 'Deliver package')
    const result = domain.taskService.dispatch(item.id, { executorId: 'EXT-1', instructions: 'do it' }, 'user:owner')
    expect(result.task).toEqual({
      id: 'TASK-1',
      itemId: item.id,
      executorId: 'EXT-1',
      status: 'dispatched',
      instructions: 'do it',
      deadlineAt: 2000 + 86400000,
      lastReceiptSeq: 0,
      evidence: [],
      createdAt: 2000,
      updatedAt: 2000,
    })
    expect(result.receiptToken).toHaveLength(43)
    expect(JSON.stringify(result.task)).not.toContain(result.receiptToken)
    expect(domain.tasks.getTaskIdByTokenHash(hashReceiptToken(result.receiptToken))).toBe('TASK-1')
    expect(domain.taskService.getTask('TASK-1')).toEqual(result.task)
    expect(domain.taskService.events().events).toEqual([
      {
        seq: 1,
        kind: 'external/dispatched',
        taskId: 'TASK-1',
        itemId: item.id,
        executorId: 'EXT-1',
        payload: {
          actor: 'user:owner',
          at: 2000,
          executorId: 'EXT-1',
          deadlineAt: 2000 + 86400000,
          instructions: 'do it',
        },
      },
    ])
    expect(JSON.stringify(domain.taskService.events())).not.toContain(result.receiptToken)
    expect(domain.items.get(item.id)?.status).toBe('in_progress')
    expect(domain.itemEvents.at(-1)).toMatchObject({
      kind: 'item/updated',
      payload: { actor: 'user:owner', changed: ['status'] },
    })
  })

  it('accepts an explicit deadline and omits optional instructions', () => {
    const clock = createClock(3000)
    const domain = createDomain(clock.now)
    createExecutor(domain)
    const item = createItem(domain)
    const result = domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 5000 }, 'user:owner')
    expect(result.task.deadlineAt).toBe(5000)
    expect('instructions' in result.task).toBe(false)
    expect('instructions' in domain.taskService.events().events[0].payload).toBe(false)
    const long = createItem(domain, 'Long')
    const longResult = domain.taskService.dispatch(long.id, { executorId: 'EXT-1', instructions: 'x'.repeat(2000) }, 'user:owner')
    expect(longResult.task.instructions).toHaveLength(2000)
  })

  it('advances todo and backlog Items on dispatch', () => {
    for (const status of ['todo', 'backlog'] as const) {
      const domain = createDomain()
      createExecutor(domain)
      const item = createItem(domain, status, { status })
      domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
      expect(domain.items.get(item.id)?.status).toBe('in_progress')
    }
  })

  it('does not modify assignment and leaves terminal or in_review Items unchanged', () => {
    const domain = createDomain()
    createExecutor(domain)
    const assigned = createItem(domain, 'Assigned', {
      capabilities: ['assignment'],
      fields: { assignment: { assignee: 'BOT-1' } },
    })
    const result = domain.taskService.dispatch(assigned.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(result.task.itemId).toBe(assigned.id)
    const after = domain.items.get(assigned.id)
    expect(after?.fields.assignment).toEqual({ assignee: 'BOT-1' })
    expect(after?.status).toBe('in_progress')

    const canceled = createItem(domain, 'Canceled', { status: 'canceled' })
    const done = createItem(domain, 'Done', { status: 'done' })
    const duplicate = createItem(domain, 'Duplicate', { status: 'duplicate' })
    const inReview = createItem(domain, 'Review', { status: 'in_review' })
    const eventsBefore = domain.itemEvents.length
    const canceledResult = domain.taskService.dispatch(canceled.id, { executorId: 'EXT-1' }, 'user:owner')
    const doneResult = domain.taskService.dispatch(done.id, { executorId: 'EXT-1' }, 'user:owner')
    const duplicateResult = domain.taskService.dispatch(duplicate.id, { executorId: 'EXT-1' }, 'user:owner')
    const reviewResult = domain.taskService.dispatch(inReview.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(canceledResult.task.itemId).toBe(canceled.id)
    expect(doneResult.task.itemId).toBe(done.id)
    expect(duplicateResult.task.itemId).toBe(duplicate.id)
    expect(reviewResult.task.itemId).toBe(inReview.id)
    expect(domain.items.get(canceled.id)?.status).toBe('canceled')
    expect(domain.items.get(done.id)?.status).toBe('done')
    expect(domain.items.get(duplicate.id)?.status).toBe('duplicate')
    expect(domain.items.get(inReview.id)?.status).toBe('in_review')
    expect(domain.itemEvents.length).toBe(eventsBefore)
  })

  it('rejects missing Items, invalid executor ids, and unknown executors', () => {
    const domain = createDomain()
    createExecutor(domain)
    const item = createItem(domain)
    expect(codeOf(() => domain.taskService.dispatch('ITM-99', { executorId: 'EXT-1' }, 'user:owner')))
      .toEqual({ code: 'item/not-found', details: { itemId: 'ITM-99' } })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: '' }, 'user:owner')))
      .toEqual({ code: 'external/invalid', details: { field: 'executorId', reason: 'executorId must be a non-empty string' } })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 5 as never }, 'user:owner')).details)
      .toEqual({ field: 'executorId', reason: 'executorId must be a non-empty string' })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-9' }, 'user:owner')))
      .toEqual({ code: 'external/executor-not-found', details: { executorId: 'EXT-9' } })
  })

  it('rejects a second dispatch while any active task exists and checks active before inputs', () => {
    const domain = createDomain()
    createExecutor(domain)
    const item = createItem(domain)
    const first = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', instructions: 4 as never }, 'user:owner')))
      .toEqual({ code: 'external/task-active', details: { itemId: item.id, taskId: first.task.id } })

    for (const status of ['accepted', 'in_progress'] as const) {
      const domain2 = createDomain()
      createExecutor(domain2)
      const target = createItem(domain2)
      domain2.tasks.insertTask(sampleTask({ id: 'TASK-7', itemId: target.id, status }), [])
      expect(codeOf(() => domain2.taskService.dispatch(target.id, { executorId: 'EXT-1' }, 'user:owner')))
        .toEqual({ code: 'external/task-active', details: { itemId: target.id, taskId: 'TASK-7' } })
    }
  })

  it('rejects invalid instructions and deadlines', () => {
    const clock = createClock(1000)
    const domain = createDomain(clock.now)
    createExecutor(domain)
    const item = createItem(domain)
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', instructions: 4 as never }, 'user:owner')).details)
      .toEqual({ field: 'instructions', reason: 'instructions must be a string' })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', instructions: 'x'.repeat(2001) }, 'user:owner')).details)
      .toEqual({ field: 'instructions', reason: 'instructions must be at most 2000 characters' })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 'soon' as never }, 'user:owner')).details)
      .toEqual({ field: 'deadlineAt', reason: 'deadlineAt must be a finite integer' })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 1.5 }, 'user:owner')).details)
      .toEqual({ field: 'deadlineAt', reason: 'deadlineAt must be a finite integer' })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 1000 }, 'user:owner')).details)
      .toEqual({ field: 'deadlineAt', reason: 'deadlineAt must be greater than the current time' })
    expect(codeOf(() => domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 999 }, 'user:owner')).details)
      .toEqual({ field: 'deadlineAt', reason: 'deadlineAt must be greater than the current time' })
    expect(domain.tasks.listTasks().tasks).toEqual([])
    expect(domain.taskService.events().events).toEqual([])
  })

  it('allocates TASK ids across paged stores and ignores non-TASK ids', () => {
    const domain = createDomain()
    createExecutor(domain)
    const item = createItem(domain)
    for (let n = 1; n <= 501; n += 1) {
      domain.tasks.insertTask(sampleTask({ id: `TASK-${n}`, itemId: 'OTHER', createdAt: 100, updatedAt: 100 }), [])
    }
    domain.tasks.insertTask(sampleTask({ id: 'LEGACY', itemId: 'OTHER', createdAt: 100, updatedAt: 100 }), [])
    const result = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(result.task.id).toBe('TASK-502')

    const other = createDomain()
    createExecutor(other)
    const target = createItem(other)
    other.tasks.insertTask(sampleTask({ id: 'TASK-9', itemId: 'OTHER', createdAt: 50, updatedAt: 50 }), [])
    other.tasks.insertTask(sampleTask({ id: 'TASK-2', itemId: 'OTHER', createdAt: 50, updatedAt: 50 }), [])
    expect(other.taskService.dispatch(target.id, { executorId: 'EXT-1' }, 'user:owner').task.id).toBe('TASK-10')
  })

  it('uses the default clock when none is injected', () => {
    const domain = createDomain()
    createExecutor(domain)
    const item = createItem(domain)
    const service = new TaskService({
      items: domain.items,
      executors: domain.executors,
      tasks: domain.tasks,
    })
    const result = service.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(result.task.createdAt).toBeGreaterThan(0)
    expect(result.task.deadlineAt).toBe(result.task.createdAt + 86400000)
  })
})

describe('TaskService queries', () => {
  it('reads tasks by id and returns null for malformed or missing ids', () => {
    const domain = createDomain()
    createExecutor(domain)
    const item = createItem(domain)
    const result = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(domain.taskService.getTask(result.task.id)).toEqual(result.task)
    expect(domain.taskService.getTask('TASK-99')).toBeNull()
    expect(domain.taskService.getTask('missing')).toBeNull()
    expect(domain.taskService.getTask('TASK-0')).toBeNull()
  })

  it('lists tasks and filters events through the service', () => {
    const domain = createDomain()
    createExecutor(domain, { name: 'A' })
    createExecutor(domain, { name: 'B' })
    const itemOne = createItem(domain, 'One')
    const itemTwo = createItem(domain, 'Two')
    const first = domain.taskService.dispatch(itemOne.id, { executorId: 'EXT-1' }, 'user:owner')
    const second = domain.taskService.dispatch(itemTwo.id, { executorId: 'EXT-2' }, 'user:owner')
    expect(domain.taskService.listTasks().tasks.map(task => task.id)).toEqual([second.task.id, first.task.id])
    expect(domain.taskService.listTasks({ itemId: itemOne.id }).tasks.map(task => task.id)).toEqual([first.task.id])
    expect(domain.taskService.events({ itemId: itemTwo.id }).events.map(event => event.taskId)).toEqual([second.task.id])
  })
})