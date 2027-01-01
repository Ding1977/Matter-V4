// @vitest-environment jsdom
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DecisionCard } from '../src/client/apply/views/DecisionCard.tsx'
import { DecisionPanel } from '../src/client/apply/views/DecisionPanel.tsx'
import {
  DECISION_REMEMBER_STORAGE_KEY,
  type DecisionRememberStorage,
} from '../src/client/apply/views/decision-storage.ts'
import type { DecisionCard as DecisionCardModel } from '../src/client/domain/index.ts'
import type { Item } from '../src/client/contract/index.ts'
import { byText, click, flush, mount, pressKey, type } from './component-harness.tsx'

const t = createTranslator()

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function memory(initial: Record<string, string> = {}): DecisionRememberStorage & { values: Map<string, string> } {
  const values = new Map<string, string>(Object.entries(initial))
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  }
}

function makeCard(overrides: Partial<DecisionCardModel> = {}): DecisionCardModel {
  return {
    id: 'DEC-1',
    title: '是否采用方案 B？',
    kind: 'decision',
    state: 'open',
    prompt: '方案 B 以服务端为准',
    options: ['方案 A', '方案 B'],
    recommended: '方案 B',
    createdAt: 100,
    updatedAt: Date.UTC(2026, 11, 31, 14, 20, 0),
    ...overrides,
  }
}

async function keyDownWith(
  target: EventTarget,
  init: KeyboardEventInit,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await act(async () => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    for (const [key, value] of Object.entries(extra)) {
      Object.defineProperty(event, key, { value })
    }
    target.dispatchEvent(event)
  })
}

function cardElement(container: ParentNode): Element {
  const card = container.querySelector('[data-decision-card]')
  if (card === null) throw new Error('decision card missing')
  return card
}

