import { describe, expect, it } from 'vitest'
import { ExternalError } from '../src/errors.ts'
import { ReceiptService } from '../src/receipt.ts'
import { hashReceiptToken } from '../src/token.ts'
import type { ExternalItems } from '../src/types.ts'
import { createClock, createDomain, createExecutor, createItem, codeOf, sampleTask } from './helpers.ts'

type Domain = ReturnType<typeof createDomain>

function stubItems(domain: Domain, overrides: Partial<ExternalItems> = {}): ExternalItems {
  return {
    get: overrides.get ?? (id => domain.items.get(id)),
    update: overrides.update ?? ((id, patch) => domain.items.update(id, patch)),
    create: overrides.create ?? (input => domain.items.create(input)),
  }
}

function setup(start = 1000) {
  const clock = createClock(start)
  const domain = createDomain(clock.now)
  createExecutor(domain)
  const item = createItem(domain, 'Task')
  return { clock, domain, item }
}

describe('ReceiptService token and body validation', () => {
  it('rejects missing, malformed, and unknown tokens before validating the body', () => {
    const { domain } = setup()
    expect(codeOf(() => domain.receiptService.applyReceipt(undefined, null)))
      .toEqual({ code: 'external/unauthorized', details: { reason: 'missing-token' } })
    expect(codeOf(() => domain.receiptService.applyReceipt(null, null)))
      .toEqual({ code: 'external/unauthorized', details: { reason: 'missing-token' } })
    expect(codeOf(() => domain.receiptService.applyReceipt('', null)))
      .toEqual({ code: 'external/unauthorized', details: { reason: 'missing-token' } })
    expect(codeOf(() => domain.receiptService.applyReceipt(42, null)))
      .toEqual({ code: 'external/unauthorized', details: { reason: 'invalid-token' } })
    expect(codeOf(() => domain.receiptService.applyReceipt('unknown-token', null)))
      .toEqual({ code: 'external/unauthorized', details: { reason: 'invalid-token' } })
  })

  it('reports external/task-not-found when a token hash points at a missing task', () => {
    const { domain } = setup()
    domain.tasks.putTokenHash(hashReceiptToken('ghost-token'), 'TASK-99')
    expect(codeOf(() => domain.receiptService.applyReceipt('ghost-token', {
      taskId: 'TASK-99',
      seq: 1,
      status: 'accepted',
    }))).toEqual({ code: 'external/task-not-found', details: { taskId: 'TASK-99' } })
  })

  it('rejects a receipt whose taskId does not match the token binding', () => {
    const { domain, item } = setup()
    const { receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    expect(codeOf(() => domain.receiptService.applyReceipt(receiptToken, {
      taskId: 'TASK-2',
      seq: 1,
      status: 'accepted',
    }))).toEqual({ code: 'external/token-mismatch', details: { taskId: 'TASK-2' } })
  })

  it('rejects non-object bodies, unknown fields, and invalid field values', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    const base = { taskId: task.id, seq: 1, status: 'accepted' }
    const apply = (body: unknown) => codeOf(() => domain.receiptService.applyReceipt(receiptToken, body))
    expect(apply(null)).toEqual({ code: 'external/invalid', details: { field: 'body', reason: 'receipt body must be a JSON object' } })
    expect(apply([])).toEqual({ code: 'external/invalid', details: { field: 'body', reason: 'receipt body must be a JSON object' } })
    expect(apply('x')).toEqual({ code: 'external/invalid', details: { field: 'body', reason: 'receipt body must be a JSON object' } })
    expect(apply({ ...base, actor: 'user:owner' }))
      .toEqual({ code: 'external/invalid', details: { field: 'actor', reason: 'unknown field actor' } })
    expect(apply({ ...base, taskId: 5 })).toEqual({
      code: 'external/invalid',
      details: { field: 'taskId', reason: 'taskId must be a non-empty string' },
    })
    expect(apply({ ...base, taskId: '' })).toEqual({
      code: 'external/invalid',
      details: { field: 'taskId', reason: 'taskId must be a non-empty string' },
    })
    for (const seq of ['1', 0, 1.5]) {
      expect(apply({ ...base, seq })).toEqual({
        code: 'external/invalid',
        details: { field: 'seq', reason: 'seq must be a positive integer' },
      })
    }
    for (const status of ['overdue', 5]) {
      expect(apply({ ...base, status })).toEqual({
        code: 'external/invalid',
        details: { field: 'status', reason: 'status must be accepted, in_progress, completed, rejected, or failed' },
      })
    }
    expect(apply({ ...base, summary: 4 })).toEqual({
      code: 'external/invalid',
      details: { field: 'summary', reason: 'summary must be a string' },
    })
    expect(apply({ ...base, evidence: [] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence is only allowed on completed receipts' },
    })
    expect(apply({ ...base, status: 'completed', evidence: {} })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence must be an array' },
    })
    const entry = { kind: 'text', label: 'report', value: 'ok' }
    expect(apply({ ...base, status: 'completed', evidence: Array.from({ length: 21 }, () => entry) })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence must have at most 20 entries' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [5] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence entry must be an object' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, extra: 1 }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'unknown evidence field extra' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, kind: 'photo' }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence kind must be deliverable, session, or text' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, kind: 5 }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence kind must be deliverable, session, or text' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, label: 5 }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence label must be a string of at most 1000 characters' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, label: 'x'.repeat(1001) }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence label must be a string of at most 1000 characters' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, value: 5 }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence value must be a string of at most 1000 characters' },
    })
    expect(apply({ ...base, status: 'completed', evidence: [{ ...entry, value: 'x'.repeat(1001) }] })).toEqual({
      code: 'external/invalid',
      details: { field: 'evidence', reason: 'evidence value must be a string of at most 1000 characters' },
    })
    expect(domain.taskService.events().events).toHaveLength(1)
  })
})

