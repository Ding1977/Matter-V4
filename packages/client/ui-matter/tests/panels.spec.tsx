// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { DisplayPanel } from '../src/client/apply/views/DisplayPanel.tsx'
import { FilterPanel } from '../src/client/apply/views/FilterPanel.tsx'
import { buildFilterFields } from '../src/client/apply/views/view-helpers.tsx'
import { createDefaultViewState, toAvailableTableColumns, type TableColumnModel } from '../src/client/domain/index.ts'
import type { MatterViewState, ViewFilter } from '../src/client/contract/index.ts'
import { byText, click, mount, pressKey, type } from './component-harness.tsx'
import { TEST_CAPABILITIES, TEST_ITEMS } from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

describe('FilterPanel', () => {
  it('builds field specs including localized priority options', () => {
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    expect(fields.map(field => field.path)).toContain('acceptance.criteria')
    expect(fields.find(field => field.path === 'status')?.kind).toBe('select')
    expect(fields.find(field => field.path === 'priority.level')?.label).toBe(en['field.priority'])
    expect(fields.find(field => field.path === 'priority.level')?.options.map(option => [option.value, option.label]))
      .toEqual([
        ['none', en['priority.none']],
        ['low', en['priority.low']],
        ['medium', en['priority.medium']],
        ['high', en['priority.high']],
        ['urgent', en['priority.urgent']],
      ])
    expect(fields.find(field => field.path === 'decision.kind')?.options.map(option => option.value))
      .toEqual(['decision', 'question', 'approval'])
    expect(fields.find(field => field.path === 'milestone.targetDate')?.ops)
      .toEqual(['eq', 'ne', 'gt', 'gte', 'lt', 'lte'])
    expect(fields.find(field => field.path === 'acceptance.criteria')?.ops).toEqual(['contains'])
  })

  it('opens a searchable ghost field picker and adds conditions only after choosing a field and value', async () => {
    const onChange = vi.fn()
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    const initial: ViewFilter = { logic: 'and', conditions: [] }
    const mounted = await mount(createElement(FilterPanel, { filter: initial, fields, onChange, t }))
    expect(mounted.container.textContent).toContain(en['filter.empty'])
    expect(mounted.container.textContent).toContain('Conditions 0')
    const input = mounted.container.querySelector<HTMLInputElement>('input[data-filter-add]')
    expect(input?.getAttribute('placeholder')).toBe(en['filter.add'])
    expect(input?.getAttribute('aria-label')).toBe(en['filter.add'])
    expect(mounted.container.querySelector('[data-filter-field-list]')).toBeNull()
    await click(input)
    expect(onChange).not.toHaveBeenCalled()
    const list = mounted.container.querySelector('[data-filter-field-list]')
    expect(list?.getAttribute('role')).toBe('listbox')
    expect(list?.querySelectorAll('[data-filter-field]').length).toBe(fields.length)

    await type(input, 'prio')
    const filtered = Array.from(mounted.container.querySelectorAll('[data-filter-field]'))
    expect(filtered.map(node => node.getAttribute('data-filter-field'))).toEqual(['priority.level'])
    expect(filtered[0]?.getAttribute('aria-selected')).toBe('true')
    await pressKey(input as HTMLElement, 'Enter')
    const valueList = mounted.container.querySelector('[data-filter-value-list]')
    expect(valueList).not.toBeNull()
    expect(valueList?.querySelectorAll('[data-filter-value]').length).toBe(5)
    expect(valueList?.querySelector('[data-filter-value="urgent"] svg')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['priority.urgent'])
    await click(valueList?.querySelector('[data-filter-value="urgent"]'))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'priority.level', op: 'eq', value: 'urgent' }],
    })
    await mounted.unmount()
  })

  it('supports keyboard navigation, status value glyphs, text fields, and Escape', async () => {
    const onChange = vi.fn()
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    const mounted = await mount(createElement(FilterPanel, {
      filter: { logic: 'and', conditions: [] },
      fields,
      onChange,
      t,
    }))
    const input = mounted.container.querySelector<HTMLInputElement>('input[data-filter-add]') as HTMLInputElement
    await click(input)
    await pressKey(input, 'ArrowDown')
    await pressKey(input, 'ArrowUp')
    await pressKey(input, 'End')
    await pressKey(input, 'Home')
    await type(input, 'status')
    await pressKey(input, 'Enter')
    const options = mounted.container.querySelectorAll('[data-filter-value]')
    expect(Array.from(options).map(node => node.getAttribute('data-filter-value')))
      .toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    expect(options[0]?.querySelector('svg')).not.toBeNull()
    await pressKey(input, 'ArrowDown')
    await pressKey(input, 'Enter')
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'status', op: 'eq', value: 'todo' }],
    })

    await type(input, 'status')
    await pressKey(input, 'Enter')
    await pressKey(input, 'Escape')
    expect(mounted.container.querySelector('[data-filter-value-list]')).toBeNull()
    expect(document.activeElement).toBe(input)

    await click(input)
    await pressKey(input, 'Escape')
    expect(mounted.container.querySelector('[data-filter-field-list]')).toBeNull()
    expect(document.activeElement).toBe(input)

    await type(input, 'title')
    await click(mounted.container.querySelector('[data-filter-field="title"]'))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'title', op: 'contains', value: '' }],
    })
    await mounted.unmount()
  })

  it('adds conditions through mouse clicks and ignores Enter when no fields match', async () => {
    const onChange = vi.fn()
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    const mounted = await mount(createElement(FilterPanel, {
      filter: { logic: 'and', conditions: [] },
      fields,
      onChange,
      t,
    }))
    const input = mounted.container.querySelector<HTMLInputElement>('input[data-filter-add]') as HTMLInputElement
    await click(input)
    await click(mounted.container.querySelector('[data-filter-field="id"]'))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'id', op: 'eq', value: '' }],
    })
    await type(input, 'zzz-no-field')
    expect(mounted.container.querySelectorAll('[data-filter-field]')).toHaveLength(0)
    await pressKey(input, 'Enter')
    await pressKey(input, 'ArrowDown')
    await mounted.unmount()

    const empty = vi.fn()
    const noFields = await mount(createElement(FilterPanel, {
      filter: { logic: 'and', conditions: [] },
      fields: [],
      onChange: empty,
      t,
    }))
    const emptyInput = noFields.container.querySelector<HTMLInputElement>('input[data-filter-add]') as HTMLInputElement
    await click(emptyInput)
    expect(noFields.container.querySelector('[data-filter-field-list]')).toBeNull()
    await pressKey(emptyInput, 'Enter')
    expect(empty).not.toHaveBeenCalled()
    await noFields.unmount()
  })

  it('edits, removes, and clears existing condition rows', async () => {
    const onChange = vi.fn()
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    const oneCondition: ViewFilter = {
      logic: 'or',
      conditions: [{ path: 'status', op: 'eq', value: 'todo' }],
    }
    const mounted = await mount(createElement(FilterPanel, { filter: oneCondition, fields, onChange, t }))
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

    const priorityFilter: ViewFilter = {
      logic: 'and',
      conditions: [{ path: 'priority.level', op: 'eq', value: 'high' }],
    }
    await mounted.render(createElement(FilterPanel, { filter: priorityFilter, fields, onChange, t }))
    await click(mounted.container.querySelector('button[aria-label="Value"]'))
    expect(byText(document.body, '[role="menuitem"]', en['priority.urgent'])?.querySelector('svg')).not.toBeNull()
    await click(byText(document.body, '[role="menuitem"]', en['priority.urgent']))
    expect(onChange).toHaveBeenLastCalledWith({
      logic: 'and',
      conditions: [{ path: 'priority.level', op: 'eq', value: 'urgent' }],
    })
    await mounted.unmount()

    const unknownField = await mount(createElement(FilterPanel, {
      filter: { logic: 'and', conditions: [{ path: 'missing.field', op: 'eq', value: 'x' }] },
      fields: [],
      onChange,
      t,
    }))
    expect(unknownField.container.querySelector('[data-filter-condition]')).toBeNull()
    await unknownField.unmount()
  })

  it('echoes id filter values as #n while keeping the stored predicate', async () => {
    const fields = buildFilterFields(t, TEST_CAPABILITIES)
    const idFilter: ViewFilter = {
      logic: 'and',
      conditions: [{ path: 'id', op: 'eq', value: 'ITM-12' }],
    }
    const mounted = await mount(createElement(FilterPanel, { filter: idFilter, fields, onChange: vi.fn(), t }))
    const input = mounted.container.querySelector<HTMLInputElement>('input[aria-label="Value"]')
    expect(input?.value).toBe('#12')
    await mounted.unmount()
  })
})

