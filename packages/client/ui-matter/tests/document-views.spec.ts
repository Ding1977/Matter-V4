import { describe, expect, it } from 'vitest'
import type { DocumentBlock, DocumentBlockProps, Item } from '../src/client/contract/index.ts'
import {
  parseDocumentBlocks,
  serializeDocumentBlocks,
  toAcceptanceViewModel,
  toDocumentAsideViewModel,
  toDocumentBlocks,
  toDocumentDecisionsViewModel,
  toDocumentEvidenceViewModel,
  toMatterItemViewBlock,
  toMatterItemViewBlocks,
  toMatterItemViewQuery,
  type DshSessionEventLike,
} from '../src/client/domain/index.ts'

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected value')
  return value
}

function baseItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'ITM-20',
    title: 'Migration doc',
    status: 'open',
    rev: 1,
    createdAt: 10,
    updatedAt: 20,
    parentId: null,
    capabilities: ['document'],
    fields: { document: { blocks: '[]' } },
    ...overrides,
  }
}

const baseProps = {
  view: 'list',
  capability: 'acceptance',
  parentId: 'ITM-20',
  groupBy: 'status',
  sort: { path: 'createdAt', dir: 'desc' },
  limit: 20,
}

function embeddedRaw(props: unknown): DocumentBlock {
  return { type: 'matterItemView', props: props as DocumentBlockProps }
}

function decisionItem(id: string, parentId: string | null, fields: Record<string, unknown>): Item {
  return {
    id,
    title: `Decision ${id}`,
    status: 'open',
    rev: 1,
    createdAt: 10,
    updatedAt: 11,
    parentId,
    capabilities: ['decision'],
    fields: { decision: fields },
  }
}

const d1 = decisionItem('DEC-1', 'ITM-20', {
  kind: 'decision',
  state: 'open',
  prompt: 'Pick?',
  options: ['A', 'B'],
  recommended: 'A',
  sessionId: 'ses-1',
})
const d2 = decisionItem('DEC-2', null, {
  kind: 'approval',
  state: 'open',
  prompt: 'Approve?',
  options: ['approve', 'reject'],
  sessionId: 'ses-2',
})
const d3 = decisionItem('DEC-3', 'OTHER', {
  kind: 'question',
  state: 'open',
  prompt: 'Why?',
  sessionId: 7,
})
const answered = decisionItem('DEC-4', null, {
  kind: 'approval',
  state: 'answered',
  prompt: 'Done?',
  options: ['yes'],
  answer: 'yes',
  sessionId: 'ses-3',
})

describe('document block parsing and serialization', () => {
  it('parses and serializes a valid block tree with nested children', () => {
    const tree: DocumentBlock[] = [
      {
        id: 'b1',
        type: 'heading',
        props: { level: 1 },
        content: [{ type: 'text', text: 'Title', styles: {} }],
        children: [
          { id: 'b2', type: 'paragraph', content: [{ type: 'text', text: 'Nested', styles: {} }], children: [] },
        ],
      },
      {
        id: 'b3',
        type: 'matterItemView',
        props: {
          view: 'table',
          capability: 'acceptance',
          parentId: 'ITM-20',
          groupBy: 'milestone.title',
          sort: { path: 'createdAt', dir: 'desc' },
          limit: 50,
        },
        content: [],
        children: [],
      },
    ]
    const raw = JSON.stringify(tree)
    const parsed = parseDocumentBlocks(raw)
    expect(parsed).toEqual({ blocks: tree, malformed: false })
    expect(serializeDocumentBlocks(parsed.blocks)).toBe(raw)
    expect(parseDocumentBlocks('[]')).toEqual({ blocks: [], malformed: false })
  })

  it('tolerates invalid JSON, non-array roots, and damaged block nodes', () => {
    expect(parseDocumentBlocks(undefined)).toEqual({ blocks: [], malformed: false })
    expect(parseDocumentBlocks('{not json')).toEqual({ blocks: [], malformed: true })
    expect(parseDocumentBlocks('{}')).toEqual({ blocks: [], malformed: true })
    expect(parseDocumentBlocks('"text"')).toEqual({ blocks: [], malformed: true })

    const messy = [
      null,
      'not-a-block',
      { type: '' },
      { type: 7 },
      { type: 'paragraph', id: 5, props: 'bad', content: 'keep', children: 'bad' },
      { type: 'paragraph', id: 'b1', props: [], content: ['inline'] },
      { type: 'paragraph', props: null, content: null },
      { type: 'bulletListItem', children: [null, { type: 'paragraph', content: 'child' }] },
    ]
    const parsed = parseDocumentBlocks(JSON.stringify(messy))
    expect(parsed.malformed).toBe(true)
    expect(parsed.blocks).toEqual([
      { type: 'paragraph', content: 'keep' },
      { id: 'b1', type: 'paragraph', content: ['inline'] },
      { type: 'paragraph', content: null },
      { type: 'bulletListItem', children: [{ type: 'paragraph', content: 'child' }] },
    ])
  })

  it('decodes the document field of an Item with missing and malformed values', () => {
    expect(toDocumentBlocks(baseItem({ capabilities: [], fields: {} }))).toEqual({ blocks: [], malformed: false })
    expect(toDocumentBlocks(baseItem({ fields: { document: {} } }))).toEqual({ blocks: [], malformed: false })
    expect(toDocumentBlocks(baseItem({ fields: { document: { blocks: 42 } } }))).toEqual({
      blocks: [],
      malformed: true,
    })
    expect(toDocumentBlocks(baseItem({ fields: { document: { blocks: '{' } } }))).toEqual({
      blocks: [],
      malformed: true,
    })
    const tree: DocumentBlock[] = [{ id: 'b1', type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }]
    expect(toDocumentBlocks(baseItem({ fields: { document: { blocks: JSON.stringify(tree) } } }))).toEqual({
      blocks: tree,
      malformed: false,
    })
  })
})

