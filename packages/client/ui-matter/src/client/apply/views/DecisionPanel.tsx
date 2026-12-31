/**
 * Decision tab body: projects decision Items to queue cards (or accepts cards
 * directly), submits answers through the M2b `answer` method or an injected
 * callback, and replaces answered cards with their read-only summary.
 *
 * @module @matter/ui-matter/client/apply/views/DecisionPanel
 */
import { useMemo, useState, type ReactNode } from 'react'
import type { DocumentDetailClient, Item } from '../../contract/index.ts'
import { toDocumentDecisionsViewModel, type DecisionCard as DecisionCardModel } from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { DecisionCard } from './DecisionCard.tsx'
import type { DecisionRememberStorage } from './decision-storage.ts'
import css from './decision-panel.module.css'

const defaultTranslator = createTranslator()

/** Props of the decision tab body. */
export interface DecisionPanelProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Pre-projected cards; when omitted, `decisionItems` are projected in place. */
  readonly cards?: readonly DecisionCardModel[]
  /** Decision Items fetched from the open queue; ignored when `cards` is supplied. */
  readonly decisionItems?: readonly Item[]
  /** Current document Item id used to associate decisions by `parentId`. */
  readonly itemId?: string
  /** Session id used to associate decisions by `decision.sessionId`. */
  readonly sessionId?: string
  /** Item client providing the M2b `answer` method when `onAnswer` is absent. */
  readonly client?: DocumentDetailClient
  /** Storage for the approval card's local "remember my choice" option. */
  readonly storage?: DecisionRememberStorage
  /** Test or host override for submitting an answer. */
  readonly onAnswer?: (itemId: string, answer: string) => void | Promise<void>
  /** Called after an answer succeeds, so a host can refresh derived counters. */
  readonly onAnswered?: (itemId: string, answer: string) => void
}

/**
 * Render the decision tab body with one card per decision.
 * @param props - translator, cards or decision Items, association ids, client, and storage.
 * @returns the decision panel element.
 */
export function DecisionPanel({
  t = defaultTranslator,
  cards,
  decisionItems,
  itemId,
  sessionId,
  client,
  storage,
  onAnswer,
  onAnswered,
}: DecisionPanelProps): ReactNode {
  const projected = useMemo<readonly DecisionCardModel[]>(() => {
    if (cards !== undefined) return cards
    return toDocumentDecisionsViewModel(decisionItems ?? [], {
      ...(itemId === undefined ? {} : { itemId }),
      ...(sessionId === undefined ? {} : { sessionId }),
    }).cards
  }, [cards, decisionItems, itemId, sessionId])

  const [answers, setAnswers] = useState<Readonly<Record<string, string>>>({})
  const displayed = useMemo<readonly DecisionCardModel[]>(
    () => projected.map(card => {
      const answer = answers[card.id]
      if (answer === undefined) return card
      return { ...card, state: 'answered', answer }
    }),
    [projected, answers],
  )

  const handleAnswer = async (cardId: string, answer: string): Promise<void> => {
    if (onAnswer !== undefined) {
      await onAnswer(cardId, answer)
    } else if (client?.answer !== undefined) {
      await client.answer(cardId, { answer })
    } else {
      throw new Error('decision answer is unavailable')
    }
    setAnswers(previous => ({ ...previous, [cardId]: answer }))
    onAnswered?.(cardId, answer)
  }

  return (
    <section className={css.root} data-matter-tab="decision">
      {displayed.length === 0
        ? <p className={css.empty}>{t('decision.empty')}</p>
        : (
          <div className={css.cards}>
            {displayed.map(card => (
              <DecisionCard
                key={card.id}
                t={t}
                card={card}
                {...(storage === undefined ? {} : { storage })}
                onSubmit={(answer) => handleAnswer(card.id, answer)}
              />
            ))}
          </div>
        )}
    </section>
  )
}
