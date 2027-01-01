/**
 * Execution section of the Item detail activity tab: assignee chip with a Bot
 * picker popover, dispatch button disabled while a Run or active external task
 * exists, latest Run or external task status and evidence summary, and inline
 * action errors. When an active external task exists the row shows its executor
 * name and status and disables Bot dispatch; otherwise behavior is unchanged.
 * When a Run is queued or running it polls `getRun` and `events({ itemId, since })`
 * every second until the Run reaches a terminal status, then stops.
 *
 * @module @matter/ui-matter/client/apply/views/ExecutionPanel
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  StateDot,
  type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  ExternalExecutor,
  ExternalTask,
  ExternalTaskStatus,
  Item,
  MatterBotsClient,
  Run,
  RunStoredEvent,
} from '../../contract/index.ts'
import { toExecutionViewModel, toExternalExecutionViewModel } from '../../domain/index.ts'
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
  /** External executors used to resolve active external task owners. */
  readonly executors?: readonly ExternalExecutor[]
  /** External tasks for this Item (or a superset); projected newest first. */
  readonly externalTasks?: readonly ExternalTask[]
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

function externalStatusLabel(t: Translate, status: ExternalTaskStatus): string {
  if (status === 'dispatched') return t('external.status.dispatched')
  if (status === 'accepted') return t('external.status.accepted')
  if (status === 'in_progress') return t('external.status.in_progress')
  if (status === 'completed') return t('external.status.completed')
  if (status === 'rejected') return t('external.status.rejected')
  if (status === 'failed') return t('external.status.failed')
  return t('external.status.overdue')
}

function externalDotState(status: ExternalTaskStatus): StateDotState {
  if (status === 'in_progress') return 'ongoing'
  if (status === 'completed') return 'done'
  if (status === 'rejected' || status === 'failed') return 'error'
  if (status === 'overdue') return 'warning'
  return 'idle'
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
  executors = [],
  externalTasks = [],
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
  const externalExecution = useMemo(
    () => toExternalExecutionViewModel(item.id, externalTasks, executors),
    [item.id, externalTasks, executors],
  )
  const latestRun = execution.latestRun
  const activeRun = execution.activeRun
  const activeExternalTask = externalExecution.activeTask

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
    if (activeExternalTask === undefined) return
    setOpen(false)
  }, [activeExternalTask?.taskId])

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
          open={open && activeExternalTask === undefined}
          onOpenChange={(next) => { if (activeExternalTask === undefined) setOpen(next) }}
          label={t('execution.assign_label')}
          width={220}
          align="start"
          autoFocusFirst
          trigger={(toggle) => (
            <AssigneeChip
              t={t}
              name={activeExternalTask?.executorName ?? execution.assigneeName}
              expanded={open && activeExternalTask === undefined}
              disabled={client === undefined || busy === 'assign' || activeExternalTask !== undefined}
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
        <span className={css.statusWrap} data-execution-status={activeExternalTask?.status ?? latestRun?.status ?? 'none'}>
          {activeExternalTask === undefined
            ? latestRun === undefined
              ? <span className={css.muted}>{t('execution.no_runs')}</span>
              : (
                <>
                  <StateDot state={runDotState(latestRun.status)} size={8} />
                  <span>{botStatusLabel(t, latestRun.status)}</span>
                  <span className={css.attempts}>
                    {t('execution.attempts', { attempts: latestRun.attempts, maxAttempts: latestRun.maxAttempts })}
                  </span>
                </>
              )
            : (
              <>
                <StateDot state={externalDotState(activeExternalTask.status)} size={8} />
                <span data-execution-external-status={activeExternalTask.status}>
                  {externalStatusLabel(t, activeExternalTask.status)}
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
          disabled={!execution.canDispatch || client === undefined || busy !== undefined || activeExternalTask !== undefined}
          onClick={() => { void handleDispatch() }}
        >
          {busy === 'dispatch' ? t('execution.dispatching') : t('execution.dispatch')}
        </Button>
      </div>
      {activeExternalTask !== undefined
        ? (
          <p className={css.latest} data-execution-latest={activeExternalTask.taskId} data-execution-external-task={activeExternalTask.taskId}>
            <span>{t('execution.external_latest', { taskId: activeExternalTask.taskId })}</span>
            {activeExternalTask.summary === undefined
              ? null
              : (
                <>
                  <span className={css.sep}>·</span>
                  <span>{activeExternalTask.summary}</span>
                </>
              )}
            {activeExternalTask.evidence.length === 0
              ? null
              : (
                <>
                  <span className={css.sep}>·</span>
                  <span>{t('execution.evidence_count', { count: activeExternalTask.evidence.length })}</span>
                </>
              )}
          </p>
        )
        : latestRun === undefined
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
