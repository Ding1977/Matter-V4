/**
 * Activity timeline merging Item events, Run events, optional external task
 * events, and optional DSH session events through `toItemTimelineViewModel`:
 * 11px time, monospace actors with an accent tag for `bot:` actors, localized
 * kind summaries, selectable session ids, and collapsible evidence lists on
 * `run/succeeded` and `external/completed` entries.
 *
 * @module @matter/ui-matter/client/apply/views/TimelinePanel
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  EvidenceRef,
  ExternalExecutor,
  ExternalStoredEvent,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../../contract/index.ts'
import {
  formatItemNumber,
  toItemTimelineViewModel,
  type DshSessionEventLike,
  type ItemTimelineEntry,
} from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import css from './timeline-panel.module.css'

const defaultTranslator = createTranslator()

/** Props of the activity timeline panel. */
export interface TimelinePanelProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Item event log for the current Item. */
  readonly itemEvents: readonly StoredEvent[]
  /** Run event log filtered to the current Item. */
  readonly runEvents: readonly RunStoredEvent[]
  /** Optional DSH session events merged after Run and external events on ties. */
  readonly sessionEvents?: readonly DshSessionEventLike[]
  /** Optional external task events merged as the fourth timeline source. */
  readonly externalEvents?: readonly ExternalStoredEvent[]
  /** Bots used to resolve assignee ids to display names. */
  readonly bots?: readonly Bot[]
  /** Runs used to resolve `maxAttempts` on dispatch summaries. */
  readonly runs?: readonly Run[]
  /** External executors used to resolve executor ids to display names. */
  readonly executors?: readonly ExternalExecutor[]
}

