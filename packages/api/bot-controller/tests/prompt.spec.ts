import { describe, expect, it } from 'vitest'
import type { WorkerOutcome } from '@matter/bot'
import type { JsonValue } from '../src/dto.ts'
import {
  buildDispatchPrompt,
  runOutcomeOf,
  type SessionEventRecord,
} from '../src/prompt.ts'

const SESSION_ID = 'matter-RUN-1-1'

function assistantEvent(content: JsonValue): SessionEventRecord {
  return { type: 'assistant/message', data: { message: { content } } }
}

function turnEnd(reason: JsonValue | undefined): SessionEventRecord {
  return reason === undefined
    ? { type: 'turn/end' }
    : { type: 'turn/end', data: { reason } }
}

function completed(events: readonly SessionEventRecord[] = []): SessionEventRecord[] {
  return [
    assistantEvent([{ type: 'text', text: 'Done' }]),
    turnEnd({ kind: 'completed' }),
    ...events,
  ]
}

function succeededOf(outcome: WorkerOutcome): Extract<WorkerOutcome, { kind: 'succeeded' }> {
  if (outcome.kind !== 'succeeded') throw new Error('expected succeeded outcome')
  return outcome
}

function failedOf(outcome: WorkerOutcome): Extract<WorkerOutcome, { kind: 'failed' }> {
  if (outcome.kind !== 'failed') throw new Error('expected failed outcome')
  return outcome
}

describe('buildDispatchPrompt', () => {
  it('includes Item identity, title, assignment Bot, and the summary instruction', () => {
    const prompt = buildDispatchPrompt({ itemId: 'ITM-7', title: '开一家店', botId: 'BOT-1' })
    expect(prompt).toContain('ITM-7')
    expect(prompt).toContain('开一家店')
    expect(prompt).toContain('BOT-1')
    expect(prompt).toContain('完成后用一段文字总结结果与证据，并列出交付物路径。')
    expect(prompt).not.toContain('补充指示')
    expect(prompt).not.toContain('token')
    expect(prompt).not.toContain('Cookie')
  })

  it('appends optional caller instructions when present', () => {
    const prompt = buildDispatchPrompt({
      itemId: 'ITM-7',
      title: 'T',
      botId: 'BOT-1',
      instructions: '先看仓库\n再写方案',
    })
    expect(prompt).toContain('补充指示：')
    expect(prompt).toContain('先看仓库\n再写方案')
  })
})

