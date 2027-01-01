/**
 * Read-only Bots main panel: header with count and refresh, a 240px bot list
 * on the left, and the selected bot's recent Runs on the right. Fetches
 * `listBots` and `listRuns({ limit: 50 })` once per open/refresh through the
 * injected `MatterBotsClient`; omitted creates the same-origin remote client.
 *
 * @module @matter/ui-matter/client/apply/views/BotsPanel
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Button,
  IconRefreshOutlineRegular,
  StateDot,
  type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  MatterBotsClient,
  Run,
  RunStatus,
} from '../../contract/index.ts'
import {
  createRemoteMatterBotsClient,
  formatItemNumber,
  toBotsViewModel,
  type BotViewModel,
} from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { StateBox } from './StateBox.tsx'
import css from './bots-panel.module.css'

const defaultTranslator = createTranslator()
const RUN_PAGE_LIMIT = 50

/** Props of the Bots main panel. */
export interface BotsPanelProps {
  /** Translator bound to the `matter` namespace; falls back to the bundled dictionary. */
  readonly t?: Translate
  /** Bots client; omitted creates the same-origin remote client in browsers. */
  readonly client?: MatterBotsClient
  /** Initially selected Bot id; defaults to the first Bot. */
  readonly initialSelectedBotId?: string
}

function createDefaultClient(): MatterBotsClient | undefined {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return undefined
  try {
    return createRemoteMatterBotsClient({ baseUrl: window.location.origin })
  } catch (_error) {
    // A missing or invalid origin leaves the panel in its error state.
    return undefined
  }
}

/**
 * Map one Run status to the shared StateDot semantic state.
 * @param status - Run lifecycle status.
 * @returns StateDot state.
 */
export function runDotState(status: RunStatus): StateDotState {
  if (status === 'running') return 'ongoing'
  if (status === 'succeeded') return 'done'
  if (status === 'escalated') return 'warning'
  if (status === 'failed') return 'error'
  return 'idle'
}

/**
 * Translate one Run lifecycle status.
 * @param t - Matter translator.
 * @param status - Run lifecycle status.
 * @returns localized status label.
 */
export function botStatusLabel(t: Translate, status: RunStatus): string {
  if (status === 'queued') return t('bot_status.queued')
  if (status === 'running') return t('bot_status.running')
  if (status === 'succeeded') return t('bot_status.succeeded')
  if (status === 'failed') return t('bot_status.failed')
  return t('bot_status.escalated')
}

/** Props of the Bots panel header. */
export interface BotsPanelHeaderProps {
  /** Matter translator. */
  readonly t: Translate
  /** Total Bot count. */
  readonly count: number
  /** Refresh handler. */
  readonly onRefresh: () => void
}

/**
 * Render the Bots panel header with title, count, and refresh action.
 * @param props - translator, count, and refresh handler.
 * @returns the header element.
 */
export function BotsPanelHeader({ t, count, onRefresh }: BotsPanelHeaderProps): ReactNode {
  return (
    <header className={css.header} data-bots-header="">
      <div className={css.titleRow}>
        <h1 className={css.title}>{t('bots.title')}</h1>
        <span className={css.count}>{t('bots.count', { count })}</span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={css.refresh}
        icon={<IconRefreshOutlineRegular size={14} />}
        onClick={onRefresh}
      >
        {t('bots.refresh')}
      </Button>
    </header>
  )
}

/** Props of the Bot list. */
export interface BotListProps {
  /** Matter translator. */
  readonly t: Translate
  /** Projected Bots. */
  readonly bots: readonly BotViewModel[]
  /** Selected Bot id. */
  readonly selectedId?: string
  /** Selection handler. */
  readonly onSelect: (botId: string) => void
}

/**
 * Render the left-hand Bot list.
 * @param props - translator, bots, selection, and handler.
 * @returns the list element.
 */