describe('ReceiptService idempotency, ordering, and transitions', () => {
  it('treats same or older seq as a no-op returning the current task', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    const accepted = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 3,
      status: 'accepted',
    })
    expect(accepted.status).toBe('accepted')
    expect(accepted.lastReceiptSeq).toBe(3)
    const eventsAfterAccepted = domain.taskService.events().events.length
    const duplicate = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 3,
      status: 'rejected',
      summary: 'conflicting duplicate',
    })
    expect(duplicate).toEqual(accepted)
    expect(duplicate.status).toBe('accepted')
    expect(duplicate.summary).toBeUndefined()
    expect(domain.taskService.events().events).toHaveLength(eventsAfterAccepted)
    const stale = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'in_progress',
    })
    expect(stale).toEqual(accepted)
    expect(domain.taskService.events().events).toHaveLength(eventsAfterAccepted)
  })

  it('rejects higher-seq receipts on terminal tasks and leaves state untouched', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    domain.receiptService.applyReceipt(receiptToken, { taskId: task.id, seq: 1, status: 'completed' })
    expect(codeOf(() => domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'accepted',
    }))).toEqual({ code: 'external/task-closed', details: { taskId: task.id, status: 'completed' } })
    expect(domain.taskService.getTask(task.id)?.lastReceiptSeq).toBe(1)
    expect(domain.taskService.events().events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/completed',
    ])
  })

  it('rejects active-state rollbacks without updating lastReceiptSeq or events', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    domain.receiptService.applyReceipt(receiptToken, { taskId: task.id, seq: 1, status: 'accepted' })
    expect(codeOf(() => domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'accepted',
    }))).toEqual({
      code: 'external/transition-invalid',
      details: { taskId: task.id, from: 'accepted', to: 'accepted' },
    })
    expect(domain.taskService.getTask(task.id)?.lastReceiptSeq).toBe(1)
    expect(domain.taskService.events().events).toHaveLength(2)

    const second = setup()
    const secondItem = createItem(second.domain, 'Second')
    const dispatched = second.domain.taskService.dispatch(secondItem.id, { executorId: 'EXT-1' }, 'user:owner')
    second.domain.receiptService.applyReceipt(dispatched.receiptToken, {
      taskId: dispatched.task.id,
      seq: 1,
      status: 'in_progress',
      summary: 'started',
    })
    expect(codeOf(() => second.domain.receiptService.applyReceipt(dispatched.receiptToken, {
      taskId: dispatched.task.id,
      seq: 2,
      status: 'accepted',
    }))).toEqual({
      code: 'external/transition-invalid',
      details: { taskId: dispatched.task.id, from: 'in_progress', to: 'accepted' },
    })
    expect(second.domain.taskService.getTask(dispatched.task.id)?.lastReceiptSeq).toBe(1)
  })

  it('supports leap transitions and progress updates', () => {
    const leap = setup()
    const leapItem = createItem(leap.domain, 'Leap')
    const leapTask = leap.domain.taskService.dispatch(leapItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const leapResult = leap.domain.receiptService.applyReceipt(leapTask.receiptToken, {
      taskId: leapTask.task.id,
      seq: 1,
      status: 'in_progress',
      summary: 'first step',
    })
    expect(leapResult.status).toBe('in_progress')
    expect(leapResult.summary).toBe('first step')
    const leapDone = leap.domain.receiptService.applyReceipt(leapTask.receiptToken, {
      taskId: leapTask.task.id,
      seq: 2,
      status: 'completed',
    })
    expect(leapDone.status).toBe('completed')
    expect(leapDone.summary).toBe('first step')
    expect(leapDone.evidence).toEqual([])
    expect(leap.domain.itemEvents.at(-1)).toMatchObject({
      kind: 'item/updated',
      payload: { actor: 'external:EXT-1', changed: ['status'] },
    })

    const acceptedLeap = setup()
    const acceptedItem = createItem(acceptedLeap.domain, 'Accepted Leap')
    const acceptedTask = acceptedLeap.domain.taskService.dispatch(acceptedItem.id, { executorId: 'EXT-1' }, 'user:owner')
    acceptedLeap.domain.receiptService.applyReceipt(acceptedTask.receiptToken, {
      taskId: acceptedTask.task.id,
      seq: 1,
      status: 'accepted',
      summary: 'picked up',
    })
    expect(acceptedLeap.domain.taskService.getTask(acceptedTask.task.id)?.summary).toBe('picked up')
    const completed = acceptedLeap.domain.receiptService.applyReceipt(acceptedTask.receiptToken, {
      taskId: acceptedTask.task.id,
      seq: 2,
      status: 'completed',
      summary: 'done',
    })
    expect(completed.status).toBe('completed')

    const direct = setup()
    const directItem = createItem(direct.domain, 'Direct')
    const directTask = direct.domain.taskService.dispatch(directItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const directDone = direct.domain.receiptService.applyReceipt(directTask.receiptToken, {
      taskId: directTask.task.id,
      seq: 1,
      status: 'completed',
    })
    expect(directDone.status).toBe('completed')
  })

  it('applies the full accepted → in_progress → progress → completed flow with evidence', () => {
    const { clock, domain, item } = setup(2000)
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    clock.advance(10)
    const accepted = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'accepted',
    })
    expect(accepted).toMatchObject({ status: 'accepted', lastReceiptSeq: 1, updatedAt: 2010 })
    clock.advance(10)
    const progress = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'in_progress',
      summary: 'working',
    })
    expect(progress).toMatchObject({ status: 'in_progress', lastReceiptSeq: 2, summary: 'working', updatedAt: 2020 })
    clock.advance(10)
    const more = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 3,
      status: 'in_progress',
      summary: 'almost there',
    })
    expect(more.summary).toBe('almost there')
    const evidence = [
      { kind: 'deliverable' as const, label: 'contract', value: 'https://external.example/contract.pdf' },
      { kind: 'text' as const, label: 'summary', value: 'x'.repeat(1000) },
      { kind: 'session' as const, label: 'session', value: 'y'.repeat(1000) },
    ]
    clock.advance(10)
    const completed = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 4,
      status: 'completed',
      summary: 'all done',
      evidence,
    })
    expect(completed).toMatchObject({
      status: 'completed',
      lastReceiptSeq: 4,
      summary: 'all done',
      evidence,
      updatedAt: 2040,
    })
    expect(domain.items.get(item.id)?.status).toBe('done')
    expect(domain.itemEvents.at(-1)).toMatchObject({
      kind: 'item/updated',
      payload: { actor: 'external:EXT-1', changed: ['status'] },
    })
    expect(domain.taskService.events().events).toEqual([
      {
        seq: 1,
        kind: 'external/dispatched',
        taskId: task.id,
        itemId: item.id,
        executorId: 'EXT-1',
        payload: { actor: 'user:owner', at: 2000, executorId: 'EXT-1', deadlineAt: 2000 + 86400000 },
      },
      {
        seq: 2,
        kind: 'external/accepted',
        taskId: task.id,
        itemId: item.id,
        executorId: 'EXT-1',
        payload: { actor: 'external:EXT-1', at: 2010, receiptSeq: 1 },
      },
      {
        seq: 3,
        kind: 'external/progress',
        taskId: task.id,
        itemId: item.id,
        executorId: 'EXT-1',
        payload: { actor: 'external:EXT-1', at: 2020, receiptSeq: 2, summary: 'working' },
      },
      {
        seq: 4,
        kind: 'external/progress',
        taskId: task.id,
        itemId: item.id,
        executorId: 'EXT-1',
        payload: { actor: 'external:EXT-1', at: 2030, receiptSeq: 3, summary: 'almost there' },
      },
      {
        seq: 5,
        kind: 'external/completed',
        taskId: task.id,
        itemId: item.id,
        executorId: 'EXT-1',
        payload: { actor: 'external:EXT-1', at: 2040, receiptSeq: 4, summary: 'all done', evidence },
      },
    ])
  })

  it('allows twenty evidence entries and truncates long summaries to 4096 UTF-8 bytes', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    const many = Array.from({ length: 20 }, (_, index) => ({
      kind: 'text' as const,
      label: `l${index}`,
      value: `v${index}`,
    }))
    const longSummary = 'a'.repeat(4095) + '你'
    const completed = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'completed',
      summary: longSummary,
      evidence: many,
    })
    expect(completed.summary).toBe('a'.repeat(4095))
    expect(Buffer.byteLength(completed.summary ?? '', 'utf8')).toBe(4095)
    expect(completed.evidence).toHaveLength(20)

    const second = setup()
    const secondItem = createItem(second.domain, 'Multi')
    const secondTask = second.domain.taskService.dispatch(secondItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const progress = second.domain.receiptService.applyReceipt(secondTask.receiptToken, {
      taskId: secondTask.task.id,
      seq: 1,
      status: 'in_progress',
      summary: '你'.repeat(2000),
    })
    expect(progress.summary).toBe('你'.repeat(1365))
    expect(Buffer.byteLength(progress.summary ?? '', 'utf8')).toBe(4095)
  })

  it('skips completed Item advancement when the Item is missing or not in_progress', () => {
    for (const status of ['canceled', 'in_review'] as const) {
      const skipped = setup()
      const skippedItem = createItem(skipped.domain, status, { status })
      const skippedTask = skipped.domain.taskService.dispatch(skippedItem.id, { executorId: 'EXT-1' }, 'user:owner')
      const eventsBefore = skipped.domain.itemEvents.length
      skipped.domain.receiptService.applyReceipt(skippedTask.receiptToken, {
        taskId: skippedTask.task.id,
        seq: 1,
        status: 'completed',
      })
      expect(skipped.domain.itemEvents.length).toBe(eventsBefore)
      expect(skipped.domain.items.get(skippedItem.id)?.status).toBe(status)
    }

    const missing = setup()
    const missingItem = createItem(missing.domain, 'Missing')
    const missingTask = missing.domain.taskService.dispatch(missingItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const service = new ReceiptService({
      items: stubItems(missing.domain, { get: () => undefined }),
      tasks: missing.domain.tasks,
      now: missing.clock.now,
    })
    const done = service.applyReceipt(missingTask.receiptToken, {
      taskId: missingTask.task.id,
      seq: 1,
      status: 'completed',
    })
    expect(done.status).toBe('completed')
  })

  it('uses per-call now overrides and the default clock when omitted', () => {
    const { clock, domain, item } = setup(1000)
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    clock.advance(50)
    const accepted = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'accepted',
    }, { now: 5000 })
    expect(accepted.updatedAt).toBe(5000)
    expect(domain.taskService.events().events[1].payload).toMatchObject({ at: 5000 })

    const farFuture = createItem(domain, 'Far Future')
    const farTask = domain.taskService.dispatch(
      farFuture.id,
      { executorId: 'EXT-1', deadlineAt: 9_000_000_000_000 },
      'user:owner',
    )
    const defaultService = new ReceiptService({ items: domain.items, tasks: domain.tasks })
    const defaultResult = defaultService.applyReceipt(farTask.receiptToken, {
      taskId: farTask.task.id,
      seq: 1,
      status: 'in_progress',
    })
    expect(defaultResult.updatedAt).toBeGreaterThan(0)
  })
})

