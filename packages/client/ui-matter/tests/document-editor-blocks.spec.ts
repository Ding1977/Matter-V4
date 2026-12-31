import { describe, expect, it } from 'vitest'
import type { DocumentBlock, MatterItemViewProps } from '../src/client/contract/index.ts'
import { toMatterItemViewBlock } from '../src/client/domain/index.ts'
import {
  DOCUMENT_BLOCK_TYPES,
  EMBEDDED_VIEW_KINDS,
  blocksToMarkdown,
  cleanJsonValue,
  decodeEmbeddedItemViewProps,
  defaultEmbeddedItemViewProps,
  describeEmbeddedQuery,
  encodeEmbeddedItemViewProps,
  encodeEmbeddedSort,
  fromEditorBlocks,
  hasOnlySupportedBlocks,
  isEmbeddedViewKind,
  isSupportedDocumentBlock,
  toEditorBlocks,
  type EditorBlockLike,
} from '../src/client/apply/views/document-editor-blocks.ts'

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected value')
  return value
}

const fallback: MatterItemViewProps = {
  view: 'board',
  capability: 'acceptance',
  parentId: 'ITM-1',
  groupBy: 'none',
  sort: { path: 'title', dir: 'desc' },
  limit: 10,
}

function embedded(overrides: Partial<MatterItemViewProps> = {}): DocumentBlock {
  return {
    type: 'matterItemView',
    props: { ...fallback, ...overrides },
  }
}

describe('document block whitelist', () => {
  it('exposes the editable block types and view kinds', () => {
    expect(DOCUMENT_BLOCK_TYPES).toContain('paragraph')
    expect(DOCUMENT_BLOCK_TYPES).toContain('matterItemView')
    expect(EMBEDDED_VIEW_KINDS).toEqual(['list', 'table', 'board', 'progress', 'calendar', 'card', 'map'])
    expect(isEmbeddedViewKind('list')).toBe(true)
    expect(isEmbeddedViewKind('table')).toBe(true)
    expect(isEmbeddedViewKind('board')).toBe(true)
    expect(isEmbeddedViewKind('progress')).toBe(true)
    expect(isEmbeddedViewKind('calendar')).toBe(true)
    expect(isEmbeddedViewKind('card')).toBe(true)
    expect(isEmbeddedViewKind('map')).toBe(true)
    expect(isEmbeddedViewKind('grid')).toBe(false)
    expect(isSupportedDocumentBlock('paragraph')).toBe(true)
    expect(isSupportedDocumentBlock('unknown')).toBe(false)
  })

  it('checks nested children for unsupported types', () => {
    expect(hasOnlySupportedBlocks([{ type: 'paragraph' }])).toBe(true)
    expect(hasOnlySupportedBlocks([{ type: 'paragraph', children: [{ type: 'table' }] }])).toBe(true)
    expect(hasOnlySupportedBlocks([{ type: 'video' }])).toBe(false)
    expect(hasOnlySupportedBlocks([{ type: 'paragraph', children: [{ type: 'video' }] }])).toBe(false)
  })
})