export function BotList({ t, bots, selectedId, onSelect }: BotListProps): ReactNode {
  return (
    <ul className={css.botList} role="listbox" aria-label={t('bots.list_label')}>
      {bots.map(bot => (
        <li key={bot.id} role="presentation">
          <button
            type="button"
            role="option"
            className={css.botRow}
            aria-selected={selectedId === bot.id}
            data-bot-row={bot.id}
            data-selected={selectedId === bot.id ? 'true' : undefined}
            onClick={() => { onSelect(bot.id) }}
          >
            <span className={css.botName}>{bot.name}</span>
            {bot.description === undefined ? null : <span className={css.botDescription}>{bot.description}</span>}
            <span className={css.botFolder}>{bot.folder}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Props of one Run row. */
export interface RunRowProps {
  /** Matter translator. */
  readonly t: Translate
  /** Run to render. */
  readonly run: Run
}

function runSummaryText(t: Translate, run: Run): string {
  if (run.status === 'succeeded') {
    if (run.evidence.length > 0) return t('bots.run_evidence_count', { count: run.evidence.length })
    return run.summary ?? ''
  }
  if (run.status === 'escalated') {
    return run.escalationItemId === undefined
      ? t('bot_status.escalated')
      : t('bots.run_escalated', { id: formatItemNumber(run.escalationItemId) })
  }
  if (run.status === 'failed') {
    return run.error === undefined
      ? t('bot_status.failed')
      : t('bots.run_error', { code: run.error.code, message: run.error.message })
  }
  return run.summary ?? run.instructions ?? ''
}

/**
 * Render one Run row with status dot, ids, attempt count, and summary.
 * @param props - translator and Run.
 * @returns the row element.
 */
export function RunRow({ t, run }: RunRowProps): ReactNode {
  const attempt = run.attempts > 0 ? run.attempts : 1
  const summary = runSummaryText(t, run)
  return (
    <li className={css.runRow} data-run-row={run.id} data-run-status={run.status}>
      <span className={css.dot}><StateDot state={runDotState(run.status)} size={8} /></span>
      <span className={css.runStatus}>{botStatusLabel(t, run.status)}</span>
      <span className={css.itemId}>{formatItemNumber(run.itemId)}</span>
      <span className={css.runId}>{run.id}</span>
      <span className={css.runAttempt}>{t('bots.run_attempt', { attempt })}</span>
      <span className={css.runSummary} title={summary}>{summary}</span>
    </li>
  )
}

/** Props of the recent Run list. */
export interface BotRunListProps {
  /** Matter translator. */
  readonly t: Translate
  /** Runs already sorted newest first. */
  readonly runs: readonly Run[]
}

/**
 * Render recent Runs for the selected Bot.
 * @param props - translator and runs.
 * @returns the list element.
 */
export function BotRunList({ t, runs }: BotRunListProps): ReactNode {
  return (
    <ul className={css.runList} aria-label={t('bots.runs_title')}>
      {runs.map(run => <RunRow key={run.id} t={t} run={run} />)}
    </ul>
  )
}

/**
 * Render the Bots main panel with loading, empty, error, and ready states.
 * @param props - translator, optional client, and initial selection.
 * @returns the Bots panel element.
 */
export function BotsPanel({
  t = defaultTranslator,
  client: providedClient,
  initialSelectedBotId,
}: BotsPanelProps): ReactNode {
  const [fallbackClient, setFallbackClient] = useState<MatterBotsClient | undefined>(
    () => providedClient ?? createDefaultClient(),
  )
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [bots, setBots] = useState<readonly Bot[]>([])
  const [runs, setRuns] = useState<readonly Run[]>([])
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedBotId)
  const [reloadKey, setReloadKey] = useState(0)
  const client = providedClient ?? fallbackClient

  useEffect(() => {
    if (providedClient !== undefined) setFallbackClient(providedClient)
  }, [providedClient])

  useEffect(() => {
    if (client === undefined) {
      setStatus('error')
      return
    }
    let cancelled = false
    setStatus('loading')
    const run = async (): Promise<void> => {
      try {
        const [loadedBots, runPage] = await Promise.all([
          client.listBots(),
          client.listRuns({ limit: RUN_PAGE_LIMIT }),
        ])
        if (cancelled) return
        setBots(loadedBots)
        setRuns(runPage.runs)
        setSelectedId(previous =>
          previous !== undefined && loadedBots.some(bot => bot.id === previous) ? previous : loadedBots[0]?.id)
        setStatus('ready')
      } catch (_error) {
        if (cancelled) return
        setStatus('error')
      }
    }
    void run()
    return () => { cancelled = true }
  }, [client, reloadKey])

  const viewModel = useMemo(() => toBotsViewModel(bots, runs), [bots, runs])
  const selected = viewModel.bots.find(bot => bot.id === selectedId) ?? viewModel.bots[0]

  return (
    <main className={css.root} data-matter-bots="" data-matter-bots-panel="">
      <BotsPanelHeader
        t={t}
        count={viewModel.totalBots}
        onRefresh={() => { setReloadKey(value => value + 1) }}
      />
      {status === 'loading'
        ? <StateBox kind="loading" t={t} />
        : status === 'error'
          ? (
            <StateBox
              kind="error"
              t={t}
              title={t('bots.error_title')}
              description={t('bots.error_description')}
              actionLabel={t('state.retry')}
              onAction={() => { setReloadKey(value => value + 1) }}
            />
          )
          : viewModel.totalBots === 0
            ? (
              <StateBox
                kind="empty"
                t={t}
                title={t('bots.empty_title')}
                description={t('bots.empty_description')}
              />
            )
            : (
              <div className={css.body} data-matter-bots-layout="">
                <BotList
                  t={t}
                  bots={viewModel.bots}
                  selectedId={selected?.id}
                  onSelect={setSelectedId}
                />
                <section className={css.runsPane} data-matter-bots-runs="">
                  <h2 className={css.sectionTitle}>{t('bots.runs_title')}</h2>
                  {selected === undefined || selected.runs.length === 0
                    ? (
                      <StateBox
                        kind="empty"
                        t={t}
                        compact
                        title={t('bots.runs_empty_title')}
                        description={t('bots.runs_empty_description')}
                      />
                    )
                    : <BotRunList t={t} runs={selected.runs} />}
                </section>
              </div>
            )}
    </main>
  )
}