describe('ReceiptService escalation on rejected, failed, and overdue', () => {
  it('escalates rejected tasks once, creates a system decision, and leaves Item status unchanged', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    const rejected = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'rejected',
      summary: 'no stock',
    })
    expect(rejected.status).toBe('rejected')
    expect(rejected.summary).toBe('no stock')
    expect(rejected.escalationItemId).toBeDefined()
    const decision = domain.items.get(rejected.escalationItemId ?? '')
    expect(decision).toMatchObject({
      status: 'todo',
      parentId: null,
      capabilities: ['decision'],
    })
    expect(decision?.fields.decision).toMatchObject({
      kind: 'decision',
      prompt: `${item.id} 的外部任务拒绝（task: TASK-1, executor: EXT-1，摘要：no stock）`,
      options: ['retry', 'cancel'],
      recommended: 'retry',
      state: 'open',
    })
    expect('sessionId' in (decision?.fields.decision ?? {})).toBe(false)
    expect(domain.itemEvents.filter(event => event.kind === 'item/created').at(-1)?.payload.actor).toBe('system')
    expect(domain.items.get(item.id)?.status).toBe('in_progress')
    const events = domain.taskService.events().events
    expect(events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/rejected',
      'external/escalated',
    ])
    expect(events[1].payload).toEqual({
      actor: 'external:EXT-1',
      at: 1000,
      receiptSeq: 1,
      summary: 'no stock',
    })
    expect(events[2].payload).toEqual({
      actor: 'system',
      at: 1000,
      decisionItemId: rejected.escalationItemId,
      reason: 'rejected',
    })
    expect(domain.taskService.events().events.filter(event => event.kind === 'external/escalated')).toHaveLength(1)
  })

  it('escalates failed tasks with and without summary', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    domain.receiptService.applyReceipt(receiptToken, { taskId: task.id, seq: 1, status: 'accepted' })
    const failed = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'failed',
      summary: 'boom',
    })
    expect(failed.status).toBe('failed')
    expect(failed.escalationItemId).toBeDefined()
    const events = domain.taskService.events().events
    expect(events.at(-2)).toMatchObject({
      kind: 'external/failed',
      payload: { actor: 'external:EXT-1', receiptSeq: 2, summary: 'boom' },
    })
    expect(events.at(-1)).toMatchObject({
      kind: 'external/escalated',
      payload: { actor: 'system', decisionItemId: failed.escalationItemId, reason: 'failed' },
    })

    const noSummary = setup()
    const secondItem = createItem(noSummary.domain, 'No Summary')
    const second = noSummary.domain.taskService.dispatch(secondItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const failedNoSummary = noSummary.domain.receiptService.applyReceipt(second.receiptToken, {
      taskId: second.task.id,
      seq: 1,
      status: 'failed',
    })
    expect(failedNoSummary.status).toBe('failed')
    const failedEvent = noSummary.domain.taskService.events().events[1]
    expect(failedEvent.kind).toBe('external/failed')
    expect('summary' in failedEvent.payload).toBe(false)
  })

  it('does not create a second escalation when escalationItemId already exists', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    domain.tasks.putTask({ ...task, escalationItemId: 'ITM-9', updatedAt: 1000 }, [])
    const createdBefore = domain.itemEvents.filter(event => event.kind === 'item/created').length
    const rejected = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'rejected',
    })
    expect(rejected.escalationItemId).toBe('ITM-9')
    expect(domain.itemEvents.filter(event => event.kind === 'item/created').length).toBe(createdBefore)
    expect(domain.taskService.events().events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/rejected',
    ])
  })

  it('records escalationError when the Item is missing or decision creation fails', () => {
    const missing = setup()
    const missingItem = createItem(missing.domain, 'Missing Item')
    const missingTask = missing.domain.taskService.dispatch(missingItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const missingService = new ReceiptService({
      items: stubItems(missing.domain, { get: () => undefined }),
      tasks: missing.domain.tasks,
      now: missing.clock.now,
    })
    const missingResult = missingService.applyReceipt(missingTask.receiptToken, {
      taskId: missingTask.task.id,
      seq: 1,
      status: 'rejected',
    })
    expect(missingResult.escalationItemId).toBeUndefined()
    expect(missing.domain.taskService.events().events[1].payload).toMatchObject({
      escalationError: `Item ${missingItem.id} not found`,
    })

    const failing = setup()
    const failingItem = createItem(failing.domain, 'Failing')
    const failingTask = failing.domain.taskService.dispatch(failingItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const failingService = new ReceiptService({
      items: stubItems(failing.domain, { create: () => { throw new Error('decision boom') } }),
      tasks: failing.domain.tasks,
      now: failing.clock.now,
    })
    const failed = failingService.applyReceipt(failingTask.receiptToken, {
      taskId: failingTask.task.id,
      seq: 1,
      status: 'failed',
      summary: 'oops',
    })
    expect(failed.status).toBe('failed')
    expect(failed.escalationItemId).toBeUndefined()
    const failedEvent = failing.domain.taskService.events().events[1]
    expect(failedEvent.kind).toBe('external/failed')
    expect(failedEvent.payload).toMatchObject({
      summary: 'oops',
      escalationError: 'decision boom',
    })
    expect(failing.domain.taskService.events().events.map(event => event.kind))
      .toEqual(['external/dispatched', 'external/failed'])
  })

  it('records Error name and stringified non-Error escalation failures', () => {
    const named = setup()
    const namedItem = createItem(named.domain, 'Named')
    const namedTask = named.domain.taskService.dispatch(namedItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const namedService = new ReceiptService({
      items: stubItems(named.domain, { create: () => { throw new Error('') } }),
      tasks: named.domain.tasks,
      now: named.clock.now,
    })
    namedService.applyReceipt(namedTask.receiptToken, { taskId: namedTask.task.id, seq: 1, status: 'rejected' })
    expect(named.domain.taskService.events().events[1].payload).toMatchObject({ escalationError: 'Error' })

    const plain = setup()
    const plainItem = createItem(plain.domain, 'Plain')
    const plainTask = plain.domain.taskService.dispatch(plainItem.id, { executorId: 'EXT-1' }, 'user:owner')
    const plainService = new ReceiptService({
      items: stubItems(plain.domain, { create: () => { throw 'plain failure' } }),
      tasks: plain.domain.tasks,
      now: plain.clock.now,
    })
    plainService.applyReceipt(plainTask.receiptToken, { taskId: plainTask.task.id, seq: 1, status: 'failed' })
    expect(plain.domain.taskService.events().events[1].payload).toMatchObject({ escalationError: 'plain failure' })
  })

  it('marks active tasks overdue before applying an incoming receipt and then rejects it', () => {
    const { clock, domain, item } = setup(1000)
    const { task, receiptToken } = domain.taskService.dispatch(
      item.id,
      { executorId: 'EXT-1', deadlineAt: 1100 },
      'user:owner',
    )
    clock.advance(100)
    expect(codeOf(() => domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'completed',
    }))).toEqual({ code: 'external/task-closed', details: { taskId: task.id, status: 'overdue' } })
    const overdue = domain.taskService.getTask(task.id)
    expect(overdue?.status).toBe('overdue')
    expect(overdue?.lastReceiptSeq).toBe(0)
    expect(overdue?.escalationItemId).toBeDefined()
    const events = domain.taskService.events().events
    expect(events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/overdue',
      'external/escalated',
    ])
    expect(events[1].payload).toEqual({
      actor: 'system',
      at: 1100,
      deadlineAt: 1100,
    })
    expect(events[2].payload).toMatchObject({
      actor: 'system',
      decisionItemId: overdue?.escalationItemId,
      reason: 'overdue',
    })
    const decision = domain.items.get(overdue?.escalationItemId ?? '')
    expect(decision?.fields.decision?.prompt).toContain('逾期')
    expect(domain.items.get(item.id)?.status).toBe('in_progress')
    expect(codeOf(() => domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'accepted',
    }))).toEqual({ code: 'external/task-closed', details: { taskId: task.id, status: 'overdue' } })
    expect(domain.taskService.events().events).toHaveLength(3)
  })

  it('keeps a previous summary when a receipt omits summary', () => {
    const { domain, item } = setup()
    const { task, receiptToken } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1' }, 'user:owner')
    domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 1,
      status: 'in_progress',
      summary: 'kept',
    })
    const progress = domain.receiptService.applyReceipt(receiptToken, {
      taskId: task.id,
      seq: 2,
      status: 'in_progress',
    })
    expect(progress.summary).toBe('kept')
    const event = domain.taskService.events().events[2]
    expect(event.kind).toBe('external/progress')
    expect('summary' in event.payload).toBe(false)
  })
})