/** Props of one timeline row. */
export interface TimelineEntryRowProps {
  /** Matter translator. */
  readonly t: Translate
  /** Projected timeline entry. */
  readonly entry: ItemTimelineEntry
  /** Bots used to resolve assignee ids. */
  readonly bots: readonly Bot[]
  /** Runs used to resolve `maxAttempts`. */
  readonly runs: readonly Run[]
  /** External executors used to resolve executor ids. */
  readonly executors?: readonly ExternalExecutor[]
  /** Whether the evidence list is expanded. */
  readonly expanded: boolean
  /** Toggle the evidence list. */
  readonly onToggleEvidence: () => void
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatTime(time: number): string {
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return ''
  return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
}

function itemStatusLabel(t: Translate, status: string | undefined): string {
  if (status === 'backlog') return t('status.backlog')
  if (status === 'todo') return t('status.todo')
  if (status === 'in_progress') return t('status.in_progress')
  if (status === 'in_review') return t('status.in_review')
  if (status === 'done') return t('status.done')
  if (status === 'canceled') return t('status.canceled')
  if (status === 'duplicate') return t('status.duplicate')
  return status ?? ''
}

function assigneeLabel(bots: readonly Bot[], assignee: string): string {
  return bots.find(bot => bot.id === assignee)?.name ?? assignee
}

function executorLabel(executors: readonly ExternalExecutor[], executorId: string): string {
  return executors.find(executor => executor.id === executorId)?.name ?? executorId
}

function timelineSummary(
  t: Translate,
  entry: ItemTimelineEntry,
  bots: readonly Bot[],
  runs: readonly Run[],
  executors: readonly ExternalExecutor[],
): string {
  switch (entry.kind) {
    case 'item/created':
      return t('timeline.item_created', { title: entry.itemTitle ?? formatItemNumber(entry.itemId ?? '') })
    case 'item/updated': {
      if (entry.changed?.includes('fields.assignment') === true && entry.assignee !== undefined) {
        return t('timeline.item_updated_assigned', { name: assigneeLabel(bots, entry.assignee) })
      }
      if (entry.changed?.includes('status') === true && entry.itemStatus !== undefined) {
        return t('timeline.item_updated_status', { status: itemStatusLabel(t, entry.itemStatus) })
      }
      if (entry.changed !== undefined && entry.changed.length > 0) {
        return t('timeline.item_updated_changed', { fields: entry.changed.join(', ') })
      }
      return t('timeline.item_updated')
    }
    case 'capability/attached':
      return t('timeline.capability_attached', { capabilityId: entry.capabilityId ?? '' })
    case 'run/queued': {
      const runId = entry.runId ?? ''
      if ((entry.attempt ?? 1) > 1) {
        return t('timeline.requeued', { attempt: entry.attempt ?? 1, runId })
      }
      const run = runs.find(entryRun => entryRun.id === runId)
      return run === undefined
        ? t('timeline.dispatched_plain', { runId })
        : t('timeline.dispatched', { runId, maxAttempts: run.maxAttempts })
    }
    case 'run/started':
      return t('timeline.started', { attempt: entry.attempt ?? 0, sessionId: entry.sessionId ?? '' })
    case 'run/failed':
      return t(entry.willRetry === true ? 'timeline.failed_retry' : 'timeline.failed_final', {
        attempt: entry.attempt ?? 0,
        code: entry.errorCode ?? 'worker/failed',
      })
    case 'run/succeeded':
      return t('timeline.succeeded', { attempt: entry.attempt ?? 0, count: entry.evidence?.length ?? 0 })
    case 'run/escalated':
      return t('timeline.escalated', { decisionItemId: formatItemNumber(entry.decisionItemId ?? '') })
    case 'bot/created':
      return t('timeline.bot_created', { name: entry.botName ?? '' })
    case 'external/dispatched':
      return t('timeline.external_dispatched', {
        taskId: entry.taskId ?? '',
        executor: executorLabel(executors, entry.executorId ?? ''),
      })
    case 'external/accepted':
      return t('timeline.external_accepted', { taskId: entry.taskId ?? '', seq: entry.receiptSeq ?? 0 })
    case 'external/progress':
      return entry.summary === undefined || entry.summary === ''
        ? t('timeline.external_progress', { taskId: entry.taskId ?? '', seq: entry.receiptSeq ?? 0 })
        : t('timeline.external_progress_summary', {
          taskId: entry.taskId ?? '',
          seq: entry.receiptSeq ?? 0,
          summary: entry.summary,
        })
    case 'external/completed': {
      const taskId = entry.taskId ?? ''
      const count = entry.evidence?.length ?? 0
      return entry.summary === undefined || entry.summary === ''
        ? t('timeline.external_completed', { taskId, count })
        : t('timeline.external_completed_summary', { taskId, count, summary: entry.summary })
    }
    case 'external/rejected':
      return entry.summary === undefined || entry.summary === ''
        ? t('timeline.external_rejected', { taskId: entry.taskId ?? '', seq: entry.receiptSeq ?? 0 })
        : t('timeline.external_rejected_summary', {
          taskId: entry.taskId ?? '',
          seq: entry.receiptSeq ?? 0,
          summary: entry.summary,
        })
    case 'external/failed':
      return entry.summary === undefined || entry.summary === ''
        ? t('timeline.external_failed', { taskId: entry.taskId ?? '', seq: entry.receiptSeq ?? 0 })
        : t('timeline.external_failed_summary', {
          taskId: entry.taskId ?? '',
          seq: entry.receiptSeq ?? 0,
          summary: entry.summary,
        })
    case 'external/overdue':
      return t('timeline.external_overdue', { taskId: entry.taskId ?? '' })
    case 'external/escalated':
      return t('timeline.external_escalated', {
        taskId: entry.taskId ?? '',
        decisionItemId: formatItemNumber(entry.decisionItemId ?? ''),
        reason: entry.reason ?? '',
      })
    default:
      return entry.kind
  }
}

/**
 * Render one merged timeline entry with actor, kind, summary, and evidence fold.
 * @param props - translator, entry, bots, runs, expansion flag, and toggle.
 * @returns the list item element.
 */
export function TimelineEntryRow({
  t,
  entry,
  bots,
  runs,
  executors = [],
  expanded,
  onToggleEvidence,
}: TimelineEntryRowProps): ReactNode {
  const summary = timelineSummary(t, entry, bots, runs, executors)
  const actor = entry.actor
  const isBot = actor !== undefined && actor.startsWith('bot:')
  const evidence: readonly EvidenceRef[] = entry.evidence ?? []
  return (
    <li
      className={css.entry}
      data-timeline-entry={`${entry.source}:${entry.kind}`}
      data-timeline-source={entry.source}
      data-timeline-kind={entry.kind}
      data-timeline-actor={actor}
      data-timeline-session={entry.sessionId}
    >
      <div className={css.rowMain}>
        <span className={css.time}>{formatTime(entry.time)}</span>
        <span className={css.actorSlot}>
          {actor === undefined
            ? <span className={css.actor}>{t('field.empty')}</span>
            : isBot
              ? <Tag tone="info" className={css.actorBot}>{actor}</Tag>
              : <span className={css.actor} title={t('timeline.actor_label', { actor })}>{actor}</span>}
        </span>
        <code className={css.kind}>{entry.kind}</code>
        <span className={css.summary}>{summary}</span>
      </div>
      {evidence.length === 0
        ? null
        : (
          <div className={css.evidenceBlock}>
            <button
              type="button"
              className={css.evidenceToggle}
              aria-expanded={expanded}
              data-timeline-evidence-toggle=""
              onClick={onToggleEvidence}
            >
              {expanded
                ? t('timeline.hide_evidence', { count: evidence.length })
                : t('timeline.view_evidence', { count: evidence.length })}
            </button>
            {expanded
              ? (
                <ul className={css.evidenceList} aria-label={t('timeline.evidence_label')} data-timeline-evidence-list="">
                  {evidence.map((ref, index) => (
                    <li
                      key={`${ref.kind}:${ref.value}:${String(index)}`}
                      className={css.evidenceItem}
                      data-timeline-evidence-label={ref.label}
                    >
                      <span className={css.evidenceLabel}>{ref.label}</span>
                      <code className={css.evidenceValue}>{ref.value}</code>
                    </li>
                  ))}
                </ul>
              )
              : null}
          </div>
        )}
    </li>
  )
}

/**
 * Render the activity tab body with merged timeline entries.
 * @param props - translator, event logs, optional session events, bots, and runs.
 * @returns the timeline panel element.
 */
export function TimelinePanel({
  t = defaultTranslator,
  itemEvents,
  runEvents,
  sessionEvents,
  externalEvents = [],
  bots = [],
  runs = [],
  executors = [],
}: TimelinePanelProps): ReactNode {
  const entries = useMemo(
    () => toItemTimelineViewModel(itemEvents, runEvents, sessionEvents, externalEvents),
    [itemEvents, runEvents, sessionEvents, externalEvents],
  )
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (key: string): void => {
    setExpandedKeys(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  return (
    <section className={css.root} data-matter-timeline="">
      <h2 className={css.sectionTitle}>{t('timeline.title')}</h2>
      {entries.length === 0
        ? <p className={css.empty}>{t('timeline.empty')}</p>
        : (
          <ol className={css.list}>
            {entries.map(entry => {
              const key = `${entry.source}:${String(entry.seq)}`
              return (
                <TimelineEntryRow
                  key={key}
                  t={t}
                  entry={entry}
                  bots={bots}
                  runs={runs}
                  executors={executors}
                  expanded={expandedKeys.has(key)}
                  onToggleEvidence={() => { toggle(key) }}
                />
              )
            })}
          </ol>
        )}
    </section>
  )
}
