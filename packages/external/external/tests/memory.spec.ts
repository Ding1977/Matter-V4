import { describe, expect, it } from 'vitest'
import { ExternalError } from '../src/errors.ts'
import { MemoryExternalTaskStore } from '../src/memory.ts'
import type { ExternalTask, NewExternalEvent } from '../src/types.ts'
import { sampleTask } from './helpers.ts'

function dispatchedEvent(task: ExternalTask, at = 1): NewExternalEvent<'external/dispatched'> {
  return {
    kind: 'external/dispatched',
    taskId: task.id,
    itemId: task.itemId,
    executorId: task.executorId,
    payload: { actor: 'user:owner', at, executorId: task.executorId, deadlineAt: task.deadlineAt },
  }
}

describe('MemoryExternalTaskStore task listing', () => {
  it('filters, sorts newest first with id tie-breaking, and pages with cursors', () => {
    const store = new MemoryExternalTaskStore()
    store.insertTask(sampleTask({ id: 'TASK-1', itemId: 'ITM-1', executorId: 'EXT-1', createdAt: 10, updatedAt: 10 }), [])
    store.insertTask(sampleTask({ id: 'TASK-2', itemId: 'ITM-1', executorId: 'EXT-2', status: 'in_progress', createdAt: 20, updatedAt: 20 }), [])
    store.insertTask(sampleTask({ id: 'TASK-3', itemId: 'ITM-2', executorId: 'EXT-1', createdAt: 20, updatedAt: 20 }), [])
    store.insertTask(sampleTask({ id: 'TASK-4', itemId: 'ITM-2', executorId: 'EXT-1', status: 'completed', createdAt: 30, updatedAt: 30 }), [])

    expect(store.listTasks().tasks.map(task => task.id)).toEqual(['TASK-4', 'TASK-3', 'TASK-2', 'TASK-1'])
    expect(store.listTasks({ itemId: 'ITM-1' }).tasks.map(task => task.id)).toEqual(['TASK-2', 'TASK-1'])
    expect(store.listTasks({ executorId: 'EXT-2' }).tasks.map(task => task.id)).toEqual(['TASK-2'])
    expect(store.listTasks({ status: 'dispatched' }).tasks.map(task => task.id)).toEqual(['TASK-3', 'TASK-1'])
    expect(store.listTasks({ itemId: 'ITM-X' }).tasks).toEqual([])
    expect(store.listTasks({ itemId: 'ITM-2', executorId: 'EXT-1', status: 'dispatched' }).tasks.map(task => task.id))
      .toEqual(['TASK-3'])

    const firstPage = store.listTasks({ limit: 2 })
    expect(firstPage.tasks.map(task => task.id)).toEqual(['TASK-4', 'TASK-3'])
    expect(firstPage.next).toBeDefined()
    const secondPage = store.listTasks({ limit: 2, cursor: firstPage.next })
    expect(secondPage.tasks.map(task => task.id)).toEqual(['TASK-2', 'TASK-1'])
    expect(secondPage.next).toBeUndefined()

    const sameTime = new MemoryExternalTaskStore()
    sameTime.insertTask(sampleTask({ id: 'TASK-1', createdAt: 5, updatedAt: 5 }), [])
    sameTime.insertTask(sampleTask({ id: 'TASK-2', createdAt: 5, updatedAt: 5 }), [])
    const tiePage = sameTime.listTasks({ limit: 1 })
    expect(tiePage.tasks.map(task => task.id)).toEqual(['TASK-2'])
    const tieSecond = sameTime.listTasks({ limit: 1, cursor: tiePage.next })
    expect(tieSecond.tasks.map(task => task.id)).toEqual(['TASK-1'])
    expect(tieSecond.next).toBeUndefined()
  })

  it('rejects invalid limits, statuses, and cursors', () => {
    const store = new MemoryExternalTaskStore()
    store.insertTask(sampleTask({ id: 'TASK-1' }), [])
    expect(() => store.listTasks({ limit: 0 })).toThrow(ExternalError)
    expect(() => store.listTasks({ limit: 501 })).toThrow(ExternalError)
    expect(() => store.listTasks({ limit: 1.5 })).toThrow(ExternalError)
    expect(() => store.listTasks({ status: 'bogus' as never })).toThrow(ExternalError)
    const badCursors = [
      'not-base64-json',
      Buffer.from('{}', 'utf8').toString('base64url'),
      Buffer.from('[1]', 'utf8').toString('base64url'),
      Buffer.from('["x","TASK-1"]', 'utf8').toString('base64url'),
      Buffer.from('[null,"TASK-1"]', 'utf8').toString('base64url'),
      Buffer.from('[1e999,"TASK-1"]', 'utf8').toString('base64url'),
      Buffer.from('[1,5]', 'utf8').toString('base64url'),
    ]
    for (const cursor of badCursors) {
      expect(() => store.listTasks({ cursor })).toThrow(ExternalError)
    }
  })
})