describe('DecisionCard', () => {
  it('renders the strip, title, prompt, options, and recommended marker', () => {
    const html = renderToStaticMarkup(createElement(DecisionCard, { t, card: makeCard(), onSubmit: vi.fn() }))
    expect(html).toContain('data-decision-state="open"')
    expect(html).toContain(en['decision.pending_strip'])
    expect(html).toContain(en['decision.kind.decision'])
    expect(html).toContain('是否采用方案 B？')
    expect(html).toContain('方案 B 以服务端为准')
    expect(html).toContain(en['decision.recommended'])
    expect(html).toContain(en['decision.submit'])
    expect(html).toContain('aria-pressed="true"')

    const question = renderToStaticMarkup(createElement(DecisionCard, {
      t,
      card: makeCard({ kind: 'question', options: undefined, prompt: undefined, recommended: undefined }),
      onSubmit: vi.fn(),
    }))
    expect(question).toContain(en['decision.kind.question'])
    expect(question).toContain(en['decision.answer_placeholder'])
    expect(question).toContain(en['decision.answer_label'])

    const approval = renderToStaticMarkup(createElement(DecisionCard, {
      t,
      card: makeCard({ kind: 'approval', options: ['approve', 'reject'], recommended: 'approve' }),
      onSubmit: vi.fn(),
    }))
    expect(approval).toContain(en['decision.kind.approval'])
    expect(approval).toContain(en['decision.approve'])
    expect(approval).toContain(en['decision.reject'])
    expect(approval).toContain(en['decision.remember'])
  })

  it('selects an option, submits, and replaces the card with the answered summary', async () => {
    const onSubmit = vi.fn(async () => {})
    const mounted = await mount(createElement(DecisionCard, { t, card: makeCard(), onSubmit }))
    const { container } = mounted
    const optionA = byText<HTMLButtonElement>(container, 'button', '方案 A')
    const optionB = byText<HTMLButtonElement>(container, 'button', '方案 B')
    expect(optionB?.getAttribute('aria-pressed')).toBe('true')
    await click(optionA)
    expect(byText(container, 'button', '方案 A')?.getAttribute('aria-pressed')).toBe('true')
    expect(byText(container, 'button', '方案 B')?.getAttribute('aria-pressed')).toBe('false')
    await click(byText(container, 'button', en['decision.submit']))
    await flush()
    expect(onSubmit).toHaveBeenCalledWith('方案 A', { remember: false })
    expect(cardElement(container).getAttribute('data-decision-state')).toBe('answered')
    expect(container.textContent).toContain(en['decision.answered'])
    expect(container.textContent).toContain('Answer: 方案 A')
    expect(container.textContent).toContain('Answered at 12-31 14:20')
    expect(container.querySelector('button')).toBeNull()
    expect(container.querySelector('input')).toBeNull()
    await mounted.unmount()
  })

  it('locks the card while pending and ignores repeat submissions', async () => {
    let resolveSubmit: (() => void) | undefined
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => { resolveSubmit = resolve }))
    const mounted = await mount(createElement(DecisionCard, { t, card: makeCard(), onSubmit }))
    const { container } = mounted
    const submit = byText<HTMLButtonElement>(container, 'button', en['decision.submit'])
    await click(submit)
    expect(cardElement(container).getAttribute('aria-busy')).toBe('true')
    expect(submit?.disabled).toBe(true)
    expect(byText<HTMLButtonElement>(container, 'button', '方案 A')?.disabled).toBe(true)
    await pressKey(cardElement(container), 'Enter')
    await keyDownWith(cardElement(container), { key: 'Escape' })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => { resolveSubmit?.() })
    await flush()
    expect(cardElement(container).getAttribute('data-decision-state')).toBe('answered')
    await mounted.unmount()
  })

  it('keeps the input and shows an inline error on failure, then submits on retry', async () => {
    const onSubmit = vi.fn()
      .mockRejectedValueOnce(new Error('rejected'))
      .mockResolvedValueOnce(undefined)
    const mounted = await mount(createElement(DecisionCard, { t, card: makeCard(), onSubmit }))
    const { container } = mounted
    await click(byText(container, 'button', en['decision.submit']))
    await flush()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['decision.error'])
    expect(cardElement(container).getAttribute('data-decision-state')).toBe('open')
    expect(byText(container, 'button', '方案 B')?.getAttribute('aria-pressed')).toBe('true')
    expect(cardElement(container).getAttribute('aria-busy')).toBeNull()
    await click(byText(container, 'button', en['decision.submit']))
    await flush()
    expect(onSubmit).toHaveBeenCalledTimes(2)
    expect(cardElement(container).getAttribute('data-decision-state')).toBe('answered')
    await mounted.unmount()
  })

  it('submits on Enter, clears the highlight on Escape, and guards modifiers and controls', async () => {
    const onSubmit = vi.fn(async () => {})
    const mounted = await mount(createElement(DecisionCard, { t, card: makeCard(), onSubmit }))
    const { container } = mounted
    const card = cardElement(container)
    await keyDownWith(card, { key: 'Enter', ctrlKey: true })
    await keyDownWith(card, { key: 'Enter', metaKey: true })
    await keyDownWith(card, { key: 'Enter', altKey: true })
    await keyDownWith(card, { key: 'Enter', shiftKey: true })
    await keyDownWith(card, { key: 'Enter' }, { isComposing: true })
    await keyDownWith(card, { key: 'Enter' }, { keyCode: 229 })
    await keyDownWith(byText(container, 'button', '方案 A') as EventTarget, { key: 'Enter' })
    expect(onSubmit).not.toHaveBeenCalled()

    await pressKey(card, 'Escape')
    expect(byText(container, 'button', '方案 A')?.getAttribute('aria-pressed')).toBe('false')
    expect(byText(container, 'button', '方案 B')?.getAttribute('aria-pressed')).toBe('false')
    expect(byText<HTMLButtonElement>(container, 'button', en['decision.submit'])?.disabled).toBe(true)
    await pressKey(card, 'Enter')
    expect(onSubmit).not.toHaveBeenCalled()

    await click(byText(container, 'button', '方案 A'))
    await pressKey(card, 'Enter')
    await flush()
    expect(onSubmit).toHaveBeenCalledWith('方案 A', { remember: false })
    await mounted.unmount()
  })

  it('approval submits approve on Enter, reject on Escape, and remembers choice locally', async () => {
    const storage = memory()
    const onSubmit = vi.fn(async () => {})
    const approval = makeCard({ kind: 'approval', options: ['approve', 'reject'], recommended: 'approve' })
    const mounted = await mount(createElement(DecisionCard, { t, card: approval, onSubmit, storage }))
    const { container } = mounted
    await click(container.querySelector('input[type="checkbox"]'))
    expect((container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true)
    await pressKey(cardElement(container), 'Enter')
    await flush()
    expect(onSubmit).toHaveBeenCalledWith('approve', { remember: true })
    expect(JSON.parse(storage.values.get(DECISION_REMEMBER_STORAGE_KEY) ?? '{}')).toEqual({ 'DEC-1': 'approve' })
    expect(cardElement(container).getAttribute('data-decision-state')).toBe('answered')
    await mounted.unmount()

    const rejectOnSubmit = vi.fn(async () => {})
    const rejectMount = await mount(createElement(DecisionCard, {
      t,
      card: makeCard({ kind: 'approval', options: ['approve', 'reject'], recommended: 'approve' }),
      onSubmit: rejectOnSubmit,
      storage: memory(),
    }))
    await pressKey(cardElement(rejectMount.container), 'Escape')
    await flush()
    expect(rejectOnSubmit).toHaveBeenCalledWith('reject', { remember: false })
    expect(rejectMount.container.querySelector('input[type="checkbox"]')).toBeNull()
    await rejectMount.unmount()
  })

  it('approval falls back to selected or recommended answers and ignores missing reject', async () => {
    const custom = makeCard({ kind: 'approval', options: ['ship', 'hold'], recommended: 'hold' })
    const onSubmit = vi.fn(async () => {})
    const mounted = await mount(createElement(DecisionCard, { t, card: custom, onSubmit }))
    const { container } = mounted
    await pressKey(cardElement(container), 'Escape')
    expect(byText(container, 'button', 'hold')?.getAttribute('aria-pressed')).toBe('false')
    expect(onSubmit).not.toHaveBeenCalled()
    await pressKey(cardElement(container), 'Enter')
    await flush()
    expect(onSubmit).toHaveBeenCalledWith('hold', { remember: false })
    await mounted.unmount()

    const selectedSubmit = vi.fn(async () => {})
    const selectedMount = await mount(createElement(DecisionCard, { t, card: custom, onSubmit: selectedSubmit }))
    await click(byText(selectedMount.container, 'button', 'ship'))
    await pressKey(cardElement(selectedMount.container), 'Enter')
    await flush()
    expect(selectedSubmit).toHaveBeenCalledWith('ship', { remember: false })
    await selectedMount.unmount()

    const noAnswer = vi.fn(async () => {})
    const third = await mount(createElement(DecisionCard, {
      t,
      card: makeCard({ kind: 'approval', options: ['ship', 'hold'], recommended: undefined }),
      onSubmit: noAnswer,
    }))
    expect(byText<HTMLButtonElement>(third.container, 'button', en['decision.approve'])?.disabled).toBe(true)
    await pressKey(cardElement(third.container), 'Enter')
    expect(noAnswer).not.toHaveBeenCalled()
    await third.unmount()
  })

  it('restores remembered approval choices only when they are still options', async () => {
    const remembered = memory({
      [DECISION_REMEMBER_STORAGE_KEY]: JSON.stringify({ 'DEC-1': 'reject', 'DEC-2': 'gone' }),
    })
    const approval = makeCard({ kind: 'approval', options: ['approve', 'reject'], recommended: 'approve' })
    const mounted = await mount(createElement(DecisionCard, {
      t,
      card: approval,
      onSubmit: vi.fn(async () => {}),
      storage: remembered,
    }))
    expect(byText(mounted.container, 'button', 'reject')?.getAttribute('aria-pressed')).toBe('true')
    await mounted.unmount()

    const stale = await mount(createElement(DecisionCard, {
      t,
      card: makeCard({ id: 'DEC-2', kind: 'approval', options: ['approve', 'reject'], recommended: 'approve' }),
      onSubmit: vi.fn(async () => {}),
      storage: remembered,
    }))
    expect(byText(stale.container, 'button', 'approve')?.getAttribute('aria-pressed')).toBe('true')
    await stale.unmount()
  })

  it('question cards accept free text with Enter submit and Escape clear guards', async () => {
    const onSubmit = vi.fn(async () => {})
    const question = makeCard({ kind: 'question', options: undefined, recommended: undefined, prompt: '下一步？' })
    const mounted = await mount(createElement(DecisionCard, { t, card: question, onSubmit }))
    const { container } = mounted
    const input = container.querySelector('input[type="text"]') as HTMLInputElement | null
    expect(input?.getAttribute('placeholder')).toBe(en['decision.answer_placeholder'])
    expect(input?.getAttribute('aria-label')).toBe(en['decision.answer_label'])
    expect(byText<HTMLButtonElement>(container, 'button', en['decision.submit'])?.disabled).toBe(true)
    await type(input, '   ')
    expect(byText<HTMLButtonElement>(container, 'button', en['decision.submit'])?.disabled).toBe(true)
    await type(input, '我的回答')
    expect(byText<HTMLButtonElement>(container, 'button', en['decision.submit'])?.disabled).toBe(false)
    await keyDownWith(input as EventTarget, { key: 'Enter', shiftKey: true })
    await keyDownWith(input as EventTarget, { key: 'Enter' }, { isComposing: true })
    expect(onSubmit).not.toHaveBeenCalled()
    await pressKey(input as EventTarget, 'Escape')
    expect(input?.value).toBe('')
    await type(input, '我的回答')
    await pressKey(input as EventTarget, 'Enter')
    await flush()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith('我的回答', { remember: false })
    expect(cardElement(container).getAttribute('data-decision-state')).toBe('answered')
    await mounted.unmount()
  })

  it('decision cards with no options fall back to free text input', async () => {
    const onSubmit = vi.fn(async () => {})
    const mounted = await mount(createElement(DecisionCard, {
      t,
      card: makeCard({ options: [], recommended: undefined }),
      onSubmit,
    }))
    const input = mounted.container.querySelector('input[type="text"]') as HTMLInputElement | null
    expect(input).not.toBeNull()
    await type(input, '自定义答案')
    await click(byText(mounted.container, 'button', en['decision.submit']))
    await flush()
    expect(onSubmit).toHaveBeenCalledWith('自定义答案', { remember: false })
    await mounted.unmount()
  })

  it('renders answered cards read-only with answer and time', () => {
    const html = renderToStaticMarkup(createElement(DecisionCard, {
      t,
      card: makeCard({ state: 'answered', answer: '方案 A', updatedAt: Date.UTC(2026, 11, 31, 14, 20, 0) }),
      onSubmit: vi.fn(),
    }))
    expect(html).toContain('data-decision-state="answered"')
    expect(html).toContain(en['decision.answered'])
    expect(html).toContain('Answer: 方案 A')
    expect(html).toContain('Answered at 12-31 14:20')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('<input')

    const invalidTime = renderToStaticMarkup(createElement(DecisionCard, {
      t,
      card: makeCard({ state: 'answered', answer: 'x', updatedAt: Number.NaN }),
      onSubmit: vi.fn(),
    }))
    expect(invalidTime).toContain('Answered at ')
  })
})

