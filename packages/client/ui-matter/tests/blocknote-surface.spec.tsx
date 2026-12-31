// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator } from '../src/client/apply/locale.ts'
import { mount } from './component-harness.tsx'

const { editorCreate, createdEditor } = vi.hoisted(() => {
  const createdEditor = { document: [], isEditable: true }
  const editorCreate = vi.fn(() => createdEditor)
  return { editorCreate, createdEditor }
})

vi.mock('@blocknote/core', () => ({
  BlockNoteEditor: { create: () => editorCreate() },
  BlockNoteSchema: { create: (value: unknown) => value },
  defaultBlockSpecs: {
    paragraph: {},
    heading: {},
    bulletListItem: {},
    numberedListItem: {},
    checkListItem: {},
    quote: {},
    divider: {},
    codeBlock: {},
    image: {},
    table: {},
  },
  defaultInlineContentSpecs: {},
  defaultStyleSpecs: {},
}))

vi.mock('@blocknote/react', () => ({
  createReactBlockSpec: () => () => ({}),
}))

vi.mock('@blocknote/mantine', () => ({
  BlockNoteView: ({ editor }: { readonly editor?: unknown }) =>
    createElement('div', { 'data-test-editor': editor === undefined ? 'missing' : 'present' }),
}))

import { BlockNoteSurface } from '../src/client/apply/views/BlockNoteSurface.tsx'

afterEach(() => {
  document.body.innerHTML = ''
  document.head.innerHTML = ''
  vi.clearAllMocks()
})

describe('BlockNoteSurface', () => {
  it('passes the created editor instance to BlockNoteView', async () => {
    const mounted = await mount(createElement(BlockNoteSurface, {
      t: createTranslator(),
      blocks: [],
      editable: true,
      onChange: () => {},
      itemId: 'ITM-20',
    }))
    expect(editorCreate).toHaveBeenCalledTimes(1)
    expect(mounted.container.querySelector('[data-test-editor="present"]')).not.toBeNull()
    expect(editorCreate.mock.results[0]?.value).toBe(createdEditor)
    await mounted.unmount()
  })
})
