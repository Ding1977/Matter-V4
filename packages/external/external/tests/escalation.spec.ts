import { describe, expect, it } from 'vitest'
import { buildExternalEscalationDecision } from '../src/escalation.ts'
import { createDomain, createItem, sampleTask } from './helpers.ts'

describe('buildExternalEscalationDecision', () => {
  it('builds a decision plan with retry/cancel options, system actor, and prompt details', () => {
    const domain = createDomain()
    const item = createItem(domain, 'Ship the order')
    const task = sampleTask({ id: 'TASK-4', itemId: item.id, executorId: 'EXT-2', summary: 'wrong address' })
    const plan = buildExternalEscalationDecision(item, task, 'rejected')
    expect(plan).toEqual({
      title: '升级：Ship the order',
      capabilities: ['decision'],
      fields: {
        kind: 'decision',
        prompt: `${item.id} 的外部任务拒绝（task: TASK-4, executor: EXT-2，摘要：wrong address）`,
        options: ['retry', 'cancel'],
        recommended: 'retry',
      },
      actor: 'system',
    })
    expect('sessionId' in plan.fields).toBe(false)
    expect('parentId' in plan).toBe(false)
  })

  it('uses failed and overdue labels and omits the summary clause when absent', () => {
    const domain = createDomain()
    const item = createItem(domain, 'Check stock')
    const task = sampleTask({ id: 'TASK-5', itemId: item.id, executorId: 'EXT-3' })
    expect(buildExternalEscalationDecision(item, task, 'failed').fields.prompt)
      .toBe(`${item.id} 的外部任务失败（task: TASK-5, executor: EXT-3）`)
    const overdue = buildExternalEscalationDecision(item, task, 'overdue')
    expect(overdue.fields.prompt).toContain('逾期')
    expect(overdue.fields.prompt).toContain(`task: TASK-5, executor: EXT-3`)
  })

  it('truncates the title to the kernel title limit', () => {
    const domain = createDomain()
    const item = createItem(domain, 'x'.repeat(500))
    const task = sampleTask({ id: 'TASK-1', itemId: item.id })
    const plan = buildExternalEscalationDecision(item, task, 'failed')
    expect(plan.title).toHaveLength(500)
    expect(plan.title.startsWith('升级：')).toBe(true)
  })
})