/**
 * Document detail route (`/items/:id`): loads one Item plus its open decision
 * queue, Item event page, bots, Runs, Run events, external executors, external
 * tasks, and external events in parallel, renders the breadcrumb top bar, title
 * header with compact property chips, the BlockNote document body with
 * autosave, and the four-tab aside (acceptance / evidence / decisions /
 * activity). While an active external task exists it polls `listTasks` and
 * `events({ itemId, since })` every second until terminal status. The Item,
 * Bots, and external clients default to same-origin remote clients and tests
 * inject mocks; the Item id comes from route props, then from the URL path or
 * `?item=` / `?doc=` query.
 *
 * @module @matter/ui-matter/client/apply/views/DocumentDetailPage
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  DocumentDetailClient,
  ExternalExecutor,
  ExternalStoredEvent,
  ExternalTask,
  Item,
  MatterBotsClient,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../../contract/index.ts'
import {
  createRemoteItemClient,
  createRemoteMatterBotsClient,
  createRemoteMatterExternalClient,
  formatItemNumber,
  toAcceptanceViewModel,
  toDocumentDecisionsViewModel,
  toExternalExecutionViewModel,
  toRunEvidenceViewModel,
  type DshSessionEventLike,
  type MatterExternalClient,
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
  /** Bots client; omitted creates the same-origin remote client when no Item client override is supplied. */
  readonly botsClient?: MatterBotsClient
  /** External client; omitted creates the same-origin remote client when no Item client override is supplied. */
  readonly externalClient?: MatterExternalClient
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
const POLL_INTERVAL_MS = 1000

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

function createDefaultBotsClient(): MatterBotsClient | undefined {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return undefined
  try {
    return createRemoteMatterBotsClient({ baseUrl: window.location.origin })
  } catch (_error) {
    // A missing or invalid origin leaves the execution controls without a client.
    return undefined
  }
}

function createDefaultExternalClient(): MatterExternalClient | undefined {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return undefined
  try {
    return createRemoteMatterExternalClient({ baseUrl: window.location.origin })
  } catch (_error) {
    // A missing or invalid origin leaves the read-only external projection empty.
    return undefined
  }
}

