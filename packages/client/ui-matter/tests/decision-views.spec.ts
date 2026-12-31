import { describe, expect, it } from 'vitest'
import type { Item, StoredEvent } from '../src/client/contract/index.ts'
import {
  initialDecisionAnswer,
  toDecisionQueueViewModel,
  toEvidenceViewModel,
  toTimelineViewModel,
  type DshSessionEventLike,
} from '../src/client/domain/index.ts'

const BASE_ITEM: Item = {
  id: 'ITM-1',
  title: 'Decision',
  status: 'open',
  rev: 1,
  createdAt: 100,
  updatedAt: 101,
  parentId: null,
  capabilities: [],
  fields: {},
}

function matterEvent(seq: number, payload: unknown): StoredEvent {
  return {
    seq,
    kind: 'item/updated',
    itemId: 'ITM-1',
    payload,
  } as StoredEvent
}

describe('toDecisionQueueViewModel', () => {
  it('projects decision, question, and approval cards with full fields', () => {
    const decision: Item = {
      ...BASE_ITEM,
      id: 'ITM-1',
      title: 'Pick a direction',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'decision',
          state: 'open',
          prompt: 'Which option?',
          options: ['A', 'B'],
          recommended: 'A',
          sessionId: 'ses-1',
        },
      },
      createdAt: 10,
      updatedAt: 11,
    }
    const question: Item = {
      ...BASE_ITEM,
      id: 'ITM-2',
      title: 'Open question',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'question',
          state: 'open',
          prompt: 'What next?',
          options: [],
        },
      },
      createdAt: 20,
      updatedAt: 21,
    }
    const approval: Item = {
      ...BASE_ITEM,
      id: 'ITM-3',
      title: 'Ship it?',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'approval',
          state: 'answered',
          prompt: 'Approve release',
          options: ['approve', 'reject'],
          recommended: 'approve',
          sessionId: 'ses-2',
        },
      },
      createdAt: 30,
      updatedAt: 31,
    }

    expect(toDecisionQueueViewModel([decision, question, approval])).toEqual({
      cards: [
        {
          id: 'ITM-1',
          title: 'Pick a direction',
          kind: 'decision',
          state: 'open',
          prompt: 'Which option?',
          options: ['A', 'B'],
          recommended: 'A',
          sessionId: 'ses-1',
          createdAt: 10,
          updatedAt: 11,
        },
        {
          id: 'ITM-2',
          title: 'Open question',
          kind: 'question',
          state: 'open',
          prompt: 'What next?',
          options: [],
          createdAt: 20,
          updatedAt: 21,
        },
        {
          id: 'ITM-3',
          title: 'Ship it?',
          kind: 'approval',
          state: 'answered',
          prompt: 'Approve release',
          options: ['approve', 'reject'],
          recommended: 'approve',
          sessionId: 'ses-2',
          createdAt: 30,
          updatedAt: 31,
        },
      ],
    })
  })

  it('defaults missing or invalid kind and state and omits malformed optionals', () => {
    const bare: Item = { ...BASE_ITEM, id: 'ITM-4', title: 'No fields' }
    const malformed: Item = {
      ...BASE_ITEM,
      id: 'ITM-5',
      title: 'Bad fields',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'other',
          state: 'closed',
          prompt: 42,
          options: 'A',
          recommended: null,
          sessionId: ['ses'],
        },
      },
    }
    const filtered: Item = {
      ...BASE_ITEM,
      id: 'ITM-6',
      title: 'Mixed options',
      capabilities: ['decision'],
      fields: {
        decision: {
          kind: 'approval',
          state: 'open',
          prompt: '',
          options: ['approve', 7, 'reject'],
        },
      },
    }

    expect(toDecisionQueueViewModel([bare, malformed, filtered])).toEqual({
      cards: [
        {
          id: 'ITM-4',
          title: 'No fields',
          kind: 'decision',
          state: 'open',
          createdAt: 100,
          updatedAt: 101,
        },
        {
          id: 'ITM-5',
          title: 'Bad fields',
          kind: 'decision',
          state: 'open',
          createdAt: 100,
          updatedAt: 101,
        },
        {
          id: 'ITM-6',
          title: 'Mixed options',
          kind: 'approval',
          state: 'open',
          prompt: '',
          options: ['approve', 'reject'],
          createdAt: 100,
          updatedAt: 101,
        },
      ],
    })
    expect(toDecisionQueueViewModel([])).toEqual({ cards: [] })
  })

  it('includes answer only when the field is a string', () => {
    const withAnswer: Item = {
      ...BASE_ITEM,
      id: 'ITM-7',
      capabilities: ['decision'],
      fields: { decision: { state: 'answered', answer: 'approve' } },
    }
    const badAnswer: Item = {
      ...BASE_ITEM,
      id: 'ITM-8',
      capabilities: ['decision'],
      fields: { decision: { answer: 7 } },
    }
    const cards = toDecisionQueueViewModel([withAnswer, badAnswer]).cards
    expect(cards[0]).toMatchObject({ answer: 'approve', state: 'answered' })
    expect(cards[1]).not.toHaveProperty('answer')
  })
})

