/**
 * Evidence tab body: deliverables declared by `deliverables/presented` session
 * events (path and description) and workspace change files from
 * `workspace/changes` events (`+added / -deleted`), projected through
 * `toDocumentEvidenceViewModel`. Session events may be passed directly or read
 * from the client's M2b `events` page when a document item id is supplied.
 *
 * @module @matter/ui-matter/client/apply/views/EvidencePanel
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DocumentDetailClient, StoredEvent } from '../../contract/index.ts'
import {
  toDocumentEvidenceViewModel,
  type DshSessionEventLike,
  type EvidenceViewModel,
} from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import css from './evidence-panel.module.css'

const defaultTranslator = createTranslator()
const DEFAULT_EVENT_LIMIT = 50

/** Props of the evidence tab body. */
export interface EvidencePanelProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Pre-projected evidence; takes precedence over event inputs. */
  readonly evidence?: EvidenceViewModel
  /** DSH session events projected through `toDocumentEvidenceViewModel`. */
  readonly sessionEvents?: readonly DshSessionEventLike[]
  /** Item client providing the M2b `events` method when no events are supplied. */
  readonly client?: DocumentDetailClient
  /** Document Item id filtering the event read. */
  readonly itemId?: string
  /** Event page size; defaults to 50. */
  readonly limit?: number
}

function toSessionEventLike(event: StoredEvent): DshSessionEventLike {
  const payload: unknown = event.payload
  let time = 0
  if (typeof payload === 'object' && payload !== null && 'at' in payload) {
    const at = (payload as { readonly at?: unknown }).at
    if (typeof at === 'number' && Number.isFinite(at)) time = at
  }
  return { type: event.kind, seq: event.seq, time, data: payload }
}

/**
 * Render the evidence tab body with deliverables and changed files lists.
 * @param props - translator, optional evidence, session events, client, item id, page size.
 * @returns the evidence panel element.
 */
export function EvidencePanel({
  t = defaultTranslator,
  evidence,
  sessionEvents,
  client,
  itemId,
  limit = DEFAULT_EVENT_LIMIT,
}: EvidencePanelProps): ReactNode {
  const [fetchedEvents, setFetchedEvents] = useState<readonly DshSessionEventLike[]>([])

  useEffect(() => {
    if (evidence !== undefined || sessionEvents !== undefined) return
    if (client?.events === undefined || itemId === undefined) return
    let cancelled = false
    const readEvents = client.events.bind(client)
    const run = async (): Promise<void> => {
      try {
        const page = await readEvents({ itemId, limit })
        if (cancelled) return
        setFetchedEvents(page.events.map(toSessionEventLike))
      } catch (_error) {
        // Evidence is optional; a failed event read keeps the empty state.
      }
    }
    void run()
    return () => { cancelled = true }
  }, [evidence, sessionEvents, client, itemId, limit])

  const model = useMemo<EvidenceViewModel>(() => {
    if (evidence !== undefined) return evidence
    return toDocumentEvidenceViewModel(sessionEvents ?? fetchedEvents)
  }, [evidence, sessionEvents, fetchedEvents])

  const isEmpty = model.presented.length === 0 && model.changes.length === 0

  return (
    <section className={css.root} data-matter-tab="evidence">
      {isEmpty
        ? <p className={css.empty}>{t('evidence.empty')}</p>
        : (
          <>
            <div className={css.group} data-evidence-group="deliverables">
              <h3 className={css.groupTitle}>{t('evidence.deliverables')}</h3>
              {model.presented.length === 0
                ? <p className={css.groupEmpty}>{t('evidence.deliverables_empty')}</p>
                : (
                  <ul className={css.list}>
                    {model.presented.map((file, index) => (
                      <li key={`${file.path}:${String(index)}`} className={css.item} data-evidence-presented={file.path}>
                        <span className={css.path}>{file.path}</span>
                        {file.description === undefined
                          ? null
                          : <span className={css.description}>{file.description}</span>}
                      </li>
                    ))}
                  </ul>
                )}
            </div>
            <div className={css.group} data-evidence-group="changes">
              <h3 className={css.groupTitle}>{t('evidence.changes')}</h3>
              {model.changes.length === 0
                ? <p className={css.groupEmpty}>{t('evidence.changes_empty')}</p>
                : (
                  <ul className={css.list}>
                    {model.changes.map((file, index) => (
                      <li key={`${file.path}:${String(index)}`} className={css.change} data-evidence-change={file.path}>
                        <span className={css.path}>{file.display}</span>
                        <span className={css.counts}>{t('evidence.counts', { added: file.added, deleted: file.deleted })}</span>
                        {file.binary === true ? <Tag tone="neutral">{t('evidence.binary')}</Tag> : null}
                        {file.oversized === true ? <Tag tone="neutral">{t('evidence.oversized')}</Tag> : null}
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          </>
        )}
    </section>
  )
}