describe('DecisionPanel', () => {
  it('shows the empty state and renders projected cards', () => {
    const emptyHtml = renderToStaticMarkup(createElement(DecisionPanel, { t }))
    expect(emptyHtml).toContain(en['decision.empty'])

    const html = renderToStaticMarkup(createElement(DecisionPanel, {
      t,
      cards: [makeCard()],
    }))
    expect(html).toContain('data-decision-card="DEC-1"')
    expect(html).toContain('是否采用方案 B？')
  })

  it('answers through client.answer and replaces the card with its summary', async () => {
    const answer = vi.fn(async () => ({}))
    const client = { answer } as never
    const mounted = await mount(createElement(DecisionPanel, {
      t,
      cards: [makeCard()],
      client,
    }))
    await click(byText(mounted.container, 'button', en['decision.submit']))
    await flush()
    expect(answer).toHaveBeenCalledWith('DEC-1', { answer: '方案 B' })
    expect(mounted.container.querySelector('[data-decision-card="DEC-1"]')?.getAttribute('data-decision-state')).toBe('answered')
    expect(mounted.container.textContent).toContain('Answer: 方案 B')
    await mounted.unmount()
  })

  it('supports onAnswer overrides and reports unavailable clients', async () => {
    const onAnswer = vi.fn(async () => {})
    const mounted = await mount(createElement(DecisionPanel, {
      t,
      cards: [makeCard()],
      onAnswer,
    }))
    await click(byText(mounted.container, 'button', en['decision.submit']))
    await flush()
    expect(onAnswer).toHaveBeenCalledWith('DEC-1', '方案 B')
    await mounted.unmount()

    const unavailable = await mount(createElement(DecisionPanel, { t, cards: [makeCard()] }))
    await click(byText(unavailable.container, 'button', en['decision.submit']))
    await flush()
    expect(unavailable.container.querySelector('[role="alert"]')?.textContent).toBe(en['decision.error'])
    await unavailable.unmount()
  })

  it('projects decision items associated by item id or falls back to all supplied items', async () => {
    const decision = (id: string, parentId: string | null, fields: Record<string, unknown>): Item => ({
      id,
      title: 'Decision ' + id,
      status: 'todo',
      rev: 1,
      createdAt: 1,
      updatedAt: 2,
      parentId,
      capabilities: ['decision'],
      fields: { decision: { kind: 'decision', state: 'open', options: ['A', 'B'], recommended: 'A', ...fields } },
    })
    const items = [
      decision('DEC-1', 'ITM-20', { sessionId: 'ses-1' }),
      decision('DEC-2', null, { sessionId: 'ses-2' }),
    ]
    const matched = await mount(createElement(DecisionPanel, { t, decisionItems: items, itemId: 'ITM-20' }))
    expect(matched.container.querySelectorAll('[data-decision-card]')).toHaveLength(1)
    expect(matched.container.querySelector('[data-decision-card="DEC-1"]')).not.toBeNull()
    await matched.unmount()

    const bySession = await mount(createElement(DecisionPanel, { t, decisionItems: items, sessionId: 'ses-2' }))
    expect(bySession.container.querySelector('[data-decision-card="DEC-2"]')).not.toBeNull()
    expect(bySession.container.querySelector('[data-decision-card="DEC-1"]')).toBeNull()
    await bySession.unmount()

    const noMatch = await mount(createElement(DecisionPanel, { t, decisionItems: items, itemId: 'OTHER' }))
    expect(noMatch.container.querySelectorAll('[data-decision-card]')).toHaveLength(2)
    await noMatch.unmount()
  })
})