describe('runOutcomeOf', () => {
  it('extracts the final assistant text and appends a session evidence entry', () => {
    const outcome = runOutcomeOf({
      sessionId: SESSION_ID,
      events: [
        assistantEvent([{ type: 'text', text: 'Draft' }]),
        turnEnd({ kind: 'completed' }),
        assistantEvent([
          { type: 'reasoning', text: 'thinking' },
          'malformed-block',
          { type: 'text', text: 7 },
          { type: 'text', text: 'Final ' },
          { type: 'text', text: 'answer' },
        ]),
        { type: 'turn/start', data: { turn: 2 } },
      ],
    })
    const succeeded = succeededOf(outcome)
    expect(succeeded.summary).toBe('Final answer')
    expect(succeeded.evidence).toEqual([
      { kind: 'session', label: '会话记录', value: SESSION_ID },
    ])
  })

  it('handles empty or missing assistant content as an empty summary', () => {
    expect(succeededOf(runOutcomeOf({
      sessionId: SESSION_ID,
      events: [assistantEvent('not-an-array')],
    })).summary).toBe('')

    const skipped = runOutcomeOf({
      sessionId: SESSION_ID,
      events: [
        assistantEvent([{ type: 'text', text: 'kept' }]),
        { type: 'assistant/message', data: { message: null } },
      ],
    })
    expect(succeededOf(skipped).summary).toBe('kept')
  })

  it('skips malformed assistant events while searching for the final message', () => {
    const events: SessionEventRecord[] = [
      assistantEvent([{ type: 'text', text: 'recognized' }]),
      { type: 'assistant/message' },
      { type: 'assistant/message', data: { message: null } },
      { type: 'assistant/message', data: { message: 'raw' } },
      { type: 'assistant/message', data: {} },
    ]
    expect(succeededOf(runOutcomeOf({ sessionId: SESSION_ID, events })).summary).toBe('recognized')
  })

  it('fails worker/invalid-result when the session has no assistant message', () => {
    const failed = failedOf(runOutcomeOf({
      sessionId: SESSION_ID,
      events: [{ type: 'turn/start', data: { turn: 1 } }, turnEnd({ kind: 'completed' })],
    }))
    expect(failed.error).toEqual({
      code: 'worker/invalid-result',
      message: 'session has no final assistant message',
    })
  })

  it('treats completed, max-tokens, and reasonless turns as successful', () => {
    const variants: readonly (JsonValue | undefined)[] = [
      { kind: 'completed' },
      { kind: 'max-tokens' },
      undefined,
    ]
    for (const reason of variants) {
      const events = [assistantEvent([{ type: 'text', text: 'ok' }]), turnEnd(reason)]
      expect(succeededOf(runOutcomeOf({ sessionId: SESSION_ID, events })).summary).toBe('ok')
    }
    const reasonless = [assistantEvent([{ type: 'text', text: 'ok' }]), { type: 'turn/end', data: null }]
    expect(succeededOf(runOutcomeOf({ sessionId: SESSION_ID, events: reasonless })).summary).toBe('ok')
    const nonObjectReason = [assistantEvent([{ type: 'text', text: 'ok' }]), turnEnd('raw')]
    expect(succeededOf(runOutcomeOf({ sessionId: SESSION_ID, events: nonObjectReason })).summary).toBe('ok')
  })

  it('maps failed turn endings to worker/failed', () => {
    const noTurnEnd = [assistantEvent([{ type: 'text', text: 'ok' }])]
    expect(succeededOf(runOutcomeOf({ sessionId: SESSION_ID, events: noTurnEnd })).summary).toBe('ok')

    const withMessage = failedOf(runOutcomeOf({
      sessionId: SESSION_ID,
      events: [turnEnd({ kind: 'error', error: { message: 'boom' } })],
    }))
    expect(withMessage.error).toEqual({ code: 'worker/failed', message: 'turn failed: boom' })

    const withCode = failedOf(runOutcomeOf({
      sessionId: SESSION_ID,
      events: [turnEnd({ kind: 'error', error: { code: 'E_FAIL' } })],
    }))
    expect(withCode.error.message).toBe('turn failed: E_FAIL')

    for (const error of [{}, 'raw'] as const) {
      const unknown = failedOf(runOutcomeOf({
        sessionId: SESSION_ID,
        events: [turnEnd({ kind: 'error', error })],
      }))
      expect(unknown.error.message).toBe('turn failed: unknown error')
    }

    const aborted = failedOf(runOutcomeOf({
      sessionId: SESSION_ID,
      events: [turnEnd({ kind: 'aborted' }), assistantEvent([{ type: 'text', text: 'ignored' }])],
    }))
    expect(aborted.error).toEqual({ code: 'worker/failed', message: 'turn ended: aborted' })
  })

  it('maps deliverables/presented files to deliverable evidence and skips invalid entries', () => {
    const events = completed([
      { type: 'deliverables/presented' },
      { type: 'deliverables/presented', data: { files: 'not-an-array' } },
      {
        type: 'deliverables/presented',
        data: {
          files: [
            { path: 'report.md', description: '最终报告' },
            { path: 'data.csv' },
            { path: 'slides.md', description: '' },
            'malformed-file',
            { path: '' },
            { path: 42 },
            null,
          ],
        },
      },
      {
        type: 'deliverables/presented',
        data: { files: [{ path: 'second.txt', description: 'Second' }] },
      },
    ])
    const succeeded = succeededOf(runOutcomeOf({ sessionId: SESSION_ID, events }))
    expect(succeeded.evidence).toEqual([
      { kind: 'deliverable', label: '最终报告', value: 'report.md' },
      { kind: 'deliverable', label: 'data.csv', value: 'data.csv' },
      { kind: 'deliverable', label: 'slides.md', value: 'slides.md' },
      { kind: 'deliverable', label: 'Second', value: 'second.txt' },
      { kind: 'session', label: '会话记录', value: SESSION_ID },
    ])
  })

  it('caps evidence at twenty entries and truncates long fields and summaries', () => {
    const files = Array.from({ length: 25 }, (_, index) => ({
      path: `file-${String(index)}.txt`,
      description: `desc-${String(index)}`,
    }))
    const longText = 'é'.repeat(3000)
    const longDescription = 'x'.repeat(1200)
    const longPath = 'y'.repeat(1200)
    const events: SessionEventRecord[] = [
      assistantEvent([{ type: 'text', text: longText }]),
      turnEnd({ kind: 'completed' }),
      {
        type: 'deliverables/presented',
        data: { files: [{ path: longPath, description: longDescription }, ...files] },
      },
    ]
    const succeeded = succeededOf(runOutcomeOf({ sessionId: 's'.repeat(1200), events }))
    const evidence = succeeded.evidence ?? []
    expect(Buffer.byteLength(succeeded.summary, 'utf8')).toBeLessThanOrEqual(4096)
    expect(evidence).toHaveLength(20)
    expect(evidence[0]).toEqual({
      kind: 'deliverable',
      label: 'x'.repeat(1000),
      value: 'y'.repeat(1000),
    })
    expect(evidence[18]).toEqual({
      kind: 'deliverable',
      label: 'desc-17',
      value: 'file-17.txt',
    })
    expect(evidence[19]).toEqual({
      kind: 'session',
      label: '会话记录',
      value: 's'.repeat(1000),
    })
  })
})