describe('ReceiptService overdue sweep', () => {
  it('marks due active tasks overdue with the injected clock and skips future or terminal tasks', () => {
    const { clock, domain, item } = setup(1000)
    const due = domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 2000 }, 'user:owner')
    const futureItem = createItem(domain, 'Future')
    const future = domain.taskService.dispatch(futureItem.id, { executorId: 'EXT-1', deadlineAt: 5000 }, 'user:owner')
    const doneItem = createItem(domain, 'Done')
    const done = domain.taskService.dispatch(doneItem.id, { executorId: 'EXT-1', deadlineAt: 2000 }, 'user:owner')
    domain.receiptService.applyReceipt(done.receiptToken, { taskId: done.task.id, seq: 1, status: 'completed' })
    clock.advance(1000)
    expect(domain.receiptService.sweepOverdue(1999)).toEqual([])
    const swept = domain.receiptService.sweepOverdue()
    expect(swept.map(task => task.id)).toEqual([due.task.id])
    expect(swept[0].status).toBe('overdue')
    expect(swept[0].escalationItemId).toBeDefined()
    expect(domain.taskService.getTask(future.task.id)?.status).toBe('dispatched')
    expect(domain.taskService.getTask(done.task.id)?.status).toBe('completed')
    expect(domain.receiptService.sweepOverdue()).toEqual([])
    expect(domain.receiptService.sweepOverdue(5000).map(task => task.id)).toEqual([future.task.id])
    const overdueEvents = domain.taskService.events().events.filter(event => event.kind === 'external/overdue')
    expect(overdueEvents).toHaveLength(2)
    expect(overdueEvents[0].payload).toEqual({ actor: 'system', at: 2000, deadlineAt: 2000 })
    expect(domain.items.get(item.id)?.status).toBe('in_progress')
  })

  it('records escalationError on overdue events when escalation fails, using service clock fallback', () => {
    const { domain, item } = setup(1000)
    const { task } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 1001 }, 'user:owner')
    const service = new ReceiptService({
      items: stubItems(domain, { create: () => { throw new Error('') } }),
      tasks: domain.tasks,
    })
    const swept = service.sweepOverdue(2000)
    expect(swept.map(overdue => overdue.id)).toEqual([task.id])
    const overdueEvent = domain.taskService.events().events[1]
    expect(overdueEvent.kind).toBe('external/overdue')
    expect(overdueEvent.payload).toEqual({
      actor: 'system',
      at: 2000,
      deadlineAt: 1001,
      escalationError: 'Error',
    })
    expect(domain.taskService.events().events).toHaveLength(2)

    const defaultClock = setup(1000)
    const defaultItem = createItem(defaultClock.domain, 'Default')
    defaultClock.domain.taskService.dispatch(defaultItem.id, { executorId: 'EXT-1', deadlineAt: 1001 }, 'user:owner')
    const defaultService = new ReceiptService({ items: defaultClock.domain.items, tasks: defaultClock.domain.tasks })
    const due = defaultService.sweepOverdue()
    expect(due).toHaveLength(1)
  })

  it('does not repeat escalation for overdue tasks that already have escalationItemId', () => {
    const { domain, item } = setup()
    const { task } = domain.taskService.dispatch(item.id, { executorId: 'EXT-1', deadlineAt: 1001 }, 'user:owner')
    domain.tasks.putTask({ ...task, escalationItemId: 'ITM-9', updatedAt: 1000 }, [])
    const createdBefore = domain.itemEvents.filter(event => event.kind === 'item/created').length
    const swept = domain.receiptService.sweepOverdue(2000)
    expect(swept[0].escalationItemId).toBe('ITM-9')
    expect(domain.itemEvents.filter(event => event.kind === 'item/created').length).toBe(createdBefore)
    expect(domain.taskService.events().events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/overdue',
    ])
  })

  it('sweeps across multiple task pages', () => {
    const { domain, item } = setup()
    for (let n = 1; n <= 500; n += 1) {
      domain.tasks.insertTask(sampleTask({
        id: `TASK-${n}`,
        itemId: 'OTHER',
        status: 'completed',
        deadlineAt: 1,
        createdAt: 1000,
        updatedAt: 1000,
      }), [])
    }
    domain.tasks.insertTask(sampleTask({
      id: 'TASK-900',
      itemId: item.id,
      status: 'dispatched',
      deadlineAt: 1001,
      createdAt: 1,
      updatedAt: 1,
    }), [])
    const swept = domain.receiptService.sweepOverdue(2000)
    expect(swept.map(task => task.id)).toEqual(['TASK-900'])
  })
})