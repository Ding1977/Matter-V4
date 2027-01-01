// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en, zh } from '../src/client/apply/locale.ts'
import { CardView } from '../src/client/apply/views/CardView.tsx'
import { createDefaultViewState } from '../src/client/domain/index.ts'
import type { MatterViewState } from '../src/client/contract/index.ts'
import { byText, click, mount } from './component-harness.tsx'
import {
  TEST_M3B_CAPABILITIES,
  TEST_M3B_ITEMS,
  TEST_M3B_UNDATED_ITEMS,
} from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

function stateWith(patch: Partial<MatterViewState>): MatterViewState {
  return { ...createDefaultViewState(), ...patch }
}

describe('CardView', () => {
  it('renders cards with controlled property rows, summaries, and status groups', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(CardView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({
        groupBy: 'status',
        properties: [
          'title',
          'status',
          'milestone.targetDate',
          'schedule.start',
          'schedule.end',
          'dependency.blockedBy',
          'acceptance.criteria',
          'id',
          'updatedAt',
          'tag.kind',
        ],
      }),
      onOpenItem,
      selectedId: 'ITM-12',
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-view="card"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-card]')).toHaveLength(13)
    const groups = Array.from(container.querySelectorAll('[data-matter-group]'))
    expect(groups.map(group => group.getAttribute('data-matter-group')))
      .toEqual(['todo', 'in_progress', 'done', 'canceled'])
    expect(container.querySelector('[data-matter-group="in_progress"]')?.textContent)
      .toContain(en['status.in_progress'])
    expect(container.querySelector('[data-matter-group="in_progress"]')?.textContent).toContain('(3)')

    const card = container.querySelector('[data-matter-card="ITM-12"]')
    expect(card?.getAttribute('data-selected')).toBe('true')
    const fields = Array.from(card?.querySelectorAll('[data-card-field]') ?? [])
    expect(fields.map(field => field.getAttribute('data-card-field'))).toEqual([
      'milestone.targetDate',
      'schedule.start',
      'schedule.end',
      'dependency.blockedBy',
      'acceptance.criteria',
      'id',
    ])
    expect(card?.textContent).toContain(en['field.milestone.targetDate'])
    expect(card?.textContent).toContain('M3a · 2027-01-15')
    expect(card?.textContent).toContain(en['field.schedule.start'])
    expect(card?.textContent).toContain('2027-01-05 → 2027-01-20')
    expect(card?.textContent).toContain('blocked by 1 · blocks 2')
    expect(card?.textContent).toContain(en['status.in_progress'])
    expect(card?.textContent).toContain('#12')
    expect(card?.textContent).not.toContain('ITM-12')
    await click(container.querySelector('[data-matter-card="ITM-11"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-11')
    await mounted.unmount()
  })

  it('localizes the dependency summary through the active translator', async () => {
    const mounted = await mount(createElement(CardView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({
        groupBy: 'none',
        properties: ['title', 'status', 'dependency.blockedBy'],
      }),
      onOpenItem: vi.fn(),
      t: createTranslator(zh),
    }))
    const { container } = mounted
    const card = container.querySelector('[data-matter-card="ITM-12"]')
    expect(card?.textContent).toContain(zh['field.dependency.blockedBy'])
    expect(card?.textContent).toContain('被 1 项 · 阻塞 2 项')
    expect(card?.textContent).not.toContain('blocked by')
    await mounted.unmount()
  })

  it('respects visible properties, skips grouping for none, and shows cards without dates', async () => {
    const mounted = await mount(createElement(CardView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({
        groupBy: 'none',
        properties: ['title', 'status', 'id', 'updatedAt'],
      }),
      onOpenItem: vi.fn(),
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-group]')).toBeNull()
    const card = container.querySelector('[data-matter-card="ITM-10"]')
    expect(Array.from(card?.querySelectorAll('[data-card-field]') ?? [])
      .map(field => field.getAttribute('data-card-field'))).toEqual(['id', 'updatedAt'])

    await mounted.render(createElement(CardView, {
      items: TEST_M3B_UNDATED_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({
        groupBy: 'none',
        properties: ['title', 'status', 'schedule.start'],
      }),
      onOpenItem: vi.fn(),
      t,
    }))
    expect(container.querySelectorAll('[data-matter-card]')).toHaveLength(2)
    expect(container.querySelector('[data-matter-card="ITM-14"]')?.textContent)
      .toContain(en['field.empty'])
    await mounted.unmount()
  })

  it('renders loading, error with retry, and generic empty states', async () => {
    const onRetry = vi.fn()
    const mounted = await mount(createElement(CardView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      status: 'loading',
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-state="loading"]')).not.toBeNull()
    expect(container.textContent).toContain(en['card.loading'])
    expect(container.querySelectorAll('[aria-hidden="true"] > div')).toHaveLength(3)

    await mounted.render(createElement(CardView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      status: 'error',
      onRetry,
      t,
    }))
    expect(container.querySelector('[data-matter-state="error"]')).not.toBeNull()
    await click(byText(container, 'button', en['state.retry']))
    expect(onRetry).toHaveBeenCalled()

    await mounted.render(createElement(CardView, {
      items: [],
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      t,
    }))
    expect(container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(container.textContent).toContain(en['state.empty_title'])
    await mounted.unmount()

    const html = renderToStaticMarkup(createElement(CardView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      status: 'loading',
      t,
    }))
    expect(html).toContain('data-matter-state="loading"')
    expect(html).toContain(en['card.loading'])
  })
})
