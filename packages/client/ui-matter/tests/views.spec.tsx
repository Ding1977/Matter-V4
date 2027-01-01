// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { BoardView } from '../src/client/apply/views/BoardView.tsx'
import { ListView } from '../src/client/apply/views/ListView.tsx'
import { StateBox } from '../src/client/apply/views/StateBox.tsx'
import { StatusGlyph } from '../src/client/apply/views/StatusGlyph.tsx'
import { TableView } from '../src/client/apply/views/TableView.tsx'
import { STATUS_GLYPH_COLOR, STATUS_GROUP_ORDER, createDefaultViewState } from '../src/client/domain/index.ts'
import type { MatterViewState, ViewGroupBy } from '../src/client/contract/index.ts'
import { byText, click, mount } from './component-harness.tsx'
import { TEST_CAPABILITIES, TEST_ITEMS } from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

function stateWith(patch: Partial<MatterViewState>): MatterViewState {
  return { ...createDefaultViewState(), ...patch }
}

describe('ListView', () => {
  it('renders status groups, collapses rows, and opens rows', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(ListView, {
      items: TEST_ITEMS,
      viewState: stateWith({}),
      descriptors: TEST_CAPABILITIES,
      onOpenItem,
      t,
    }))
    const groups = Array.from(mounted.container.querySelectorAll('[data-matter-group]'))
    expect(groups.map(group => group.getAttribute('data-matter-group')))
      .toEqual(['todo', 'in_progress', 'done'])
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(4)
    expect(groups[1]?.textContent).toContain(en['status.in_progress'])
    expect(groups[1]?.querySelector('[data-group-count]')?.textContent).toBe('2')
    const updatedCells = Array.from(mounted.container.querySelectorAll('[data-row-property="updatedAt"]'))
    expect(updatedCells.map(cell => cell.textContent)).toContain('12-31')
    expect(updatedCells.map(cell => cell.getAttribute('title')))
      .toContain(en['list.updated_at'].replace('{date}', '12-31'))

    await click(mounted.container.querySelector('[data-matter-group="in_progress"] button'))
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(2)
    await click(mounted.container.querySelector('[data-matter-row="ITM-10"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-10')

    await mounted.render(createElement(ListView, {
      items: TEST_ITEMS,
      viewState: stateWith({ groupBy: 'none', compact: true }),
      descriptors: TEST_CAPABILITIES,
      onOpenItem,
      selectedId: 'ITM-11',
      t,
    }))
    expect(mounted.container.querySelector('[data-matter-group]')).toBeNull()
    expect(mounted.container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density'))
      .toBe('compact')
    expect(mounted.container.querySelector('[data-matter-row="ITM-11"]')?.getAttribute('data-selected'))
      .toBe('true')
    await mounted.unmount()
  })

  it('groups by a capability field and covers loading, empty, and error states', async () => {
    const onOpenItem = vi.fn()
    const onRetry = vi.fn()
    const groupBy: ViewGroupBy = 'decision.kind'
    const mounted = await mount(createElement(ListView, {
      items: TEST_ITEMS,
      viewState: stateWith({ groupBy }),
      descriptors: TEST_CAPABILITIES,
      onOpenItem,
      t,
    }))
    expect(mounted.container.querySelector('[data-matter-group="decision"]')?.textContent).toContain('decision')

    await mounted.render(createElement(ListView, {
      items: TEST_ITEMS,
      viewState: stateWith({ compact: true }),
      descriptors: TEST_CAPABILITIES,
      onOpenItem,
      status: 'loading',
      t,
    }))
    expect(mounted.container.querySelector('[data-matter-state="loading"]')).not.toBeNull()
    expect(mounted.container.querySelectorAll('[aria-hidden="true"] span')).toBeTruthy()

    await mounted.render(createElement(ListView, {
      items: TEST_ITEMS,
      viewState: stateWith({}),
      descriptors: TEST_CAPABILITIES,
      onOpenItem,
      status: 'error',
      onRetry,
      t,
    }))
    expect(mounted.container.querySelector('[data-matter-state="error"]')).not.toBeNull()
    await click(byText(mounted.container, 'button', en['state.retry']))
    expect(onRetry).toHaveBeenCalled()

    await mounted.render(createElement(ListView, {
      items: [],
      viewState: stateWith({}),
      descriptors: TEST_CAPABILITIES,
      onOpenItem,
      t,
    }))
    expect(mounted.container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['state.empty_title'])
    await mounted.unmount()
  })
})

