/**
 * BlockNote document body surface. Boots one editor with the document schema
 * (default prose blocks plus the `matterItemView` embedded block), tracks the
 * DSH host theme, installs the vendored BlockNote stylesheets, and syncs the
 * controlled block tree. BlockNote and Mantine imports stay inside this module
 * so document detail tests can replace it with a lightweight mock.
 *
 * @module @matter/ui-matter/client/apply/views/BlockNoteSurface
 */
import { createElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BlockNoteEditor,
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from '@blocknote/core'
import { createReactBlockSpec } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import type { DocumentBlock, ItemClient, JsonObject, MatterItemViewProps, MatterViewKind } from '../../contract/index.ts'
import { serializeDocumentBlocks, toMatterItemViewBlock } from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { EmbeddedItemView } from './EmbeddedItemView.tsx'
import {
  decodeEmbeddedItemViewProps,
  defaultEmbeddedItemViewProps,
  encodeEmbeddedItemViewProps,
  fromEditorBlocks,
  toEditorBlocks,
  type EditorBlockLike,
  type EditorBlockSeed,
} from './document-editor-blocks.ts'
import { installEditorStyles } from './editor-styles.ts'
import css from './block-note-surface.module.css'

/** Props of the BlockNote document surface. */
export interface BlockNoteSurfaceProps {
  /** Translator bound to the `matter` namespace. */
  readonly t: Translate
  /** Controlled serialized block tree rendered by the editor. */
  readonly blocks: readonly DocumentBlock[]
  /** Whether the editor accepts input. */
  readonly editable: boolean
  /** Called with the updated block tree after each edit. */
  readonly onChange: (blocks: readonly DocumentBlock[]) => void
  /** Live Item client backing embedded views. */
  readonly client?: ItemClient
  /** Document Item id used as the default parentId for new embedded views. */
  readonly itemId: string
}

/** Host callbacks read from refs by the schema's custom block renderer. */
interface DocumentSchemaHost {
  readonly t: () => Translate
  readonly client: () => ItemClient | undefined
  readonly itemId: () => string
}

function useDocumentTheme(): 'light' | 'dark' {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme'),
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const target = document.body
    const observer = new MutationObserver(() => {
      setDark(target.hasAttribute('data-ds-dark-theme'))
    })
    observer.observe(target, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    return () => { observer.disconnect() }
  }, [])
  return dark ? 'dark' : 'light'
}

function createDocumentSchema(host: DocumentSchemaHost) {
  const matterItemView = createReactBlockSpec({
    type: 'matterItemView',
    content: 'none',
    propSchema: {
      view: { default: 'list' as string, type: 'string' as const },
      capability: { default: '', type: 'string' as const },
      parentId: { default: '', type: 'string' as const },
      groupBy: { default: 'status', type: 'string' as const },
      sort: { default: '{"path":"createdAt","dir":"asc"}', type: 'string' as const },
      limit: { default: 20, type: 'number' as const },
    },
  }, {
    render: ({ block, editor }) => {
      const decoded = decodeEmbeddedItemViewProps(block.props, defaultEmbeddedItemViewProps(host.itemId()))
      const viewBlock = toMatterItemViewBlock({ type: 'matterItemView', props: decoded })
      if (viewBlock === undefined) return null
      return (
        <EmbeddedItemView
          t={host.t()}
          client={host.client()}
          block={viewBlock}
          editable={editor.isEditable}
          onViewChange={(view: MatterViewKind) => {
            const next: MatterItemViewProps = { ...viewBlock.props, view }
            const flat: JsonObject = encodeEmbeddedItemViewProps(next)
            editor.updateBlock(block.id, { props: flat as never })
          }}
        />
      )
    },
  })

  return BlockNoteSchema.create({
    blockSpecs: {
      paragraph: defaultBlockSpecs.paragraph,
      heading: defaultBlockSpecs.heading,
      bulletListItem: defaultBlockSpecs.bulletListItem,
      numberedListItem: defaultBlockSpecs.numberedListItem,
      checkListItem: defaultBlockSpecs.checkListItem,
      quote: defaultBlockSpecs.quote,
      divider: defaultBlockSpecs.divider,
      codeBlock: defaultBlockSpecs.codeBlock,
      image: defaultBlockSpecs.image,
      table: defaultBlockSpecs.table,
      matterItemView: matterItemView(),
    },
    inlineContentSpecs: defaultInlineContentSpecs,
    styleSpecs: defaultStyleSpecs,
  })
}

function editorBlocksOf(editor: unknown): readonly EditorBlockLike[] {
  const document = (editor as { readonly document?: readonly EditorBlockLike[] }).document
  return document ?? []
}

/**
 * Render the BlockNote editor surface over one controlled block tree.
 * @param props - translator, blocks, editability, change callback, client, and Item id.
 * @returns the editor surface element.
 */
export function BlockNoteSurface({
  t,
  blocks,
  editable,
  onChange,
  client,
  itemId,
}: BlockNoteSurfaceProps): ReactNode {
  useEffect(() => installEditorStyles(), [])
  const theme = useDocumentTheme()
  const tRef = useRef(t)
  tRef.current = t
  const clientRef = useRef(client)
  clientRef.current = client
  const itemIdRef = useRef(itemId)
  itemIdRef.current = itemId
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const blocksRef = useRef(blocks)
  blocksRef.current = blocks
  const lastEmittedRef = useRef('')
  const mountedRef = useRef(false)

  const editor = useMemo(() => {
    const schema = createDocumentSchema({
      t: () => tRef.current,
      client: () => clientRef.current,
      itemId: () => itemIdRef.current,
    })
    const initial: EditorBlockSeed[] = toEditorBlocks(blocksRef.current)
    const initialContent: readonly EditorBlockSeed[] = initial.length === 0
      ? [{ type: 'paragraph', content: [] }]
      : initial
    const created = BlockNoteEditor.create({
      schema,
      initialContent: initialContent as never,
    })
    lastEmittedRef.current = serializeDocumentBlocks(
      fromEditorBlocks(editorBlocksOf(created), defaultEmbeddedItemViewProps(itemIdRef.current)),
    )
    return created
    // The editor instance is created once per mounted surface; props are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    const key = serializeDocumentBlocks(blocks)
    if (key === lastEmittedRef.current) return
    lastEmittedRef.current = key
    const next = toEditorBlocks(blocks)
    const nextContent: readonly EditorBlockSeed[] = next.length === 0
      ? [{ type: 'paragraph', content: [] }]
      : next
    const loose = editor as unknown as { replaceBlocks: (current: unknown, next: unknown) => void }
    loose.replaceBlocks(editorBlocksOf(editor), nextContent as never)
  }, [blocks, editor])

  const handleChange = (): void => {
    const next = fromEditorBlocks(editorBlocksOf(editor), defaultEmbeddedItemViewProps(itemIdRef.current))
    const key = serializeDocumentBlocks(next)
    if (key === lastEmittedRef.current) return
    lastEmittedRef.current = key
    onChangeRef.current(next)
  }

  const viewProps: Record<string, unknown> = {
    editor,
    editable,
    theme,
    sideMenu: false,
    formattingToolbar: false,
    slashMenu: false,
    onChange: handleChange,
    className: css.surface,
  }

  return createElement(BlockNoteView as never, viewProps)
}