describe('initialDecisionAnswer', () => {
  it('selects the recommendation only when it is an offered option', () => {
    const withOption = (fields: Readonly<Record<string, unknown>>): Item => ({
      ...BASE_ITEM,
      capabilities: ['decision'],
      fields: { decision: fields },
    })
    const [recommendedInOptions] = toDecisionQueueViewModel([
      withOption({ kind: 'decision', state: 'open', options: ['A', 'B'], recommended: 'A' }),
    ]).cards
    const [recommendedMissing] = toDecisionQueueViewModel([
      withOption({ kind: 'decision', state: 'open', options: ['A', 'B'], recommended: 'C' }),
    ]).cards
    const [noRecommended] = toDecisionQueueViewModel([
      withOption({ kind: 'decision', state: 'open', options: ['A', 'B'] }),
    ]).cards
    const [noOptions] = toDecisionQueueViewModel([
      withOption({ kind: 'question', state: 'open', prompt: 'Why?', recommended: 'A' }),
    ]).cards
    if (recommendedInOptions === undefined || recommendedMissing === undefined
      || noRecommended === undefined || noOptions === undefined) {
      throw new Error('expected decision cards')
    }
    expect(initialDecisionAnswer(recommendedInOptions)).toBe('A')
    expect(initialDecisionAnswer(recommendedMissing)).toBeUndefined()
    expect(initialDecisionAnswer(noRecommended)).toBeUndefined()
    expect(initialDecisionAnswer(noOptions)).toBeUndefined()
  })
})

describe('toTimelineViewModel', () => {
  it('merges Matter and DSH events in ascending time order', () => {
    const created: StoredEvent = {
      seq: 1,
      kind: 'item/created',
      itemId: 'ITM-1',
      payload: { item: BASE_ITEM, actor: 'user:owner', at: 100, requestId: 'req-1' },
    }
    const updated: StoredEvent = {
      seq: 2,
      kind: 'item/updated',
      itemId: 'ITM-1',
      payload: { item: BASE_ITEM, changed: ['fields.decision'], actor: 'bot:alpha', at: 300 },
    }
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'tool/result', seq: 10, time: 150, data: { callId: 'c1' } },
      { type: 'deliverables/presented', seq: 11, time: 200 },
    ]

    expect(toTimelineViewModel([created, updated], sessionEvents)).toEqual([
      {
        source: 'matter',
        kind: 'item/created',
        seq: 1,
        time: 100,
        actor: 'user:owner',
        data: created.payload,
      },
      { source: 'dsh', kind: 'tool/result', seq: 10, time: 150, data: { callId: 'c1' } },
      { source: 'dsh', kind: 'deliverables/presented', seq: 11, time: 200 },
      {
        source: 'matter',
        kind: 'item/updated',
        seq: 2,
        time: 300,
        actor: 'bot:alpha',
        data: updated.payload,
      },
    ])
  })

  it('orders equal timestamps with Matter before DSH, then ascending seq', () => {
    const matter: StoredEvent = {
      seq: 2,
      kind: 'item/updated',
      itemId: 'ITM-1',
      payload: { item: BASE_ITEM, changed: [], actor: 'user:owner', at: 500 },
    }
    const earlierDsh: DshSessionEventLike[] = [
      { type: 'tool/call', seq: 9, time: 500 },
      { type: 'tool/result', seq: 8, time: 500 },
    ]
    expect(toTimelineViewModel([matter], earlierDsh).map(entry => `${entry.source}:${entry.seq}`)).toEqual([
      'matter:2',
      'dsh:8',
      'dsh:9',
    ])
  })

  it('defaults malformed times and drops non-string actors', () => {
    const nullPayload = matterEvent(3, null)
    const badTime = matterEvent(4, { actor: 7, at: Number.NaN })
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'tool/call', seq: 1, time: Number.POSITIVE_INFINITY },
      { type: 'tool/result', seq: 2, time: 1 },
    ]

    const entries = toTimelineViewModel([nullPayload, badTime], sessionEvents)
    expect(entries).toEqual([
      { source: 'matter', kind: 'item/updated', seq: 3, time: 0, data: null },
      { source: 'matter', kind: 'item/updated', seq: 4, time: 0, data: { actor: 7, at: Number.NaN } },
      { source: 'dsh', kind: 'tool/call', seq: 1, time: 0 },
      { source: 'dsh', kind: 'tool/result', seq: 2, time: 1 },
    ])
    expect(toTimelineViewModel([], [])).toEqual([])
  })
})

