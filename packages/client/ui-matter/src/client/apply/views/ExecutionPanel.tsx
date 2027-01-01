/**
 * Execution section of the Item detail activity tab: assignee chip with a Bot
 * picker popover, dispatch button disabled while a Run is active, latest Run
 * status and evidence summary, and inline action errors. When a Run is queued
 * or running it polls `getRun` and `events({ itemId, since })` every second
 * until the Run reaches a terminal status, then stops.
 *
 * @module @matter/ui-matter/client/apply/views/ExecutionPanel
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  Item,
  MatterBotsClient,
  Run,
  RunStoredEvent,
} from '../../contract/index.ts'
import { toExecutionViewModel } from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { Popover } from './Popover.tsx'
import { botStatusLabel, runDotState } from './BotsPanel.tsx'
import css from './execution-panel.module.css'

const defaultTranslator = createTranslator()
const POLL_INTERVAL_MS = 1000

/** Props of the assignee chip trigger. */
export interface AssigneeChipProps {
  /** Matter translator. */
  readonly t: Translate
  /** Assignee display name, or undefined when unassigned. */
  readonly name?: string
  /** Whether the picker popover is open. */
  readonly expanded: boolean
  /** Disable the chip while an assignment is in flight or the client is absent. */
  readonly disabled?: boolean
  /** Toggle the picker popover. */
  readonly onClick: () => void
}

/**
 * Render the assignee trigger button showing the current Bot name.
 * @param props - translator, name, popover state, disabled flag, and click handler.
 * @returns the chip button.
 */
