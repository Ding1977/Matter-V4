/**
 * Document detail route (`/items/:id`): loads one Item plus its open decision
 * queue and event page, renders the breadcrumb top bar, title header with
 * compact property chips, the BlockNote document body with autosave, and the
 * three-tab aside (acceptance / evidence / decisions). The Item client defaults
 * to the same-origin remote client and tests inject a mock client; the Item id
 * comes from route props, then from the URL path or `?item=` / `?doc=` query.
 *
 * @module @matter/ui-matter/client/apply/views/DocumentDetailPage
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  DocumentDetailClient,
  Item,
  StoredEvent,
} from '../../contract/index.ts'
import {
  createRemoteItemClient,
  toAcceptanceViewModel,
  toDocumentDecisionsViewModel,
  toDocumentEvidenceViewModel,
  type DshSessionEventLike,
} from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import type { DecisionRememberStorage } from './decision-storage.ts'
import { DetailAside } from './DetailAside.tsx'
import { DetailTopBar } from './DetailTopBar.tsx'
import { DocumentBody } from './DocumentBody.tsx'
import { StateBox } from './StateBox.tsx'
import { statusDotState, statusLabel } from './view-helpers.tsx'
import css from './document-detail-page.module.css'

const defaultTranslator = createTranslator()

/** Column width tier for the detail content; defaults to wide (960px). */
export type DocumentDetailWidth = 'narrow' | 'standard' | 'wide'

/** Route parameter bag delivered by the host router. */
export interface DocumentDetailRouteParams {
  /** Item id bound to the `:id` route segment. */
  readonly id?: string
}

/** Props of the document detail route component. */
export interface DocumentDetailPageProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
  /** Item client; omitted creates the same-origin remote client in browsers. */
  readonly client?: DocumentDetailClient
  /** Item id to load; omitted resolves the route segment or query parameter. */
  readonly itemId?: string
  /** Route parameters from the host router (reads `id`). */
  readonly params?: DocumentDetailRouteParams
  /** Route object wrapping parameters from the host router (reads `params.id`). */
  readonly route?: { readonly params?: DocumentDetailRouteParams }
  /** DSH session events feeding the evidence tab. */
  readonly sessionEvents?: readonly DshSessionEventLike[]
  /** Session id associating decisions with this document. */
  readonly sessionId?: string
  /** Column width tier; defaults to `wide`. */
  readonly width?: DocumentDetailWidth
  /** Override for the browser back navigation. */
  readonly onBack?: () => void
  /** Override for the refresh action. */
  readonly onRefresh?: () => void
  /** Storage for approval cards' local "remember my choice" option. */
  readonly decisionStorage?: DecisionRememberStorage
  /** Autosave debounce passed to the document body; defaults to 800ms. */
  readonly autosaveDelayMs?: number
}

type DetailStatus = 'loading' | 'ready' | 'error' | 'missing'

const EMPTY_SESSION_EVENTS: readonly DshSessionEventLike[] = []

function readItemIdFromLocation(): string | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    const match = /\/items\/([^/?#]+)/.exec(window.location.pathname)
    if (match?.[1] !== undefined) return decodeURIComponent(match[1])
    const search = new URLSearchParams(window.location.search)
    return search.get('item') ?? search.get('doc') ?? undefined
  } catch (_error) {
    // Restricted embedding contexts can hide location; the detail stays missing.
    return undefined
  }
}

function resolveItemId(props: DocumentDetailPageProps): string | undefined {
  if (props.itemId !== undefined && props.itemId !== '') return props.itemId
  const routed = props.route?.params?.id ?? props.params?.id
  if (routed !== undefined && routed !== '') return routed
  return readItemIdFromLocation()
}

function createDefaultClient(): DocumentDetailClient | undefined {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return undefined
  try {
    return createRemoteItemClient({ baseUrl: window.location.origin })
  } catch (_error) {
    // A missing or invalid origin leaves the page in its error state.
    return undefined
  }
}