describe('toEvidenceViewModel', () => {
  it('keeps only deliverables/presented and workspace/changes files', () => {
    const sessionEvents: DshSessionEventLike[] = [
      {
        type: 'deliverables/presented',
        seq: 1,
        time: 10,
        data: {
          turn: 1,
          callId: 'c1',
          files: [
            { path: 'reports/a.md', description: 'Summary' },
            { path: 'reports/b.txt' },
          ],
        },
      },
      { type: 'tool/result', seq: 2, time: 20, data: { files: [{ path: 'ignored' }] } },
      {
        type: 'workspace/changes',
        seq: 3,
        time: 30,
        data: {
          turn: 1,
          files: [
            { path: 'src/a.ts', display: 'a.ts', added: 3, deleted: 1 },
            { path: 'img.png', display: 'img.png', added: 0, deleted: 0, binary: true, oversized: true },
          ],
        },
      },
      {
        type: 'deliverables/presented',
        seq: 4,
        time: 40,
        data: { files: [{ path: 'reports/c.pdf', description: 'Final' }] },
      },
    ]

    expect(toEvidenceViewModel(sessionEvents)).toEqual({
      presented: [
        { path: 'reports/a.md', description: 'Summary' },
        { path: 'reports/b.txt' },
        { path: 'reports/c.pdf', description: 'Final' },
      ],
      changes: [
        { path: 'src/a.ts', display: 'a.ts', added: 3, deleted: 1 },
        { path: 'img.png', display: 'img.png', added: 0, deleted: 0, binary: true, oversized: true },
      ],
    })
  })

  it('skips malformed entries and defaults missing numeric and display fields', () => {
    const sessionEvents: DshSessionEventLike[] = [
      { type: 'deliverables/presented', seq: 1, time: 10, data: null },
      { type: 'deliverables/presented', seq: 2, time: 11, data: { files: 'nope' } },
      {
        type: 'deliverables/presented',
        seq: 3,
        time: 12,
        data: {
          files: [
            null,
            { path: 5 },
            { path: '' },
            { path: 'ok.md', description: 9 },
          ],
        },
      },
      { type: 'workspace/changes', seq: 4, time: 20, data: { files: {} } },
      { type: 'workspace/changes', seq: 5, time: 21, data: { files: 'nope' } },
      {
        type: 'workspace/changes',
        seq: 6,
        time: 22,
        data: {
          files: [
            'bad',
            { display: 'missing path' },
            { path: '' },
            { path: 'src/x.ts', added: 'many', deleted: Number.NaN },
            { path: 'src/y.ts', display: 'y.ts', added: 1, deleted: 2, binary: false },
          ],
        },
      },
    ]

    expect(toEvidenceViewModel(sessionEvents)).toEqual({
      presented: [{ path: 'ok.md' }],
      changes: [
        { path: 'src/x.ts', display: 'src/x.ts', added: 0, deleted: 0 },
        { path: 'src/y.ts', display: 'y.ts', added: 1, deleted: 2 },
      ],
    })
    expect(toEvidenceViewModel([])).toEqual({ presented: [], changes: [] })
  })
})
