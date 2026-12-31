/**
 * Document body section: parses `document.blocks`, renders the BlockNote editor
 * (or a read-only Markdown fallback for malformed or unsupported trees), and
 * debounces edits into `setFields(itemId, 'document', { values: { blocks } })`
 * for 800ms. A save that returns a revision beyond the local baseline, or a
 * conflict error, flips the editor read-only with a reload action; no
 * per-block merge is attempted.
 *
 * @module @matter/ui-matter/client/apply/views/DocumentBody
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { Button, MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Lock, RefreshCw, Table2, TriangleAlert } from 'lucide-react'
import type { DocumentBlock, DocumentDetailClient, Item } from '../../contract/index.ts'
import { serializeDocumentBlocks, toDocumentBlocks } from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { BlockNoteSurface } from './BlockNoteSurface.tsx'
import {
  blocksToMarkdown,
  defaultEmbeddedItemViewProps,
  hasOnlySupportedBlocks,
} from './document-editor-blocks.ts'
import css from './document-body.module.css'

const defaultTranslator = createTranslator()
const LOCAL_ACTOR = 'user:local'
const DEFAULT_AUTOSAVE_DELAY_MS = 800

/** Autosave lifecycle shown in the body status line. */
type SaveState = 'idle' | 'saving' | 'saved' | 'error' | 'conflict'

/** Props of the document body section. */
export interface DocumentBodyProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Document Item carrying `document.blocks` and the revision baseline. */
  readonly item: Item
  /** Item client used for `setFields` and embedded views; omitted pose read-only. */
  readonly client?: DocumentDetailClient
  /** Called with the saved Item after a successful write. */
  readonly onItemSaved?: (item: Item) => void
  /** Re-read the Item after a conflict; the page remounts this section. */
  readonly onReload: () => void
  /** Autosave debounce in milliseconds; defaults to 800. */
  readonly autosaveDelayMs?: number
}

function errorCodeOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { readonly code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

function isConflictFailure(error: unknown): boolean {
  if (errorCodeOf(error) === 'item/conflict') return true
  return error instanceof Error && /conflict/i.test(error.message)
}

/**
 * Render the document body editor with autosave state, conflict handling, and
 * the read-only fallback for uneditable block trees.
 * @param props - translator, document Item, client, save and reload callbacks, debounce.
 * @returns the body section element.
 */
export function DocumentBody({
  t = defaultTranslator,
  item,
  client,
  onItemSaved,
  onReload,
  autosaveDelayMs = DEFAULT_AUTOSAVE_DELAY_MS,
}: DocumentBodyProps): ReactNode {
  const parsed = useMemo(() => toDocumentBlocks(item), [item])
  const supported = useMemo(() => !parsed.malformed && hasOnlySupportedBlocks(parsed.blocks), [parsed])
  const markdown = useMemo(() => blocksToMarkdown(parsed.blocks), [parsed])
  const markdownLabels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('markdown.copy'), copiedLabel: t('markdown.copied') },
    footnotes: t('markdown.footnotes'),
  }), [t])

  const [blocks, setBlocks] = useState<readonly DocumentBlock[]>(() => parsed.blocks)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [conflict, setConflict] = useState(false)

  const blocksRef = useRef(blocks)
  blocksRef.current = blocks
  const clientRef = useRef(client)
  clientRef.current = client
  const itemIdRef = useRef(item.id)
  itemIdRef.current = item.id
  const onSavedRef = useRef(onItemSaved)
  onSavedRef.current = onItemSaved
  const baselineRevRef = useRef(item.rev)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savingRef = useRef(false)
  const queuedRef = useRef(false)
  const dirtyRef = useRef(false)
  const conflictRef = useRef(false)
  const disposedRef = useRef(false)
  const delayRef = useRef(autosaveDelayMs)
  delayRef.current = autosaveDelayMs

  const scheduleSave = useCallback((): void => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      void saveNowRef.current()
    }, delayRef.current)
  }, [])

  const saveNow = useCallback(async (): Promise<void> => {
    const activeClient = clientRef.current
    if (activeClient === undefined || conflictRef.current || disposedRef.current) return
    if (!dirtyRef.current) return
    if (savingRef.current) {
      queuedRef.current = true
      return
    }
    savingRef.current = true
    dirtyRef.current = false
    setSaveState('saving')
    const snapshot = blocksRef.current
    let scheduleNext = false
    try {
      const saved = await activeClient.setFields(itemIdRef.current, 'document', {
        values: { blocks: serializeDocumentBlocks(snapshot) },
        actor: LOCAL_ACTOR,
      })
      if (disposedRef.current) return
      if (saved.rev !== baselineRevRef.current + 1) {
        conflictRef.current = true
        dirtyRef.current = true
        setConflict(true)
        setSaveState('conflict')
        return
      }
      baselineRevRef.current = saved.rev
      onSavedRef.current?.(saved)
      scheduleNext = queuedRef.current || dirtyRef.current
      if (!scheduleNext) setSaveState('saved')
    } catch (error) {
      if (disposedRef.current) return
      if (isConflictFailure(error)) {
        conflictRef.current = true
        dirtyRef.current = true
        setConflict(true)
        setSaveState('conflict')
      } else {
        dirtyRef.current = true
        setSaveState('error')
      }
    } finally {
      savingRef.current = false
      if (scheduleNext && !conflictRef.current && !disposedRef.current) {
        queuedRef.current = false
        scheduleSave()
      }
    }
  }, [scheduleSave])
  const saveNowRef = useRef(saveNow)
  saveNowRef.current = saveNow

  const handleChange = useCallback((next: readonly DocumentBlock[]): void => {
    if (conflictRef.current || disposedRef.current) return
    blocksRef.current = next
    setBlocks(next)
    dirtyRef.current = true
    setSaveState('saving')
    if (savingRef.current) {
      queuedRef.current = true
      return
    }
    scheduleSave()
  }, [scheduleSave])

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const activeClient = clientRef.current
      if (dirtyRef.current && activeClient !== undefined && !conflictRef.current) {
        const snapshot = blocksRef.current
        void activeClient.setFields(itemIdRef.current, 'document', {
          values: { blocks: serializeDocumentBlocks(snapshot) },
          actor: LOCAL_ACTOR,
        }).catch((_error: unknown) => {
          // Best-effort flush on unmount; the next mount re-reads the persisted body.
        })
      }
    }
  }, [])

  const flushOnBlur = (event: FocusEvent<HTMLElement>): void => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    void saveNowRef.current()
  }

  const insertEmbeddedView = (): void => {
    if (conflictRef.current || !supported) return
    handleChange([
      ...blocksRef.current,
      { type: 'matterItemView', props: defaultEmbeddedItemViewProps(itemIdRef.current) },
    ])
  }

  const editable = supported && !conflict && client !== undefined
  let saveLabel: string | null = null
  if (saveState === 'saving') saveLabel = t('document.saving')
  else if (saveState === 'saved') saveLabel = t('document.saved')

  return (
    <section
      className={css.root}
      data-matter-body=""
      data-matter-body-state={saveState}
      aria-label={t('document.body_label')}
      onBlur={flushOnBlur}
    >
      <div className={css.toolbar}>
        <span className={css.status} role="status">{saveLabel}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!editable}
          icon={<Table2 size={14} aria-hidden="true" />}
          onClick={insertEmbeddedView}
        >
          {t('document.insert_view')}
        </Button>
      </div>
      {conflict
        ? (
          <div className={css.conflict} role="alert" data-matter-conflict="true">
            <TriangleAlert size={14} aria-hidden="true" className={css.noticeIcon} />
            <span className={css.noticeText}>{t('document.conflict_notice')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<RefreshCw size={14} aria-hidden="true" />}
              onClick={onReload}
            >
              {t('document.reload')}
            </Button>
          </div>
        )
        : null}
      {saveState === 'error' && !conflict
        ? (
          <div className={css.error} role="alert" data-matter-save-error="true">
            <span className={css.noticeText}>{t('document.save_error')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => { void saveNowRef.current() }}
            >
              {t('state.retry')}
            </Button>
          </div>
        )
        : null}
      {supported
        ? (
          <div className={css.editor} data-matter-editor-slot="">
            <BlockNoteSurface
              t={t}
              blocks={blocks}
              editable={editable}
              onChange={handleChange}
              client={client}
              itemId={item.id}
            />
          </div>
        )
        : (
          <div className={css.fallback} data-matter-body-fallback="true">
            <div className={css.readonlyNotice} role="status" data-matter-readonly="true">
              <Lock size={14} aria-hidden="true" className={css.noticeIcon} />
              <span className={css.noticeText}>
                {parsed.malformed ? t('document.malformed_notice') : t('document.readonly_notice')}
              </span>
            </div>
            {markdown === ''
              ? <p className={css.empty}>{t('document.empty')}</p>
              : <MarkdownText text={markdown} labels={markdownLabels} variant="body" />}
          </div>
        )}
    </section>
  )
}