function isRemoteItemClient(client: DocumentDetailClient): boolean {
  return typeof (client as { readonly subscribeEvents?: unknown }).subscribeEvents === 'function'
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

async function loadItemEvents(client: DocumentDetailClient, itemId: string): Promise<readonly StoredEvent[]> {
  const readEvents = client.events
  if (readEvents === undefined) return []
  try {
    const page = await readEvents.call(client, { itemId, limit: 50 })
    return page.events
  } catch (_error) {
    // Evidence is optional; a failed event read keeps the evidence tab empty.
    return []
  }
}

interface BotsBundle {
  readonly bots: readonly Bot[]
  readonly runs: readonly Run[]
  readonly runEvents: readonly RunStoredEvent[]
  readonly botsFailed: boolean
}

async function loadBotsBundle(client: MatterBotsClient | undefined, itemId: string): Promise<BotsBundle> {
  if (client === undefined) return { bots: [], runs: [], runEvents: [], botsFailed: false }
  let botsFailed = false
  const [bots, runs, runEvents] = await Promise.all([
    client.listBots().catch(() => {
      botsFailed = true
      return [] as readonly Bot[]
    }),
    client.listRuns({ itemId }).then(page => page.runs).catch(() => [] as readonly Run[]),
    client.events({ itemId }).then(page => page.events).catch(() => [] as readonly RunStoredEvent[]),
  ])
  return { bots, runs, runEvents, botsFailed }
}

interface ExternalBundle {
  readonly executors: readonly ExternalExecutor[]
  readonly tasks: readonly ExternalTask[]
  readonly events: readonly ExternalStoredEvent[]
}

async function loadExternalBundle(
  client: MatterExternalClient | undefined,
  itemId: string,
): Promise<ExternalBundle> {
  if (client === undefined) return { executors: [], tasks: [], events: [] }
  const [executors, tasks, events] = await Promise.all([
    client.listExecutors()
      .then(list => (Array.isArray(list) ? list : []))
      .catch(() => [] as readonly ExternalExecutor[]),
    client.listTasks({ itemId })
      .then(page => (Array.isArray(page?.tasks) ? page.tasks : []))
      .catch(() => [] as readonly ExternalTask[]),
    client.events({ itemId })
      .then(page => (Array.isArray(page?.events) ? page.events : []))
      .catch(() => [] as readonly ExternalStoredEvent[]),
  ])
  return { executors, tasks, events }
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
    botsClient: providedBotsClient,
    externalClient: providedExternalClient,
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
  const [fallbackBotsClient, setFallbackBotsClient] = useState<MatterBotsClient | undefined>(
    () => providedBotsClient
      ?? (providedClient === undefined || isRemoteItemClient(providedClient) ? createDefaultBotsClient() : undefined),
  )
  const [fallbackExternalClient, setFallbackExternalClient] = useState<MatterExternalClient | undefined>(
    () => providedExternalClient
      ?? (providedClient === undefined || isRemoteItemClient(providedClient) ? createDefaultExternalClient() : undefined),
  )
  const [status, setStatus] = useState<DetailStatus>('loading')
  const [item, setItem] = useState<Item | undefined>(undefined)
  const [decisionItems, setDecisionItems] = useState<readonly Item[]>([])
  const [fetchedEvents, setFetchedEvents] = useState<readonly StoredEvent[]>([])
  const [bots, setBots] = useState<readonly Bot[]>([])
  const [runs, setRuns] = useState<readonly Run[]>([])
  const [runEvents, setRunEvents] = useState<readonly RunStoredEvent[]>([])
  const [executors, setExecutors] = useState<readonly ExternalExecutor[]>([])
  const [externalTasks, setExternalTasks] = useState<readonly ExternalTask[]>([])
  const [externalEvents, setExternalEvents] = useState<readonly ExternalStoredEvent[]>([])
  const externalEventsRef = useRef<readonly ExternalStoredEvent[]>([])
  externalEventsRef.current = externalEvents
  const [botsFailed, setBotsFailed] = useState(false)
  const [completedCriteria, setCompletedCriteria] = useState<readonly string[]>([])
  const [reloadKey, setReloadKey] = useState(0)
  const [bodyKey, setBodyKey] = useState(0)
  const client = providedClient ?? fallbackClient
  const botsClient = providedBotsClient ?? fallbackBotsClient
  const externalClient = providedExternalClient ?? fallbackExternalClient

  useEffect(() => {
    if (providedClient !== undefined) setFallbackClient(providedClient)
  }, [providedClient])

  useEffect(() => {
    if (providedBotsClient !== undefined) setFallbackBotsClient(providedBotsClient)
  }, [providedBotsClient])

  useEffect(() => {
    if (providedExternalClient !== undefined) setFallbackExternalClient(providedExternalClient)
  }, [providedExternalClient])

  useEffect(() => {
    if (client === undefined || itemId === undefined) {
      setStatus(itemId === undefined ? 'missing' : 'error')
      return
    }
    let cancelled = false
    setStatus('loading')
    const run = async (): Promise<void> => {
      try {
        const [loaded, decisions, events, botData, externalData] = await Promise.all([
          client.get(itemId),
          loadDecisionItems(client),
          loadItemEvents(client, itemId),
          loadBotsBundle(botsClient, itemId),
          loadExternalBundle(externalClient, itemId),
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
        setBots(botData.bots)
        setRuns(botData.runs)
        setRunEvents(botData.runEvents)
        setExecutors(externalData.executors)
        setExternalTasks(externalData.tasks)
        setExternalEvents(externalData.events)
        externalEventsRef.current = externalData.events
        setBotsFailed(botData.botsFailed)
        setStatus('ready')
      } catch (_error) {
        if (cancelled) return
        setStatus('error')
      }
    }
    void run()
    return () => { cancelled = true }
  }, [botsClient, client, externalClient, itemId, reloadKey])

  const sessionEvents = useMemo<readonly DshSessionEventLike[]>(
    () => [...(providedSessionEvents ?? EMPTY_SESSION_EVENTS), ...fetchedEvents.map(toSessionEventLike)],
    [providedSessionEvents, fetchedEvents],
  )

  const externalExecution = useMemo(
    () => toExternalExecutionViewModel(itemId ?? '', externalTasks, executors),
    [itemId, externalTasks, executors],
  )
  const activeExternalTask = externalExecution.activeTask

  const refreshItemEvents = useCallback(async (): Promise<void> => {
    if (client === undefined || itemId === undefined) return
    const events = await loadItemEvents(client, itemId)
    setFetchedEvents(events)
  }, [client, itemId])

  const handleItemChange = useCallback((updated: Item): void => {
    setItem(updated)
    void refreshItemEvents()
  }, [refreshItemEvents])

  const handleRunsChange = useCallback((next: readonly Run[]): void => {
    setRuns(next)
  }, [])

  const handleRunEventsChange = useCallback((next: readonly RunStoredEvent[]): void => {
    setRunEvents(next)
  }, [])

  const refreshAfterPoll = useCallback(async (): Promise<void> => {
    if (client === undefined || itemId === undefined) return
    const [loaded, decisions, events] = await Promise.all([
      client.get(itemId).catch(() => undefined),
      loadDecisionItems(client),
      loadItemEvents(client, itemId),
    ])
    if (loaded !== undefined) setItem(loaded)
    setDecisionItems(decisions)
    setFetchedEvents(events)
  }, [client, itemId])

  useEffect(() => {
    if (activeExternalTask === undefined || externalClient === undefined || itemId === undefined) return
    let cancelled = false
    let finished = false
    let timer: ReturnType<typeof setInterval> | undefined
    const poll = async (): Promise<void> => {
      if (cancelled || finished) return
      try {
        const since = externalEventsRef.current.reduce((max, event) => Math.max(max, event.seq), 0)
        const [taskPage, eventPage] = await Promise.all([
          externalClient.listTasks({ itemId }),
          externalClient.events({ itemId, since }),
        ])
        if (cancelled) return
        if (Array.isArray(eventPage?.events) && eventPage.events.length > 0) {
          const known = new Set(externalEventsRef.current.map(event => event.seq))
          const merged = [
            ...externalEventsRef.current,
            ...eventPage.events.filter(event => !known.has(event.seq)),
          ]
          externalEventsRef.current = merged
          setExternalEvents(merged)
        }
        if (Array.isArray(taskPage?.tasks)) {
          setExternalTasks(taskPage.tasks)
          const next = toExternalExecutionViewModel(itemId, taskPage.tasks, executors)
          if (!next.hasActiveTask) finished = true
        }
        if (finished && timer !== undefined) {
          clearInterval(timer)
          timer = undefined
        }
        await refreshAfterPoll()
      } catch (_error) {
        // Poll failures keep the last known tasks and retry on the next tick.
      }
    }
    void poll()
    timer = setInterval(() => { void poll() }, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      if (timer !== undefined) clearInterval(timer)
    }
  }, [activeExternalTask?.taskId, executors, externalClient, itemId, refreshAfterPoll])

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
  const evidence = toRunEvidenceViewModel(runs, sessionEvents)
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
                {t('detail.meta', { id: formatItemNumber(item.id), date: formatDetailDate(item.updatedAt) })}
              </p>
              <div className={css.chips}>
                <span className={css.chip} data-matter-chip="id">
                  <span className={css.chipLabel}>{t('field.id')}</span>
                  <span className={css.chipValue}>{formatItemNumber(item.id)}</span>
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
                bots={bots}
                runs={runs}
                executors={executors}
                externalTasks={externalTasks}
                externalEvents={externalEvents}
                itemEvents={fetchedEvents}
                runEvents={runEvents}
                {...(providedSessionEvents === undefined ? {} : { timelineSessionEvents: providedSessionEvents })}
                {...(botsClient === undefined ? {} : { botsClient })}
                {...(botsFailed ? { botsError: t('execution.bots_error') } : {})}
                onItemChange={handleItemChange}
                onRunsChange={handleRunsChange}
                onRunEventsChange={handleRunEventsChange}
                onPoll={refreshAfterPoll}
              />
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
