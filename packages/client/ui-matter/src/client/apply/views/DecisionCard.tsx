/**
 * One decision queue card: warning strip, title and prompt, option pills with
 * the recommended marker, a free-text answer input when there are no options
 * (or the kind is `question`), an optional local-only "remember my choice"
 * checkbox for approvals, and Enter/Escape submission guards.
 *
 * Enter submits the selected option (approvals prefer `approve` when offered),
 * Escape clears the highlight (approvals submit `reject` when offered);
 * free-text cards submit on Enter inside the input and clear on Escape.
 * Submission locks the card until the promise settles; failures keep the input
 * and show one inline error line, and success replaces the card with the
 * read-only answered summary.
 *
 * @module @matter/ui-matter/client/apply/views/DecisionCard
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  Button,
  Checkbox,
  Input,
  Pill,
  StateDot,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { initialDecisionAnswer, type DecisionCard as DecisionCardModel, type DecisionKind } from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import {
  readRememberedAnswer,
  resolveDecisionStorage,
  writeRememberedAnswer,
  type DecisionRememberStorage,
} from './decision-storage.ts'
import css from './decision-card.module.css'

const defaultTranslator = createTranslator()

/** Props of one decision card. */
export interface DecisionCardProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Projected decision card data. */
  readonly card: DecisionCardModel
  /** Commit one answer; a rejected promise keeps the input and shows an error. */
  readonly onSubmit: (answer: string, meta: { readonly remember: boolean }) => void | Promise<void>
  /** Storage for remembered approval answers; defaults to `window.localStorage`. */
  readonly storage?: DecisionRememberStorage
}

function kindLabel(t: Translate, kind: DecisionKind): string {
  if (kind === 'question') return t('decision.kind.question')
  if (kind === 'approval') return t('decision.kind.approval')
  return t('decision.kind.decision')
}

function hasOption(card: DecisionCardModel, value: string): boolean {
  return card.options?.includes(value) === true
}

function approvalApproveAnswer(card: DecisionCardModel, selected: string | undefined): string | undefined {
  if (hasOption(card, 'approve')) return 'approve'
  if (selected !== undefined && hasOption(card, selected)) return selected
  if (card.recommended !== undefined && hasOption(card, card.recommended)) return card.recommended
  return undefined
}

function approvalRejectAnswer(card: DecisionCardModel): string | undefined {
  return hasOption(card, 'reject') ? 'reject' : undefined
}

function initialSelected(card: DecisionCardModel, storage: DecisionRememberStorage | undefined): string | undefined {
  const remembered = card.kind === 'approval' ? readRememberedAnswer(storage, card.id) : undefined
  if (remembered !== undefined && hasOption(card, remembered)) return remembered
  return initialDecisionAnswer(card)
}

function formatAnswerTime(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hours = String(date.getUTCHours()).padStart(2, '0')
  const minutes = String(date.getUTCMinutes()).padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
}

function isFormControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest('input, textarea, select, button, [contenteditable="true"], [role="textbox"]') !== null
}

function hasModifier(event: KeyboardEvent): boolean {
  return event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
}

function isComposingEvent(event: KeyboardEvent): boolean {
  const native = event.nativeEvent
  return native.isComposing || native.keyCode === 229
}

/**
 * Render one decision card.
 * @param props - translator, card data, submit callback, and remember storage.
 * @returns the decision card element.
 */