function formatDetailDate(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hours = String(date.getUTCHours()).padStart(2, '0')
  const minutes = String(date.getUTCMinutes()).padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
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

async function loadDecisionItems(client: DocumentDetailClient): Promise<readonly Item[]> {
  try {
    const result = await client.list({
      capability: 'decision',
      where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
      limit: 50,
    })
    return result.items
  } catch (_error) {
    // Decision queue failures keep the aside empty instead of blocking the document.
    return []
  }
}

async function loadEventLikes(client: DocumentDetailClient, itemId: string): Promise<readonly DshSessionEventLike[]> {
  const readEvents = client.events
  if (readEvents === undefined) return []
  try {
    const page = await readEvents.call(client, { itemId, limit: 50 })
    return page.events.map(toSessionEventLike)
  } catch (_error) {
    // Evidence is optional; a failed event read keeps the evidence tab empty.
    return []
  }
}

/**
 * Render the document detail page with header, body, and aside tabs.
 * @param props - translator, client, route identity, projections, and callbacks.
 * @returns the detail page element.
 */
export function DocumentDetailPage(props: DocumentDetailPageProps): ReactNode {
  const {
    t = defaultTranslator,
    client: providedClient,
    width = 'wide',
    sessionEvents: providedSessionEvents,
    sessionId,
    onBack,
    onRefresh,
    decisionStorage,
    autosaveDelayMs,
  } = props
  const itemId = resolveItemId(props)
  const [fallbackClient, setFallbackClient] = useState<DocumentDetailClient | undefined>(
    () => providedClient ?? createDefaultClient(),
  )
  const [status, setStatus] = useState<DetailStatus>('loading')
  const [item, setItem] = useState<Item | undefined>(undefined)
  const [decisionItems, setDecisionItems] = useState<readonly Item[]>([])
  const [fetchedEvents, setFetchedEvents] = useState<readonly DshSessionEventLike[]>([])
  const [completedCriteria, setCompletedCriteria] = useState<readonly string[]>([])
  const [reloadKey, setReloadKey] = useState(0)
  const [bodyKey, setBodyKey] = useState(0)
  const client = providedClient ?? fallbackClient

  useEffect(() => {
    if (providedClient !== undefined) setFallbackClient(providedClient)
  }, [providedClient])

  useEffect(() => {
    if (client === undefined || itemId === undefined) {
      setStatus(itemId === undefined ? 'missing' : 'error')
      return
    }
    let cancelled = false
    setStatus('loading')
    const run = async (): Promise<void> => {
      try {
        const [loaded, decisions, events] = await Promise.all([
          client.get(itemId),
          loadDecisionItems(client),
          loadEventLikes(client, itemId),
        ])
        if (cancelled) return
        if (loaded === undefined) {
          setItem(undefined)
          setStatus('missing')
          return
        }
        setItem(loaded)
        setDecisionItems(decisions)
        setFetchedEvents(events)
        setStatus('ready')
      } catch (_error) {
        if (cancelled) return
        setStatus('error')
      }
    }
    void run()
    return () => { cancelled = true }
  }, [client, itemId, reloadKey])

  const sessionEvents = useMemo<readonly DshSessionEventLike[]>(
    () => [...(providedSessionEvents ?? EMPTY_SESSION_EVENTS), ...fetchedEvents],
    [providedSessionEvents, fetchedEvents],
  )

  const handleRefresh = (): void => {
    if (onRefresh !== undefined) {
      onRefresh()
      return
    }
    setReloadKey(value => value + 1)
  }

  const handleBack = (): void => {
    if (onBack !== undefined) {
      onBack()
      return
    }
    try {
      if (typeof window !== 'undefined') window.history.pushState(null, '', '/items')
    } catch (_error) {
      // History navigation is best-effort when the page runs in a restricted frame.
    }
  }

  const handleReloadBody = (): void => {
    setCompletedCriteria([])
    setBodyKey(value => value + 1)
    setReloadKey(value => value + 1)
  }

  const handleItemSaved = (saved: Item): void => {
    setItem(saved)
  }

  const handleDecisionAnswered = (decisionId: string, answer: string): void => {
    setDecisionItems(current => current.map(entry => {
      if (entry.id !== decisionId) return entry
      const decisionFields = entry.fields.decision ?? {}
      return {
        ...entry,
        rev: entry.rev + 1,
        updatedAt: Date.now(),
        fields: {
          ...entry.fields,
          decision: { ...decisionFields, state: 'answered', answer },
        },
      }
    }))
  }

  if (status === 'loading') {
    return (
      <main className={css.root} data-matter-detail="loading">
        <div className={css.stateWrap}>
          <StateBox kind="loading" page t={t} />
        </div>
      </main>
    )
  }
  if (status === 'error') {
    return (
      <main className={css.root} data-matter-detail="error">
        <div className={css.stateWrap}>
          <StateBox
            kind="error"
            page
            t={t}
            title={t('detail.load_error_title')}
            description={t('detail.load_error_description')}
            actionLabel={t('state.retry')}
            onAction={() => { setReloadKey(value => value + 1) }}
          />
        </div>
      </main>
    )
  }
  if (status === 'missing' || item === undefined) {
    return (
      <main className={css.root} data-matter-detail="missing">
        <div className={css.stateWrap}>
          <StateBox
            kind="empty"
            page
            t={t}
            title={t('detail.not_found_title')}
            description={t('detail.not_found_description')}
            actionLabel={t('detail.back_action')}
            onAction={handleBack}
          />
        </div>
      </main>
    )
  }

  const acceptance = toAcceptanceViewModel(item, completedCriteria)
  const evidence = toDocumentEvidenceViewModel(sessionEvents)
  const decisionCards = toDocumentDecisionsViewModel(decisionItems, {
    itemId: item.id,
    ...(sessionId === undefined ? {} : { sessionId }),
  }).cards
  const openDecisionCount = decisionCards.filter(card => card.state === 'open').length

  return (
    <main className={css.root} data-matter-detail="document" data-matter-item={item.id}>
      <div className={css.frame}>
        <DetailTopBar
          t={t}
          itemId={item.id}
          title={item.title}
          onBack={handleBack}
          onRefresh={handleRefresh}
        />
        <div className={css.scroll}>
          <div className={css.column} data-width={width} data-matter-detail-column="">
            <header className={css.header} data-matter-detail-header="">
              <div className={css.titleRow}>
                <h1 className={css.title}>{item.title}</h1>
                <Tag tone="neutral" className={css.statusTag}>
                  <StateDot state={statusDotState(item.status)} size={8} />
                  <span>{statusLabel(t, item.status)}</span>
                </Tag>
              </div>
              <p className={css.meta}>
                {t('detail.meta', { id: item.id, date: formatDetailDate(item.updatedAt) })}
              </p>
              <div className={css.chips}>
                <span className={css.chip} data-matter-chip="id">
                  <span className={css.chipLabel}>{t('field.id')}</span>
                  <span className={css.chipValue}>{item.id}</span>
                </span>
                <span className={css.chip} data-matter-chip="acceptance">
                  {t('detail.chip_acceptance', { done: acceptance.done, total: acceptance.total })}
                </span>
                <span className={css.chip} data-matter-chip="decision">
                  {t('detail.chip_decision', { count: openDecisionCount })}
                </span>
              </div>
            </header>
            <div className={css.layout} data-matter-detail-layout="">
              <section className={css.main} data-matter-detail-body="">
                <DocumentBody
                  key={item.id + ':' + String(bodyKey)}
                  t={t}
                  item={item}
                  {...(client === undefined ? {} : { client })}
                  onItemSaved={handleItemSaved}
                  onReload={handleReloadBody}
                  {...(autosaveDelayMs === undefined ? {} : { autosaveDelayMs })}
                />
              </section>
              <DetailAside
                t={t}
                item={item}
                completedCriteria={completedCriteria}
                onCompletedCriteriaChange={setCompletedCriteria}
                evidence={evidence}
                decisionCards={decisionCards}
                {...(client === undefined ? {} : { decisionClient: client })}
                {...(decisionStorage === undefined ? {} : { decisionStorage })}
                {...(sessionId === undefined ? {} : { sessionId })}
                onDecisionAnswered={handleDecisionAnswered}
              />
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