describe('MemoryExternalTaskStore event stream', () => {
  it('appends events with monotonic seq and filters by item, executor, task, since, and limit', () => {
    const store = new MemoryExternalTaskStore()
    const taskOne = sampleTask({ id: 'TASK-1', itemId: 'ITM-1', executorId: 'EXT-1' })
    const taskTwo = sampleTask({ id: 'TASK-2', itemId: 'ITM-2', executorId: 'EXT-2' })
    store.insertTask(taskOne, [dispatchedEvent(taskOne, 1)])
    store.insertTask(taskTwo, [dispatchedEvent(taskTwo, 2)])
    expect(store.appendEvent({
      kind: 'external/progress',
      taskId: 'TASK-1',
      itemId: 'ITM-1',
      executorId: 'EXT-1',
      payload: { actor: 'external:EXT-1', at: 3, receiptSeq: 1, summary: 'halfway' },
    }).seq).toBe(3)
    expect(store.appendEvent({
      kind: 'external/completed',
      taskId: 'TASK-2',
      itemId: 'ITM-2',
      executorId: 'EXT-2',
      payload: { actor: 'external:EXT-2', at: 4, receiptSeq: 1, evidence: [] },
    }).seq).toBe(4)

    expect(store.readEvents().events.map(event => event.seq)).toEqual([1, 2, 3, 4])
    expect(store.readEvents({ since: 2 }).events.map(event => event.seq)).toEqual([3, 4])
    expect(store.readEvents({ itemId: 'ITM-1' }).events.map(event => event.seq)).toEqual([1, 3])
    expect(store.readEvents({ executorId: 'EXT-2' }).events.map(event => event.seq)).toEqual([2, 4])
    expect(store.readEvents({ taskId: 'TASK-1' }).events.map(event => event.seq)).toEqual([1, 3])
    expect(store.readEvents({ itemId: 'ITM-2', executorId: 'EXT-1' }).events).toEqual([])
    expect(store.readEvents({ since: 1, itemId: 'ITM-2' }).events.map(event => event.seq)).toEqual([2, 4])
    expect(store.readEvents({ since: 1, executorId: 'EXT-1' }).events.map(event => event.seq)).toEqual([3])
    expect(store.readEvents({ since: 1, taskId: 'TASK-2' }).events.map(event => event.seq)).toEqual([2, 4])
    expect(store.readEvents({ since: 1, limit: 1 })).toMatchObject({ events: [{ seq: 2 }], next: 2 })
    expect(store.readEvents({ limit: 10 }).next).toBeUndefined()
    expect(() => store.readEvents({ since: -1 })).toThrow(ExternalError)
    expect(() => store.readEvents({ since: 1.5 })).toThrow(ExternalError)
    expect(() => store.readEvents({ limit: 0 })).toThrow(ExternalError)
  })

  it('writes tasks and events atomically and validates event targets', () => {
    const store = new MemoryExternalTaskStore()
    const task = sampleTask({ id: 'TASK-1' })
    const event = dispatchedEvent(task)
    store.insertTask(task, [event])
    expect(store.readEvents().events).toHaveLength(1)
    expect(() => store.insertTask(task, [event])).toThrow('ExternalTask TASK-1 already exists')
    expect(store.readEvents().events).toHaveLength(1)

    expect(() => store.putTask(sampleTask({ id: 'TASK-2' }), [])).toThrow('ExternalTask TASK-2 not found')
    expect(() => store.putTask({ ...task, updatedAt: 50 }, [])).toThrow('ExternalTask TASK-1 updatedAt moved backwards')
    expect(() => store.putTask({ ...task, updatedAt: 200 }, [{ ...event, taskId: 'TASK-9' }]))
      .toThrow('event external/dispatched does not target Task TASK-1')
    expect(() => store.putTask({ ...task, updatedAt: 200 }, [{ ...event, itemId: 'ITM-9' }]))
      .toThrow('event external/dispatched does not match Item ITM-1')
    expect(() => store.putTask({ ...task, updatedAt: 200 }, [{ ...event, executorId: 'EXT-9' }]))
      .toThrow('event external/dispatched does not match executor EXT-1')
    expect(store.readEvents().events).toHaveLength(1)
    expect(store.getTask('TASK-1')).toEqual(task)

    const updated: ExternalTask = { ...task, status: 'accepted', lastReceiptSeq: 1, updatedAt: 200 }
    store.putTask(updated, [{
      kind: 'external/accepted',
      taskId: 'TASK-1',
      itemId: 'ITM-1',
      executorId: 'EXT-1',
      payload: { actor: 'external:EXT-1', at: 200, receiptSeq: 1 },
    }])
    expect(store.getTask('TASK-1')).toEqual(updated)
    expect(store.readEvents().events.map(item => item.seq)).toEqual([1, 2])
    expect(store.appendEvent(event).seq).toBe(3)
  })

  it('indexes receipt token hashes to task ids and rejects duplicate hashes', () => {
    const store = new MemoryExternalTaskStore()
    expect(store.getTaskIdByTokenHash('abc')).toBeUndefined()
    store.putTokenHash('abc', 'TASK-1')
    expect(store.getTaskIdByTokenHash('abc')).toBe('TASK-1')
    expect(() => store.putTokenHash('abc', 'TASK-2')).toThrow('token hash already registered')
    expect(store.getTaskIdByTokenHash('abc')).toBe('TASK-1')
  })
})