export function DecisionCard({
  t = defaultTranslator,
  card,
  onSubmit,
  storage,
}: DecisionCardProps): ReactNode {
  const [selected, setSelected] = useState<string | undefined>(
    () => initialSelected(card, resolveDecisionStorage(storage)),
  )
  const [text, setText] = useState('')
  const [remember, setRemember] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [localAnswer, setLocalAnswer] = useState<string | undefined>(undefined)
  const pendingRef = useRef(false)

  const options = card.options ?? []
  const hasOptions = options.length > 0
  const showFreeText = card.kind === 'question' || !hasOptions
  const answered = card.state === 'answered' || localAnswer !== undefined

  const submit = (raw: string | undefined, rememberChoice = false): void => {
    const answer = raw?.trim() ?? ''
    if (answer === '' || pendingRef.current || answered) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    const rememberApplied = rememberChoice && card.kind === 'approval'
    const run = async (): Promise<void> => {
      try {
        await onSubmit(answer, { remember: rememberApplied })
        if (rememberApplied) writeRememberedAnswer(resolveDecisionStorage(storage), card.id, answer)
        setLocalAnswer(answer)
      } catch (_error) {
        setError(t('decision.error'))
      } finally {
        pendingRef.current = false
        setPending(false)
      }
    }
    void run()
  }

  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented || pendingRef.current) return
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    if (hasModifier(event) || isComposingEvent(event)) return
    if (isFormControl(event.target)) return
    event.preventDefault()
    if (event.key === 'Enter') {
      if (card.kind === 'approval') {
        submit(approvalApproveAnswer(card, selected), remember)
        return
      }
      if (showFreeText) {
        submit(text)
        return
      }
      submit(selected)
      return
    }
    if (card.kind === 'approval') {
      const reject = approvalRejectAnswer(card)
      if (reject !== undefined) submit(reject, remember)
      else setSelected(undefined)
      return
    }
    if (showFreeText) {
      setText('')
      setError(null)
      return
    }
    setSelected(undefined)
  }

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.defaultPrevented || pendingRef.current) return
    if (hasModifier(event) || isComposingEvent(event)) return
    if (event.key === 'Enter') {
      event.preventDefault()
      submit(text)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setText('')
      setError(null)
    }
  }

  if (answered) {
    const answer = card.answer ?? localAnswer ?? ''
    return (
      <section
        className={css.card}
        data-decision-card={card.id}
        data-decision-state="answered"
        aria-label={t('decision.card_label')}
      >
        <header className={css.strip} data-tone="done">
          <StateDot state="done" size={10} />
          <span className={css.stripText}>{t('decision.answered')}</span>
          <span className={css.kind}><Tag tone="outline">{kindLabel(t, card.kind)}</Tag></span>
        </header>
        <div className={css.body}>
          <p className={css.title}>{card.title}</p>
          {card.prompt === undefined ? null : <p className={css.prompt}>{card.prompt}</p>}
          <p className={css.answer} data-decision-answer="">{t('decision.answer_text', { answer })}</p>
          <p className={css.meta}>{t('decision.answered_at', { time: formatAnswerTime(card.updatedAt) })}</p>
        </div>
      </section>
    )
  }

  const submitDisabled = pending || (hasOptions ? selected === undefined : text.trim() === '')

  return (
    <section
      className={css.card}
      data-decision-card={card.id}
      data-decision-state="open"
      data-decision-kind={card.kind}
      aria-label={t('decision.card_label')}
      aria-busy={pending ? 'true' : undefined}
      tabIndex={0}
      onKeyDown={handleCardKeyDown}
    >
      <header className={css.strip}>
        <StateDot state="warning" size={10} />
        <span className={css.stripText}>{t('decision.pending_strip')}</span>
        <span className={css.kind}><Tag tone="outline">{kindLabel(t, card.kind)}</Tag></span>
      </header>
      <div className={css.body}>
        <p className={css.title}>{card.title}</p>
        {card.prompt === undefined ? null : <p className={css.prompt}>{card.prompt}</p>}
        {hasOptions
          ? (
            <div className={css.options} role="group" aria-label={t('decision.options_label')}>
              {options.map(option => (
                <Pill
                  key={option}
                  className={css.option}
                  active={selected === option}
                  aria-pressed={selected === option}
                  disabled={pending}
                  onClick={() => { setSelected(option); setError(null) }}
                >
                  <span className={css.optionLabel}>{option}</span>
                  {option === card.recommended
                    ? <Tag tone="info" className={css.recommended}>{t('decision.recommended')}</Tag>
                    : null}
                </Pill>
              ))}
            </div>
          )
          : null}
        {showFreeText
          ? (
            <Input
              className={css.input}
              type="text"
              value={text}
              placeholder={t('decision.answer_placeholder')}
              aria-label={t('decision.answer_label')}
              disabled={pending}
              onChange={(event) => { setText(event.target.value); setError(null) }}
              onKeyDown={handleInputKeyDown}
            />
          )
          : null}
        {card.kind === 'approval'
          ? <Checkbox checked={remember} onChange={setRemember} label={t('decision.remember')} disabled={pending} />
          : null}
        {error === null ? null : <p className={css.error} role="alert">{error}</p>}
      </div>
      <footer className={css.actions}>
        {card.kind === 'approval'
          ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={css.actionBtn}
                disabled={pending || approvalRejectAnswer(card) === undefined}
                onClick={() => { submit(approvalRejectAnswer(card), remember) }}
              >
                {t('decision.reject')}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                className={css.actionBtn}
                disabled={pending || approvalApproveAnswer(card, selected) === undefined}
                onClick={() => { submit(approvalApproveAnswer(card, selected), remember) }}
              >
                {t('decision.approve')}
              </Button>
            </>
          )
          : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              className={css.actionBtn}
              disabled={submitDisabled}
              onClick={() => { submit(hasOptions ? selected : text) }}
            >
              {t('decision.submit')}
            </Button>
          )}
      </footer>
    </section>
  )
}