describe('embedded view props encoding', () => {
  it('builds default props with and without a parent id', () => {
    expect(defaultEmbeddedItemViewProps('ITM-20')).toEqual({
      view: 'list',
      parentId: 'ITM-20',
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'asc' },
      limit: 20,
    })
    expect(defaultEmbeddedItemViewProps()).toEqual({
      view: 'list',
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'asc' },
      limit: 20,
    })
    expect(defaultEmbeddedItemViewProps('').parentId).toBeUndefined()
  })

  it('encodes sort and props into flat BlockNote props', () => {
    expect(encodeEmbeddedSort({ path: 'updatedAt', dir: 'desc' })).toBe('{"path":"updatedAt","dir":"desc"}')
    expect(encodeEmbeddedItemViewProps(fallback)).toEqual({
      view: 'board',
      capability: 'acceptance',
      parentId: 'ITM-1',
      groupBy: 'none',
      sort: '{"path":"title","dir":"desc"}',
      limit: 10,
    })
    const minimal: MatterItemViewProps = {
      view: 'list',
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'asc' },
      limit: 5,
    }
    expect(encodeEmbeddedItemViewProps(minimal)).toEqual({
      view: 'list',
      capability: '',
      parentId: '',
      groupBy: 'status',
      sort: '{"path":"createdAt","dir":"asc"}',
      limit: 5,
    })
  })

  it('decodes flat props and falls back on invalid fields', () => {
    expect(decodeEmbeddedItemViewProps('not-a-record', fallback)).toEqual(fallback)
    expect(decodeEmbeddedItemViewProps(undefined, fallback)).toEqual(fallback)
    const flat = {
      view: 'table',
      capability: 'phase',
      parentId: 'ITM-2',
      groupBy: 'status',
      sort: '{"path":"title","dir":"asc"}',
      limit: 30,
    }
    expect(decodeEmbeddedItemViewProps(flat, fallback)).toEqual({
      view: 'table',
      capability: 'phase',
      parentId: 'ITM-2',
      groupBy: 'status',
      sort: { path: 'title', dir: 'asc' },
      limit: 30,
    })
    // Empty strings drop optional fields; invalid values fall back.
    expect(decodeEmbeddedItemViewProps({
      view: 'nope',
      capability: '',
      parentId: '',
      groupBy: '',
      sort: { path: 'title', dir: 'asc' },
      limit: 999,
    }, fallback)).toEqual({
      view: 'board',
      groupBy: 'none',
      sort: { path: 'title', dir: 'asc' },
      limit: 10,
    })
    // Bad JSON, bad sort objects, and missing sort fall back to default sort.
    expect(decodeEmbeddedItemViewProps({ ...flat, sort: '{bad' }, fallback).sort).toEqual(fallback.sort)
    expect(decodeEmbeddedItemViewProps({ ...flat, sort: '[]' }, fallback).sort).toEqual(fallback.sort)
    expect(decodeEmbeddedItemViewProps({ ...flat, sort: '{"path":"","dir":"asc"}' }, fallback).sort).toEqual(fallback.sort)
    expect(decodeEmbeddedItemViewProps({ ...flat, sort: '{"path":"title","dir":"up"}' }, fallback).sort).toEqual(fallback.sort)
    expect(decodeEmbeddedItemViewProps({ ...flat, sort: 42 }, fallback).sort).toEqual(fallback.sort)
    // Non-string optional fields fall back, and non-integer limits fall back.
    expect(decodeEmbeddedItemViewProps({ ...flat, capability: 5, parentId: null, limit: 1.5 }, fallback)).toEqual({
      view: 'table',
      capability: 'acceptance',
      parentId: 'ITM-1',
      groupBy: 'status',
      sort: { path: 'title', dir: 'asc' },
      limit: 10,
    })
    // A groupBy that fails domain validation falls back to the whole defaults.
    expect(decodeEmbeddedItemViewProps({
      view: 'list',
      groupBy: 'bad',
      sort: '{"path":"title","dir":"asc"}',
      limit: 5,
    }, fallback)).toEqual(fallback)
  })
})

describe('JSON cleanup', () => {
  it('drops undefined, functions, and non-finite numbers', () => {
    expect(cleanJsonValue(null)).toBeNull()
    expect(cleanJsonValue('text')).toBe('text')
    expect(cleanJsonValue(true)).toBe(true)
    expect(cleanJsonValue(3)).toBe(3)
    expect(cleanJsonValue(Number.NaN)).toBeUndefined()
    expect(cleanJsonValue(undefined)).toBeUndefined()
    expect(cleanJsonValue(() => 1)).toBeUndefined()
    expect(cleanJsonValue([1, undefined, 'a', Number.POSITIVE_INFINITY])).toEqual([1, 'a'])
    expect(cleanJsonValue({ a: 1, b: undefined, c: { d: 'x', e: Number.NaN } })).toEqual({ a: 1, c: { d: 'x' } })
  })
})

