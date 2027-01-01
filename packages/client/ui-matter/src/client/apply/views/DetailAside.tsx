/**
 * Document detail aside: four underline tabs (acceptance, evidence, decision,
 * timeline) in a 280px sticky column. Acceptance reads
 * `fields.acceptance.criteria` through `toAcceptanceViewModel` with local
 * completion state; evidence and decisions render the projected panels; the
 * timeline tab renders the execution controls and merged activity timeline.
 * Below a 900px detail container the aside stops sticking.
 *
 * @module @matter/ui-matter/client/apply/views/DetailAside
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  Bot,
  DocumentAsideTab,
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
  toAcceptanceViewModel,
  type DecisionCard as DecisionCardModel,
  type DshSessionEventLike,
  type EvidenceViewModel,
} from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { DecisionPanel } from './DecisionPanel.tsx'
import { EvidencePanel } from './EvidencePanel.tsx'
import { ExecutionPanel } from './ExecutionPanel.tsx'
import { TimelinePanel } from './TimelinePanel.tsx'
import type { DecisionRememberStorage } from './decision-storage.ts'
import css from './detail-aside.module.css'

const defaultTranslator = createTranslator()

const TAB_VALUES: readonly DocumentAsideTab[] = ['acceptance', 'evidence', 'decision', 'timeline']
const EMPTY_EVIDENCE: EvidenceViewModel = { presented: [], changes: [] }

/** Props of the document detail aside. */
export interface DetailAsideProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Document Item whose acceptance criteria are projected. */
  readonly item: Item
  /** Controlled criterion texts marked done; omitted keeps local state. */
  readonly completedCriteria?: readonly string[]
  /** Called with the next completed criterion texts after a toggle. */
  readonly onCompletedCriteriaChange?: (completed: readonly string[]) => void
  /** Evidence projection for the evidence tab; defaults to empty lists. */
  readonly evidence?: EvidenceViewModel
  /** Decision cards for the decision tab; defaults to none. */
  readonly decisionCards?: readonly DecisionCardModel[]
  /** Client used to answer decision cards from the decision tab. */
  readonly decisionClient?: DocumentDetailClient
  /** Storage for the approval card's local "remember my choice" option. */
  readonly decisionStorage?: DecisionRememberStorage
  /** Session id used to associate decisions with the document. */
  readonly sessionId?: string
  /** Called after a decision answer succeeds. */
  readonly onDecisionAnswered?: (itemId: string, answer: string) => void
  /** Initially active tab; defaults to acceptance. */
  readonly initialTab?: DocumentAsideTab
  /** Bots available for the execution assignee picker. */
  readonly bots?: readonly Bot[]
  /** Runs attached to the Item for execution status and activity. */
  readonly runs?: readonly Run[]
  /** Item event log for the activity timeline. */
  readonly itemEvents?: readonly StoredEvent[]
  /** Run event log for the activity timeline. */
  readonly runEvents?: readonly RunStoredEvent[]
  /** Optional DSH session events merged into the activity timeline. */
  readonly timelineSessionEvents?: readonly DshSessionEventLike[]
  /** External executors used to resolve active external task owners. */
  readonly executors?: readonly ExternalExecutor[]
  /** External tasks for the Item shown in the execution section. */
  readonly externalTasks?: readonly ExternalTask[]
  /** External task events merged into the activity timeline. */
  readonly externalEvents?: readonly ExternalStoredEvent[]
  /** Bots client for assign, dispatch, and active-Run polling. */
  readonly botsClient?: MatterBotsClient
  /** Localized bot-list load error shown under the assignee picker. */
  readonly botsError?: string
  /** Called with the updated Item after a successful assign. */
  readonly onItemChange?: (item: Item) => void
  /** Called with the next Runs array after dispatch or each poll. */
  readonly onRunsChange?: (runs: readonly Run[]) => void
  /** Called with merged Run events after each poll. */
  readonly onRunEventsChange?: (events: readonly RunStoredEvent[]) => void
  /** Called after each poll tick so the page can refresh Item and decisions. */
  readonly onPoll?: () => void | Promise<void>
}

function tabLabel(t: Translate, tab: DocumentAsideTab): string {
  if (tab === 'evidence') return t('detail.tab_evidence')
  if (tab === 'decision') return t('detail.tab_decision')
  if (tab === 'timeline') return t('detail.tab_timeline')
  return t('detail.tab_acceptance')
}

/**
 * Render the four-tab document detail aside.
 * @param props - translator, document Item, projections, executors, and storage.
 * @returns the aside element.
 */