export function AssigneeChip({
  t,
  name,
  expanded,
  disabled = false,
  onClick,
}: AssigneeChipProps): ReactNode {
  const label = name ?? t('execution.unassigned')
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={css.chip}
      data-assignee-chip=""
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={`${t('execution.assignee')} ${label}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className={css.chipLabel}>{label}</span>
      <span className={css.chevron}><IconChevronDownOutlineRegular size={14} /></span>
    </Button>
  )
}

/** One action error shown inline below the controls. */
export interface ExecutionError {
  /** Routing code from the failed RPC, or `client/error` for local failures. */
  readonly code: string
  /** Human-readable server message; not translated. */
  readonly message: string
}

/** Props of the execution panel. */
export interface ExecutionPanelProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Item being executed. */
  readonly item: Item
  /** Bots available for assignment. */
  readonly bots: readonly Bot[]
  /** Runs for this Item (or a superset); projected newest first. */
  readonly runs: readonly Run[]
  /** Bots client used for assign, dispatch, getRun, and events. */
  readonly client?: MatterBotsClient
  /** Localized bot-list load failure message, when the list fetch failed. */
  readonly botsError?: string
  /** Stored Run events for the Item, supplied by the detail page. */
  readonly runEvents?: readonly RunStoredEvent[]
  /** Called with the updated Item after a successful assign. */
  readonly onItemChange?: (item: Item) => void
  /** Called with the next Runs array after dispatch or each poll. */
  readonly onRunsChange?: (runs: readonly Run[]) => void
  /** Called with the merged Run events after each poll. */
  readonly onRunEventsChange?: (events: readonly RunStoredEvent[]) => void
  /** Called after each poll tick so the page can refresh the Item and decisions. */
  readonly onPoll?: () => void | Promise<void>
}

function errorInfoOf(error: unknown): ExecutionError {
  const record = typeof error === 'object' && error !== null ? error as { readonly code?: unknown } : {}
  const code = typeof record.code === 'string' ? record.code : 'client/error'
  const message = error instanceof Error ? error.message : String(error)
  return { code, message }
}

/**
 * Render the execution controls, latest Run summary, and active-Run polling.
 * @param props - translator, item, bots, runs, client, and change callbacks.
 * @returns the execution section element.
 */
export function ExecutionPanel({
  t = defaultTranslator,
  item,
  bots,
  runs,
  client,
  botsError,
  runEvents,
  onItemChange,
  onRunsChange,
  onRunEventsChange,
  onPoll,
}: ExecutionPanelProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<'assign' | 'dispatch' | undefined>(undefined)
  const [error, setError] = useState<ExecutionError | undefined>(undefined)
  const runsRef = useRef(runs)
  runsRef.current = runs
  const eventsRef = useRef<readonly RunStoredEvent[]>(runEvents ?? [])
  eventsRef.current = runEvents ?? []
  const callbacksRef = useRef({ onRunsChange, onRunEventsChange, onPoll })
  callbacksRef.current = { onRunsChange, onRunEventsChange, onPoll }

  const execution = useMemo(() => toExecutionViewModel(item, bots, runs), [item, bots, runs])
  const latestRun = execution.latestRun
  const activeRun = execution.activeRun

  const handleAssign = async (botId: string): Promise<void> => {
    if (client === undefined) return
    setBusy('assign')
    setError(undefined)
    try {
      const updated = await client.assign(item.id, { botId })
      onItemChange?.(updated)
      setOpen(false)
    } catch (caught) {
      setError(errorInfoOf(caught))
      setOpen(false)
    } finally {
      setBusy(undefined)
    }
  }

  const handleDispatch = async (): Promise<void> => {
    if (client === undefined) return
    setBusy('dispatch')
    setError(undefined)
    try {
      const run = await client.dispatch(item.id)
      const current = runsRef.current
      const next = current.some(entry => entry.id === run.id)
        ? current.map(entry => (entry.id === run.id ? run : entry))
        : [...current, run]
      runsRef.current = next
      onRunsChange?.(next)
    } catch (caught) {
      setError(errorInfoOf(caught))
    } finally {
      setBusy(undefined)
    }
  }

  useEffect(() => {
    if (activeRun === undefined || client === undefined) return
    let cancelled = false
    let finished = false
    let timer: ReturnType<typeof setInterval> | undefined
    const poll = async (): Promise<void> => {
      if (cancelled || finished) return
      try {
        const since = eventsRef.current.reduce((max, event) => Math.max(max, event.seq), 0)
        const [run, page] = await Promise.all([
          client.getRun(activeRun.id),
          client.events({ itemId: item.id, since }),
        ])
        if (cancelled) return
        if (page.events.length > 0) {
          const known = new Set(eventsRef.current.map(event => event.seq))
          const merged = [...eventsRef.current, ...page.events.filter(event => !known.has(event.seq))]
          eventsRef.current = merged
          callbacksRef.current.onRunEventsChange?.(merged)
        }
        if (run !== null) {
          const currentRuns = runsRef.current
          const nextRuns = currentRuns.some(entry => entry.id === run.id)
            ? currentRuns.map(entry => (entry.id === run.id ? run : entry))
            : [...currentRuns, run]
          runsRef.current = nextRuns
          callbacksRef.current.onRunsChange?.(nextRuns)
          if (run.status !== 'queued' && run.status !== 'running') finished = true
        }
        if (finished && timer !== undefined) {
          clearInterval(timer)
          timer = undefined
        }
        await callbacksRef.current.onPoll?.()
      } catch (_error) {
        // Poll failures keep the last known Run and retry on the next tick.
      }
    }
    void poll()
    timer = setInterval(() => { void poll() }, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      if (timer !== undefined) clearInterval(timer)
    }
  }, [activeRun?.id, client, item.id])

  return (
    <section className={css.root} data-matter-execution="">
      <h2 className={css.sectionTitle}>{t('execution.title')}</h2>
      <div className={css.row}>
        <span className={css.fieldLabel}>{t('execution.assignee')}</span>
        <Popover
          open={open}
          onOpenChange={setOpen}
          label={t('execution.assign_label')}
          width={220}
          align="start"
          autoFocusFirst
          trigger={(toggle) => (
            <AssigneeChip
              t={t}
              name={execution.assigneeName}
              expanded={open}
              disabled={client === undefined || busy === 'assign'}
              onClick={toggle}
            />
          )}
        >
          <div className={css.pickerList} data-bot-picker="">
            {bots.length === 0
              ? (
                <p className={css.pickerEmpty}>
                  {botsError === undefined ? t('execution.no_bots') : t('execution.bots_error')}
                </p>
              )
              : bots.map(bot => (
                <button
                  key={bot.id}
                  type="button"
                  className={css.pickerOption}
                  data-bot-option={bot.id}
                  data-selected={bot.id === execution.assignee ? 'true' : undefined}
                  disabled={busy === 'assign'}
                  onClick={() => { void handleAssign(bot.id) }}
                >
                  <span className={css.pickerName}>{bot.name}</span>
                  <span className={css.pickerFolder}>{bot.folder}</span>
                </button>
              ))}
          </div>
        </Popover>
        <span className={css.fieldLabel}>{t('execution.status')}</span>
        <span className={css.statusWrap} data-execution-status={latestRun?.status ?? 'none'}>
          {latestRun === undefined
            ? <span className={css.muted}>{t('execution.no_runs')}</span>
            : (
              <>
                <StateDot state={runDotState(latestRun.status)} size={8} />
                <span>{botStatusLabel(t, latestRun.status)}</span>
                <span className={css.attempts}>
                  {t('execution.attempts', { attempts: latestRun.attempts, maxAttempts: latestRun.maxAttempts })}
                </span>
              </>
            )}
        </span>
        <span className={css.spacer} />
        <Button
          type="button"
          variant="primary"
          size="sm"
          className={css.dispatchBtn}
          data-execution-dispatch=""
          disabled={!execution.canDispatch || client === undefined || busy !== undefined}
          onClick={() => { void handleDispatch() }}
        >
          {busy === 'dispatch' ? t('execution.dispatching') : t('execution.dispatch')}
        </Button>
      </div>
      {latestRun === undefined
        ? null
        : (
          <p className={css.latest} data-execution-latest={latestRun.id}>
            <span>{t('execution.latest', { runId: latestRun.id })}</span>
            {latestRun.sessionId === undefined
              ? null
              : (
                <>
                  <span className={css.sep}>·</span>
                  <span className={css.sessionId}>
                    {t('execution.session', { sessionId: latestRun.sessionId })}
                  </span>
                </>
              )}
            {latestRun.evidence.length === 0
              ? null
              : (
                <>
                  <span className={css.sep}>·</span>
                  <span>{t('execution.evidence_count', { count: latestRun.evidence.length })}</span>
                </>
              )}
          </p>
        )}
      {error === undefined
        ? null
        : (
          <p className={css.error} role="alert" data-execution-error={error.code}>
            <span>{t('execution.error', { code: error.code })}</span>
            <span className={css.errorMessage}>{error.message}</span>
          </p>
        )}
      {botsError === undefined
        ? null
        : <p className={css.error} data-execution-bots-error="">{botsError}</p>}
    </section>
  )
}