describe('DisplayPanel', () => {
  it('shows seven view-type tabs and switches the active view mode', async () => {
    const onChange = vi.fn()
    const columns: readonly TableColumnModel[] = toAvailableTableColumns(TEST_ITEMS, TEST_CAPABILITIES)
    const state: MatterViewState = createDefaultViewState()
    const mounted = await mount(createElement(DisplayPanel, {
      state,
      columns,
      capabilities: TEST_CAPABILITIES,
      onChange,
      t,
    }))
    const tabs = Array.from(mounted.container.querySelectorAll('[data-display-tab]'))
    expect(tabs.map(tab => tab.getAttribute('data-display-tab')))
      .toEqual(['list', 'table', 'board', 'progress', 'calendar', 'card', 'map'])
    expect(tabs.map(tab => tab.textContent)).toEqual([
      en['view.list'],
      en['view.table'],
      en['view.board'],
      en['view.progress'],
      en['view.calendar'],
      en['view.card'],
      en['view.map'],
    ])
    expect(mounted.container.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(en['view.switch_label'])
    expect(tabs.every(tab => tab.querySelector('svg') !== null)).toBe(true)
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(tabs[2]?.getAttribute('aria-pressed')).toBe('false')
    await click(tabs[2])
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'board' }))
    await mounted.render(createElement(DisplayPanel, {
      state: { ...state, view: 'board' },
      columns,
      capabilities: TEST_CAPABILITIES,
      onChange,
      t,
    }))
    expect(mounted.container.querySelector('[data-display-tab="board"]')?.getAttribute('aria-pressed')).toBe('true')
    await mounted.unmount()
  })

  it('updates grouping, sorting including priority, empty groups, compact mode, list properties, and resets', async () => {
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
    expect(chips[0]?.tagName).toBe('BUTTON')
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
    expect(byText(document.body, '[role="menuitem"]', en['field.priority'])).not.toBeUndefined()
    await click(byText(document.body, '[role="menuitem"]', en['display.group_none']))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ groupBy: 'none' }))

    await click(mounted.container.querySelector('button[aria-label="Group by"]'))
    await click(byText(document.body, '[role="menuitem"]', en['field.priority']))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ groupBy: 'priority.level' }))

    await click(mounted.container.querySelector('button[aria-label="Sort by"]'))
    await click(byText(document.body, '[role="menuitem"]', 'Milestone · targetDate'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: { path: 'milestone.targetDate', dir: 'desc' },
    }))

    await click(mounted.container.querySelector('button[aria-label="Sort by"]'))
    await click(byText(document.body, '[role="menuitem"]', en['field.priority']))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: { path: 'priority.level', dir: 'desc' },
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