describe('matterItemView embedded blocks', () => {
  it('validates and normalizes embedded blocks with optional fields', () => {
    expect(toMatterItemViewBlock({ type: 'paragraph' })).toBeUndefined()

    const full: DocumentBlock = {
      id: 'b1',
      type: 'matterItemView',
      props: { ...baseProps },
      content: [],
      children: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', styles: {} }] }],
    }
    expect(toMatterItemViewBlock(full)).toEqual(full)

    const minimal = toMatterItemViewBlock({
      type: 'matterItemView',
      props: { view: 'board', groupBy: 'none', sort: { path: 'title', dir: 'asc' }, limit: 1 },
    })
    expect(minimal).toEqual({
      type: 'matterItemView',
      props: { view: 'board', groupBy: 'none', sort: { path: 'title', dir: 'asc' }, limit: 1 },
    })

    const table = toMatterItemViewBlock(embeddedRaw({
      view: 'table',
      groupBy: 'acceptance.criteria',
      sort: { path: 'createdAt', dir: 'desc' },
      limit: 500,
    }))
    expect(table?.props.view).toBe('table')
    expect(table?.props.groupBy).toBe('acceptance.criteria')
    expect(table?.props.limit).toBe(500)
  })

  it('accepts every one of the seven view kinds', () => {
    for (const view of ['list', 'table', 'board', 'progress', 'calendar', 'card', 'map'] as const) {
      const block = toMatterItemViewBlock({ type: 'matterItemView', props: { ...baseProps, view } })
      expect(block?.props.view).toBe(view)
    }
  })

  it('rejects malformed embedded props without throwing', () => {
    const invalidProps: unknown[] = [
      undefined,
      null,
      [],
      { ...baseProps, view: 'grid' },
      { ...baseProps, view: 5 },
      { ...baseProps, groupBy: 5 },
      { ...baseProps, groupBy: 'nodots' },
      { ...baseProps, groupBy: '.x' },
      { ...baseProps, groupBy: 'x.' },
      { ...baseProps, sort: 'bad' },
      { ...baseProps, sort: { path: 7, dir: 'asc' } },
      { ...baseProps, sort: { path: '', dir: 'asc' } },
      { ...baseProps, sort: { path: 'title', dir: 'up' } },
      { ...baseProps, limit: '20' },
      { ...baseProps, limit: 1.5 },
      { ...baseProps, limit: 0 },
      { ...baseProps, limit: 501 },
      { ...baseProps, capability: 7 },
      { ...baseProps, parentId: 7 },
    ]
    for (const props of invalidProps) {
      expect(toMatterItemViewBlock(embeddedRaw(props)), JSON.stringify(props)).toBeUndefined()
    }
  })

  it('collects valid embedded blocks in document order', () => {
    const tree: DocumentBlock[] = [
      { type: 'paragraph', content: [] },
      { type: 'matterItemView', props: baseProps },
      {
        type: 'bulletListItem',
        children: [
          { type: 'matterItemView', props: { ...baseProps, groupBy: 'none' } },
          embeddedRaw({ ...baseProps, limit: 0 }),
        ],
      },
    ]
    const blocks = toMatterItemViewBlocks(tree)
    expect(blocks).toHaveLength(2)
    expect(blocks.map(block => block.props.groupBy)).toEqual(['status', 'none'])
  })

  it('builds the read-only list query from block props without copying Items', () => {
    const full = required(toMatterItemViewBlock({ type: 'matterItemView', props: baseProps }))
    expect(toMatterItemViewQuery(full)).toEqual({
      capability: 'acceptance',
      parentId: 'ITM-20',
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      limit: 20,
    })
    expect(toMatterItemViewQuery(full)).not.toHaveProperty('cursor')

    const minimal = required(toMatterItemViewBlock({
      type: 'matterItemView',
      props: { view: 'list', groupBy: 'none', sort: { path: 'title', dir: 'asc' }, limit: 10 },
    }))
    const withCursor = toMatterItemViewQuery(minimal, { cursor: 'page-2' })
    expect(withCursor).toEqual({
      orderBy: [{ path: 'title', dir: 'asc' }],
      limit: 10,
      cursor: 'page-2',
    })
    expect(withCursor).not.toHaveProperty('capability')
    expect(withCursor).not.toHaveProperty('parentId')
  })
})

