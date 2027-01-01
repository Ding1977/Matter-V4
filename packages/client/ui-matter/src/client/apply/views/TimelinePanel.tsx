/**
 * Activity timeline merging Item events, Run events, and optional DSH session
 * events through `toItemTimelineViewModel`: 11px time, monospace actors with
 * an accent tag for `bot:` actors, localized kind summaries, selectable
 * session ids, and collapsible evidence lists on `run/succeeded` entries.
 *
 * @module @matter/ui-matter/client/apply/views/TimelinePanel
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  EvidenceRef,
  Run,
  RunStoredEvent,
  StoredEvent,
} from '../../contract/index.ts'
import {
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
  /** Optional DSH session events merged after Run events on ties. */
  readonly sessionEvents?: readonly DshSessionEventLike[]
  /** Bots used to resolve assignee ids to display names. */
  readonly bots?: readonly Bot[]
  /** Runs used to resolve `maxAttempts` on dispatch summaries. */
  readonly runs?: readonly Run[]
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
  if (status === 'open') return t('status.open')
  if (status === 'in_progress') return t('status.in_progress')
  if (status === 'done') return t('status.done')
  if (status === 'canceled') return t('status.canceled')
  return status ?? ''
}

function assigneeLabel(bots: readonly Bot[], assignee: string): string {
  return bots.find(bot => bot.id === assignee)?.name ?? assignee
}

function timelineSummary(
  t: Translate,
  entry: ItemTimelineEntry,
  bots: readonly Bot[],
  runs: readonly Run[],
): string {
  switch (entry.kind) {
    case 'item/created':
      return t('timeline.item_created', { title: entry.itemTitle ?? entry.itemId ?? '' })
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
      return t('timeline.escalated', { decisionItemId: entry.decisionItemId ?? '' })
    case 'bot/created':
      return t('timeline.bot_created', { name: entry.botName ?? '' })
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
  expanded,
  onToggleEvidence,
}: TimelineEntryRowProps): ReactNode {
  const summary = timelineSummary(t, entry, bots, runs)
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
  bots = [],
  runs = [],
}: TimelinePanelProps): ReactNode {
  const entries = useMemo(
    () => toItemTimelineViewModel(itemEvents, runEvents, sessionEvents),
    [itemEvents, runEvents, sessionEvents],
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
