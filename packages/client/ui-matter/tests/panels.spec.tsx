// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DisplayPanel } from '../src/client/apply/views/DisplayPanel.tsx'
import { FilterPanel } from '../src/client/apply/views/FilterPanel.tsx'
import { buildFilterFields } from '../src/client/apply/views/view-helpers.tsx'
import { createDefaultViewState, toAvailableTableColumns, type TableColumnModel } from '../src/client/domain/index.ts'
import type { MatterViewState, ViewFilter } from '../src/client/contract/index.ts'
import { byText, click, mount, type } from './component-harness.tsx'
import { TEST_CAPABILITIES, TEST_ITEMS } from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

describe('FilterPanel', () => {
  it('adds, edits, and removes filter conditions', async () => {
    const onChange = vi.fn()
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    expect(fields.map(field => field.path)).toContain('acceptance.criteria')
    expect(fields.find(field => field.path === 'status')?.kind).toBe('select')
    expect(fields.find(field => field.path === 'decision.kind')?.options.map(option => option.value))
      .toEqual(['decision', 'question', 'approval'])
    expect(fields.find(field => field.path === 'milestone.targetDate')?.ops)
      .toEqual(['eq', 'ne', 'gt', 'gte', 'lt', 'lte'])
    expect(fields.find(field => field.path === 'acceptance.criteria')?.ops).toEqual(['contains'])

    const initial: ViewFilter = { logic: 'and', conditions: [] }
    const mounted = await mount(createElement(FilterPanel, { filter: initial, fields, onChange, t }))
    expect(mounted.container.textContent).toContain(en['filter.empty'])
    expect(mounted.container.textContent).toContain('Conditions 0')

    await click(byText(mounted.container, 'button', en['filter.add']))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'title', op: 'contains', value: '' }],
    })

    const oneCondition: ViewFilter = {
      logic: 'or',
      conditions: [{ path: 'status', op: 'eq', value: 'todo' }],
    }
    await mounted.render(createElement(FilterPanel, { filter: oneCondition, fields, onChange, t }))
    await click(byText(mounted.container, 'button', en['filter.clear']))
    expect(onChange).toHaveBeenLastCalledWith({ logic: 'or', conditions: [] })
    await mounted.render(createElement(FilterPanel, { filter: oneCondition, fields, onChange, t }))
    await click(mounted.container.querySelector('button[aria-label="Remove condition"]'))
    expect(onChange).toHaveBeenLastCalledWith({ logic: 'or', conditions: [] })

    const textFilter: ViewFilter = {
      logic: 'and',
      conditions: [{ path: 'title', op: 'contains', value: 'old' }],
    }
    await mounted.render(createElement(FilterPanel, { filter: textFilter, fields, onChange, t }))
    await type(mounted.container.querySelector('input[aria-label="Value"]'), 'SSE')
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'title', op: 'contains', value: 'SSE' }],
    })

    await mounted.render(createElement(FilterPanel, { filter: textFilter, fields, onChange, t }))
    await click(mounted.container.querySelector('button[aria-label="Field"]'))
    await click(byText(document.body, '[role="menuitem"]', en['field.status']))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'status', op: 'eq', value: 'backlog' }],
    })

    await mounted.render(createElement(FilterPanel, { filter: oneCondition, fields, onChange, t }))
    await click(mounted.container.querySelector('button[aria-label="Operator"]'))
    await click(byText(document.body, '[role="menuitem"]', en['filter.op.ne']))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'or',
      conditions: [{ path: 'status', op: 'ne', value: 'todo' }],
    })

    await mounted.render(createElement(FilterPanel, { filter: oneCondition, fields, onChange, t }))
    await click(mounted.container.querySelector('button[aria-label="Logic"]'))
    await click(byText(document.body, '[role="menuitem"]', en['filter.logic_and']))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'status', op: 'eq', value: 'todo' }],
    })

    await mounted.render(createElement(FilterPanel, { filter: oneCondition, fields, onChange, t }))
    await click(mounted.container.querySelector('button[aria-label="Value"]'))
    await click(byText(document.body, '[role="menuitem"]', en['status.done']))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'or',
      conditions: [{ path: 'status', op: 'eq', value: 'done' }],
    })
    await mounted.unmount()
  })

  it('does nothing when no fields are available', async () => {
    const onChange = vi.fn()
    const mounted = await mount(createElement(FilterPanel, {
      filter: { logic: 'and', conditions: [] },
      fields: [],
      onChange,
      t,
    }))
    await click(byText(mounted.container, 'button', en['filter.add']))
    expect(onChange).not.toHaveBeenCalled()
    await mounted.unmount()
  })
})