describe('document detail aside projections', () => {
  it('projects acceptance criteria with local completion state', () => {
    expect(toAcceptanceViewModel(baseItem({ capabilities: [], fields: {} }))).toEqual({
      criteria: [],
      done: 0,
      total: 0,
    })
    expect(toAcceptanceViewModel(baseItem({ fields: { acceptance: { criteria: 'not-array' } } }))).toEqual({
      criteria: [],
      done: 0,
      total: 0,
    })
    const withCriteria = baseItem({
      capabilities: ['document', 'acceptance'],
      fields: { acceptance: { criteria: ['first', 7, 'second', null, 'third'] } },
    })
    expect(toAcceptanceViewModel(withCriteria)).toEqual({
      criteria: [
        { text: 'first', done: false },
        { text: 'second', done: false },
        { text: 'third', done: false },
      ],
      done: 0,
      total: 3,
    })
    expect(toAcceptanceViewModel(withCriteria, ['first', 'third', 'unknown'])).toEqual({
      criteria: [
        { text: 'first', done: true },
        { text: 'second', done: false },
        { text: 'third', done: true },
      ],
      done: 2,
      total: 3,
    })
  })

  it('projects decisions associated by parentId or sessionId and falls back to all', () => {
    expect(toDocumentDecisionsViewModel([d1, d2]).cards.map(card => card.id)).toEqual(['DEC-1', 'DEC-2'])
    expect(toDocumentDecisionsViewModel([d1, d2], { itemId: 'ITM-20' }).cards.map(card => card.id))
      .toEqual(['DEC-1'])
    expect(toDocumentDecisionsViewModel([d1, d2], { itemId: 'NOPE' }).cards.map(card => card.id))
      .toEqual(['DEC-1', 'DEC-2'])
    expect(toDocumentDecisionsViewModel([d1, d2], { sessionId: 'ses-2' }).cards.map(card => card.id))
      .toEqual(['DEC-2'])

    const noDecisionFields: Item = { ...d1, id: 'DEC-5', fields: {} }
    expect(toDocumentDecisionsViewModel([d1, d3, noDecisionFields], { sessionId: 'none' }).cards.map(card => card.id))
      .toEqual(['DEC-1', 'DEC-3', 'DEC-5'])
    expect(toDocumentDecisionsViewModel([])).toEqual({ cards: [] })

    const answeredCard = toDocumentDecisionsViewModel([answered], { sessionId: 'ses-3' }).cards[0]
    expect(answeredCard?.answer).toBe('yes')
    expect(answeredCard?.state).toBe('answered')
  })

  it('reuses the evidence projection for detail session events', () => {
    const events: DshSessionEventLike[] = [
      {
        type: 'deliverables/presented',
        seq: 1,
        time: 10,
        data: { files: [{ path: 'a.ts', description: 'x' }] },
      },
      {
        type: 'workspace/changes',
        seq: 2,
        time: 20,
        data: { files: [{ path: 'a.ts', added: 3, deleted: 1 }] },
      },
    ]
    expect(toDocumentEvidenceViewModel(events)).toEqual({
      presented: [{ path: 'a.ts', description: 'x' }],
      changes: [{ path: 'a.ts', display: 'a.ts', added: 3, deleted: 1 }],
    })
    expect(toDocumentEvidenceViewModel([])).toEqual({ presented: [], changes: [] })
  })

  it('projects all aside tabs with default and full options', () => {
    const doc = baseItem({
      capabilities: ['document', 'acceptance'],
      fields: { document: { blocks: '[]' }, acceptance: { criteria: ['a', 'b'] } },
    })
    expect(toDocumentAsideViewModel(doc)).toEqual({
      acceptance: {
        criteria: [
          { text: 'a', done: false },
          { text: 'b', done: false },
        ],
        done: 0,
        total: 2,
      },
      evidence: { presented: [], changes: [] },
      decisions: { cards: [] },
    })

    const events: DshSessionEventLike[] = [
      { type: 'deliverables/presented', seq: 1, time: 10, data: { files: [{ path: 'a.ts' }] } },
    ]
    const aside = toDocumentAsideViewModel(doc, {
      sessionEvents: events,
      decisionItems: [d1, d2],
      completedCriteria: ['a'],
      sessionId: 'ses-2',
    })
    expect(aside.acceptance.done).toBe(1)
    expect(aside.evidence.presented).toEqual([{ path: 'a.ts' }])
    expect(aside.decisions.cards.map(card => card.id)).toEqual(['DEC-1', 'DEC-2'])

    const withoutSession = toDocumentAsideViewModel(doc, {
      sessionEvents: events,
      decisionItems: [d1, d2],
    })
    expect(withoutSession.decisions.cards.map(card => card.id)).toEqual(['DEC-1'])
  })
})