describe('toEditorBlocks', () => {
  it('converts supported blocks and skips unsupported ones', () => {
    const tree: DocumentBlock[] = [
      { type: 'video' },
      { id: 'b1', type: 'paragraph', props: { textAlignment: 'left' }, content: [{ type: 'text', text: 'hello', styles: {} }] },
      { type: 'heading', props: { level: 2 } },
      embedded(),
      { type: 'paragraph', children: [{ type: 'video' }] },
      { type: 'paragraph', children: [] },
      { type: 'paragraph', children: [{ type: 'paragraph' }] },
    ]
    const seeds = toEditorBlocks(tree)
    expect(seeds).toHaveLength(6)
    expect(seeds[0]).toEqual({
      id: 'b1',
      type: 'paragraph',
      props: { textAlignment: 'left' },
      content: [{ type: 'text', text: 'hello', styles: {} }],
    })
    expect(seeds[1]).toEqual({ type: 'heading', props: { level: 2 } })
    expect(seeds[2]).toEqual({
      type: 'matterItemView',
      props: {
        view: 'board',
        capability: 'acceptance',
        parentId: 'ITM-1',
        groupBy: 'none',
        sort: '{"path":"title","dir":"desc"}',
        limit: 10,
      },
    })
    expect(seeds[3]).toEqual({ type: 'paragraph' })
    expect(seeds[4]).toEqual({ type: 'paragraph' })
    expect(seeds[5]).toEqual({ type: 'paragraph', children: [{ type: 'paragraph' }] })
  })

  it('uses defaults for an invalid embedded block and keeps nested children', () => {
    const seeds = toEditorBlocks([
      { type: 'matterItemView', props: { view: 'nope' }, children: [{ type: 'paragraph' }] },
      { type: 'table', content: null },
      { type: 'paragraph', content: 'plain' },
    ])
    expect(seeds[0]?.props).toEqual({
      view: 'list',
      capability: '',
      parentId: '',
      groupBy: 'status',
      sort: '{"path":"createdAt","dir":"asc"}',
      limit: 20,
    })
    expect(seeds[0]?.children).toEqual([{ type: 'paragraph' }])
    expect(seeds[1]).toEqual({ type: 'table' })
    expect(seeds[2]).toEqual({ type: 'paragraph', content: 'plain' })
  })
})

describe('fromEditorBlocks', () => {
  it('converts editor blocks back to stored blocks', () => {
    const editorBlocks: EditorBlockLike[] = [
      { type: 'unsupported' },
      {
        id: 'b1',
        type: 'paragraph',
        props: { textAlignment: 'left', textColor: undefined },
        content: [{ type: 'text', text: 'hi', styles: {} }],
      },
      {
        type: 'matterItemView',
        props: {
          view: 'table',
          capability: '',
          parentId: 'ITM-1',
          groupBy: 'status',
          sort: '{"path":"title","dir":"asc"}',
          limit: 15,
        },
      },
      { type: 'paragraph', children: [{ type: 'unsupported' }] },
      { type: 'paragraph', children: [{ type: 'divider' }] },
    ]
    const blocks = fromEditorBlocks(editorBlocks, fallback)
    expect(blocks).toEqual([
      {
        id: 'b1',
        type: 'paragraph',
        props: { textAlignment: 'left' },
        content: [{ type: 'text', text: 'hi', styles: {} }],
      },
      {
        type: 'matterItemView',
        props: {
          view: 'table',
          parentId: 'ITM-1',
          groupBy: 'status',
          sort: { path: 'title', dir: 'asc' },
          limit: 15,
        },
      },
      { type: 'paragraph' },
      { type: 'paragraph', children: [{ type: 'divider' }] },
    ])
  })

  it('falls back for invalid embedded props and cleans non-object props', () => {
    const blocks = fromEditorBlocks([
      { type: 'matterItemView', props: { view: 'bad', groupBy: 'bad' } },
      { type: 'paragraph', props: null as never },
    ])
    expect(blocks[0]).toEqual({ type: 'matterItemView', props: defaultEmbeddedItemViewProps() })
    expect(blocks[1]).toEqual({ type: 'paragraph' })
    expect(fromEditorBlocks([{ type: 'paragraph', props: [] as never }])).toEqual([{ type: 'paragraph' }])
  })
})