describe('DisplayPanel', () => {
  it('updates grouping, sorting, empty groups, compact mode, list properties, and resets', async () => {
    const onChange = vi.fn()
    const columns: readonly TableColumnModel[] = toAvailableTableColumns(TEST_ITEMS, TEST_CAPABILITIES)
    expect(columns.some(column => column.path === 'phase.name')).toBe(false)
    const state: MatterViewState = createDefaultViewState()
    const mounted = await mount(createElement(DisplayPanel, {
      state,
      columns,
      capabilities: TEST_CAPABILITIES,
      onChange,
      t,
    }))

    const chips = mounted.container.querySelectorAll('[data-list-property]')
    expect(Array.from(chips).map(chip => chip.getAttribute('data-list-property')))
      .toEqual(['assignee', 'schedule', 'progress', 'updatedAt', 'createdAt'])
    expect(chips[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(chips[4]?.getAttribute('aria-pressed')).toBe('false')
    expect(chips[0]?.textContent).toBe(en['field.assignee'])
    expect(chips[1]?.textContent).toBe(en['field.schedule'])
    expect(chips[2]?.textContent).toBe(en['field.progress'])

    await click(mounted.container.querySelector('button[aria-label="Compact mode"]'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ compact: true }))

    await click(mounted.container.querySelector('button[aria-label="Show empty groups"]'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ showEmptyGroups: true }))

    await click(mounted.container.querySelector('button[aria-label="Descending"]'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: { path: 'createdAt', dir: 'asc' },
    }))

    await click(byText(mounted.container, 'button', en['display.reset']))
    expect(onChange).toHaveBeenLastCalledWith(createDefaultViewState())

    await click(chips[0])
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      listProperties: ['schedule', 'progress', 'updatedAt'],
    }))

    await click(chips[4])
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      listProperties: ['assignee', 'schedule', 'progress', 'updatedAt', 'createdAt'],
    }))

    await click(mounted.container.querySelector('button[aria-label="Group by"]'))
    expect(byText(document.body, '[role="menuitem"]', 'Decision · kind')).not.toBeUndefined()
    await click(byText(document.body, '[role="menuitem"]', en['display.group_none']))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ groupBy: 'none' }))

    await click(mounted.container.querySelector('button[aria-label="Sort by"]'))
    await click(byText(document.body, '[role="menuitem"]', 'Milestone · targetDate'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: { path: 'milestone.targetDate', dir: 'desc' },
    }))
    await mounted.unmount()
  })

  it('keeps table/board property chips for non-list views', async () => {
    const onChange = vi.fn()
    const columns: readonly TableColumnModel[] = toAvailableTableColumns(TEST_ITEMS, TEST_CAPABILITIES)
    const state: MatterViewState = { ...createDefaultViewState(), view: 'table' }
    const mounted = await mount(createElement(DisplayPanel, {
      state,
      columns,
      capabilities: TEST_CAPABILITIES,
      onChange,
      t,
    }))
    expect(mounted.container.querySelectorAll('[data-list-property]')).toHaveLength(0)
    expect(mounted.container.querySelectorAll('[data-property-chip]')).toHaveLength(columns.length)
    await click(byText(mounted.container, 'button', 'Title'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      properties: ['status', 'id', 'updatedAt'],
    }))
    await mounted.unmount()
  })
})