describe('TableView', () => {
  it('renders descriptor columns, hides un-attached capabilities, and sorts', async () => {
    const onSortChange = vi.fn()
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(TableView, {
      items: TEST_ITEMS,
      descriptors: TEST_CAPABILITIES,
      viewState: stateWith({
        properties: ['title', 'status', 'id', 'updatedAt', 'acceptance.criteria', 'phase.name'],
        sort: { path: 'title', dir: 'asc' },
        compact: true,
      }),
      onSortChange,
      onOpenItem,
      selectedId: 'ITM-12',
      t,
    }))
    const columns = Array.from(mounted.container.querySelectorAll('[data-matter-column]'))
    expect(columns.map(column => column.getAttribute('data-matter-column')))
      .toEqual(['title', 'status', 'id', 'updatedAt', 'acceptance.criteria'])
    expect(columns[0]?.getAttribute('aria-sort')).toBe('ascending')
    expect(columns[1]?.getAttribute('aria-sort')).toBe('none')
    expect(columns[0]?.textContent).toContain(en['field.title'])
    expect(columns[4]?.textContent).toContain('Acceptance · criteria')
    expect(mounted.container.querySelector('[data-density="compact"]')).not.toBeNull()
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(4)
    expect(mounted.container.textContent).toContain(en['status.in_progress'])
    expect(mounted.container.textContent).toContain('三条准则, 全链路可重放')
    expect(mounted.container.querySelector('[data-matter-row="ITM-10"]')?.textContent)
      .toContain(en['field.empty'])
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')?.getAttribute('data-selected'))
      .toBe('true')
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')?.textContent).toContain('12-31')
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')?.textContent).toContain('#12')
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')?.textContent).not.toContain('ITM-12')
    expect(mounted.container.querySelector('[data-matter-row="ITM-12"]')?.textContent)
      .not.toContain(String(TEST_ITEMS[0]?.updatedAt))

    await click(columns[0]?.querySelector('button'))
    expect(onSortChange).toHaveBeenCalledWith('title')
    await click(mounted.container.querySelector('[data-matter-open="ITM-12"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-12')
    await mounted.unmount()
  })
})

describe('BoardView', () => {
  it('renders seven status columns, card fields, empty hints, and opens cards', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(BoardView, {
      items: TEST_ITEMS,
      descriptors: TEST_CAPABILITIES,
      viewState: stateWith({ properties: ['title', 'status', 'id', 'updatedAt', 'milestone.targetDate'] }),
      onOpenItem,
      selectedId: 'ITM-10',
      t,
    }))
    const columns = Array.from(mounted.container.querySelectorAll('[data-matter-column]'))
    expect(columns.map(column => column.getAttribute('data-matter-column')))
      .toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    expect(columns[0]?.textContent).toContain(en['board.empty_column'])
    expect(columns[1]?.textContent).toContain('1')
    expect(columns[3]?.textContent).toContain(en['board.empty_column'])
    const card = mounted.container.querySelector('[data-matter-card="ITM-12"]')
    expect(card?.textContent).toContain('2027-01-15')
    expect(card?.textContent).toContain('#12')
    expect(card?.textContent).not.toContain('ITM-12')
    expect(card?.textContent).toContain(en['status.in_progress'])
    expect(mounted.container.querySelector('[data-matter-card="ITM-10"]')?.getAttribute('data-selected'))
      .toBe('true')
    await click(mounted.container.querySelector('[data-matter-card="ITM-11"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-11')
    await mounted.unmount()
  })

  it('groups by a capability enum field when selected', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(BoardView, {
      items: TEST_ITEMS,
      descriptors: TEST_CAPABILITIES,
      viewState: stateWith({ groupBy: 'decision.kind' }),
      onOpenItem,
      t,
    }))
    const columns = Array.from(mounted.container.querySelectorAll('[data-matter-column]'))
    expect(columns.map(column => column.getAttribute('data-matter-column')))
      .toEqual(['decision', 'question', 'approval', 'empty'])
    expect(columns[0]?.querySelector('[data-matter-card="ITM-11"]')).not.toBeNull()
    expect(columns[1]?.textContent).toContain(en['board.empty_column'])
    expect(columns[3]?.querySelector('[data-matter-card="ITM-10"]')).not.toBeNull()
    await mounted.unmount()
  })
})

describe('StatusGlyph', () => {
  it('renders seven distinct 14px glyphs with token colors', () => {
    const markup = STATUS_GROUP_ORDER.map(status => renderToStaticMarkup(createElement(StatusGlyph, { status })))
    expect(new Set(markup).size).toBe(7)
    for (const [index, status] of STATUS_GROUP_ORDER.entries()) {
      const html = markup[index] ?? ''
      expect(html).toContain('width="14"')
      expect(html).toContain('height="14"')
      expect(html).toContain(STATUS_GLYPH_COLOR[status])
      expect(html).toContain('aria-hidden="true"')
    }
  })
})

describe('StateBox', () => {
  it('renders loading, empty, error, and default retry variants statically', () => {
    const loading = renderToStaticMarkup(createElement(StateBox, {
      kind: 'loading',
      compact: true,
      page: true,
      t,
    }))
    expect(loading).toContain(en['state.loading'])
    expect(loading).toContain('data-matter-state="loading"')

    const empty = renderToStaticMarkup(createElement(StateBox, { kind: 'empty', t }))
    expect(empty).toContain(en['state.empty_title'])
    expect(empty).toContain(en['state.empty_description'])

    const error = renderToStaticMarkup(createElement(StateBox, { kind: 'error', t }))
    expect(error).toContain(en['state.error_title'])
    expect(error).not.toContain(en['state.retry'])
  })
})