describe('blocksToMarkdown', () => {
  it('renders each supported block type and skips embedded views', () => {
    const markdown = blocksToMarkdown([
      { type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: 'Title', styles: {} }] },
      { type: 'heading', props: { level: '9' }, content: 'clamped' },
      { type: 'heading', props: { level: 'nope' }, content: 'default' },
      { type: 'heading', content: 'no-props' },
      { type: 'heading', props: {}, content: 'empty-props' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello ', styles: {} }, { type: 'text', text: 'world', styles: {} }, '!', 42] },
      { type: 'paragraph', content: 'plain' },
      { type: 'quote', content: 'quoted' },
      { type: 'bulletListItem', content: 'item' },
      { type: 'numberedListItem', content: 'first' },
      { type: 'checkListItem', props: { checked: 'true' }, content: 'done' },
      { type: 'checkListItem', props: { checked: true }, content: 'done-bool' },
      { type: 'checkListItem', content: 'todo' },
      { type: 'divider' },
      { type: 'codeBlock', content: 'const x = 1' },
      { type: 'image', props: { url: 'https://x/y.png', caption: 'pic' } },
      { type: 'image', props: {} },
      embedded(),
      { type: 'paragraph', content: [{ text: 'no-type' }, { type: 'text', text: 7 }] },
      { type: 'paragraph', children: [{ type: 'paragraph', content: 'child' }] },
      { type: 'paragraph', children: [] },
      { type: 'table', content: 'not-a-table' },
      { type: 'table', content: { rows: 'nope' } },
    ])
    expect(markdown).toContain('## Title')
    expect(markdown).toContain('###### clamped')
    expect(markdown).toContain('# default')
    expect(markdown).toContain('# no-props')
    expect(markdown).toContain('Hello world!')
    expect(markdown).toContain('> quoted')
    expect(markdown).toContain('- item')
    expect(markdown).toContain('1. first')
    expect(markdown).toContain('- [x] done')
    expect(markdown).toContain('- [x] done-bool')
    expect(markdown).toContain('- [ ] todo')
    expect(markdown).toContain('---')
    expect(markdown).toContain('```\nconst x = 1\n```')
    expect(markdown).toContain('![pic](https://x/y.png)')
    expect(markdown).toContain('![]()')
    expect(markdown).toContain('child')
  })

  it('renders table rows with array and wrapped cells', () => {
    const markdown = blocksToMarkdown([
      {
        type: 'table',
        content: {
          rows: [
            { cells: [[{ type: 'text', text: 'A', styles: {} }], { content: [{ type: 'text', text: 'B', styles: {} }] }, 'other'] },
            { cells: [] },
            'not-a-row',
            { notCells: true },
          ],
        },
      },
    ])
    expect(markdown).toContain('| A | B |  |')
  })

  it('returns an empty string for an empty tree', () => {
    expect(blocksToMarkdown([])).toBe('')
    expect(blocksToMarkdown([{ type: 'matterItemView', props: fallback }, { type: 'paragraph', children: [{ type: 'matterItemView', props: fallback }] }])).toBe('')
  })
})

describe('describeEmbeddedQuery', () => {
  it('describes parent and capability filters', () => {
    const both = required(toMatterItemViewBlock({ type: 'matterItemView', props: fallback }))
    expect(describeEmbeddedQuery(both)).toBe('list({ parentId: ITM-1, capability: acceptance })')
    const parentOnly = required(toMatterItemViewBlock({
      type: 'matterItemView',
      props: { view: 'list', parentId: 'ITM-2', groupBy: 'status', sort: { path: 'createdAt', dir: 'asc' }, limit: 5 },
    }))
    expect(describeEmbeddedQuery(parentOnly)).toBe('list({ parentId: ITM-2 })')
    const capabilityOnly = required(toMatterItemViewBlock({
      type: 'matterItemView',
      props: { view: 'list', capability: 'phase', groupBy: 'none', sort: { path: 'title', dir: 'desc' }, limit: 5 },
    }))
    expect(describeEmbeddedQuery(capabilityOnly)).toBe('list({ capability: phase })')
    const none = required(toMatterItemViewBlock({
      type: 'matterItemView',
      props: { view: 'board', groupBy: 'status', sort: { path: 'createdAt', dir: 'asc' }, limit: 5 },
    }))
    expect(describeEmbeddedQuery(none)).toBe('list({})')
  })
})