export function DetailAside({
  t = defaultTranslator,
  item,
  completedCriteria,
  onCompletedCriteriaChange,
  evidence,
  decisionCards,
  decisionClient,
  decisionStorage,
  sessionId,
  onDecisionAnswered,
  initialTab = 'acceptance',
  bots = [],
  runs = [],
  itemEvents = [],
  runEvents = [],
  timelineSessionEvents,
  executors = [],
  externalTasks = [],
  externalEvents = [],
  botsClient,
  botsError,
  onItemChange,
  onRunsChange,
  onRunEventsChange,
  onPoll,
}: DetailAsideProps): ReactNode {
  const [active, setActive] = useState<DocumentAsideTab>(initialTab)
  const [localCompleted, setLocalCompleted] = useState<readonly string[]>(completedCriteria ?? [])
  const completed = completedCriteria ?? localCompleted
  const acceptance = toAcceptanceViewModel(item, completed)

  const toggleCriterion = (text: string, done: boolean): void => {
    let next: readonly string[]
    if (done) next = completed.includes(text) ? completed : [...completed, text]
    else next = completed.filter(entry => entry !== text)
    setLocalCompleted(next)
    onCompletedCriteriaChange?.(next)
  }

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let nextIndex = index
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TAB_VALUES.length
    else if (event.key === 'ArrowLeft') nextIndex = (index + TAB_VALUES.length - 1) % TAB_VALUES.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TAB_VALUES.length - 1
    else return
    event.preventDefault()
    const nextTab = TAB_VALUES[nextIndex]
    if (nextTab === undefined) return
    setActive(nextTab)
    const target = event.currentTarget.closest('[role="tablist"]')
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]').item(nextIndex)
    target?.focus()
  }

  const renderPanel = (): ReactNode => {
    if (active === 'timeline') {
      return (
        <div className={css.timelineTab} data-matter-tab="timeline">
          <ExecutionPanel
            t={t}
            item={item}
            bots={bots}
            runs={runs}
            executors={executors}
            externalTasks={externalTasks}
            {...(botsClient === undefined ? {} : { client: botsClient })}
            {...(botsError === undefined ? {} : { botsError })}
            runEvents={runEvents}
            {...(onItemChange === undefined ? {} : { onItemChange })}
            {...(onRunsChange === undefined ? {} : { onRunsChange })}
            {...(onRunEventsChange === undefined ? {} : { onRunEventsChange })}
            {...(onPoll === undefined ? {} : { onPoll })}
          />
          <TimelinePanel
            t={t}
            itemEvents={itemEvents}
            runEvents={runEvents}
            bots={bots}
            runs={runs}
            externalEvents={externalEvents}
            executors={executors}
            {...(timelineSessionEvents === undefined ? {} : { sessionEvents: timelineSessionEvents })}
          />
        </div>
      )
    }
    if (active === 'evidence') {
      return <EvidencePanel t={t} evidence={evidence ?? EMPTY_EVIDENCE} />
    }
    if (active === 'decision') {
      return (
        <DecisionPanel
          t={t}
          {...(decisionCards === undefined ? {} : { cards: decisionCards })}
          itemId={item.id}
          {...(decisionClient === undefined ? {} : { client: decisionClient })}
          {...(decisionStorage === undefined ? {} : { storage: decisionStorage })}
          {...(sessionId === undefined ? {} : { sessionId })}
          {...(onDecisionAnswered === undefined ? {} : { onAnswered: onDecisionAnswered })}
        />
      )
    }
    return (
      <section className={css.section} data-matter-aside-section="acceptance">
        <h2 className={css.sectionTitle}>{t('acceptance.title')}</h2>
        {acceptance.criteria.length === 0
          ? <p className={css.empty}>{t('acceptance.empty')}</p>
          : (
            <ul className={css.criteria}>
              {acceptance.criteria.map(criterion => (
                <li
                  key={criterion.text}
                  className={css.criterion}
                  data-done={criterion.done ? 'true' : undefined}
                >
                  <Checkbox
                    checked={criterion.done}
                    onChange={(checked) => { toggleCriterion(criterion.text, checked) }}
                    label={criterion.text}
                    className={css.criterionLabel}
                  />
                </li>
              ))}
            </ul>
          )}
      </section>
    )
  }

  return (
    <aside className={css.aside} data-matter-aside="">
      <div className={css.tabs} role="tablist" aria-label={t('detail.tabs_label')}>
        {TAB_VALUES.map((tab, index) => (
          <span key={tab} className={css.tabWrap} data-active={active === tab ? 'true' : undefined}>
            <button
              type="button"
              role="tab"
              id={`matter-aside-tab-${tab}`}
              className={css.tab}
              aria-selected={active === tab}
              aria-controls={`matter-aside-panel-${tab}`}
              tabIndex={active === tab ? 0 : -1}
              onClick={() => { setActive(tab) }}
              onKeyDown={(event) => { handleTabKeyDown(event, index) }}
            >
              {tabLabel(t, tab)}
            </button>
          </span>
        ))}
      </div>
      <div
        className={css.panel}
        role="tabpanel"
        id={`matter-aside-panel-${active}`}
        aria-labelledby={`matter-aside-tab-${active}`}
        data-matter-aside-panel={active}
      >
        {renderPanel()}
      </div>
    </aside>
  )
}
