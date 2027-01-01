// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { MatterMainPage } from '../src/client/apply/views/MatterMainPage.tsx'
import { createMockItemClient } from '../src/client/domain/index.ts'
import {
  byText,
  click,
  flush,
  memoryStorage,
  mount,
  pointerDown,
  pressKey,
  type,
} from './component-harness.tsx'
import {
  TEST_CAPABILITIES,
  TEST_ITEMS,
  TEST_M3B_CAPABILITIES,
  TEST_M3B_ITEMS,
} from './fixtures.tsx'

vi.mock('../src/client/apply/views/BlockNoteSurface.tsx', async () => {
  const { MockBlockNoteSurface } = await import('./blocknote-mock.tsx')
  return { BlockNoteSurface: MockBlockNoteSurface }
})

afterEach(() => {
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
})

function makeClient(items = TEST_ITEMS) {
  return createMockItemClient({ items, capabilities: TEST_CAPABILITIES })
}

describe('MatterMainPage', () => {
  it('renders the header, toolbar, and loading skeleton before data arrives', () => {
    const html = renderToStaticMarkup(createElement(MatterMainPage, { t: createTranslator() }))
    expect(html).toContain(en['panel.title'])
    expect(html).toContain(en['toolbar.create'])
    expect(html).toContain('data-matter-toolbar')
    expect(html).toContain('data-matter-state="loading"')
    expect(html).toContain(en['view.list'])
    expect(html).toContain(en['view.table'])
    expect(html).toContain(en['view.board'])
  })

  it('loads items and switches list, table, and board without refetching', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    const { container } = mounted
    expect(container.querySelector('[data-matter-view="list"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(4)
    expect(container.querySelector('[data-matter-toolbar] button[aria-label="Display"]')).not.toBeNull()
    expect(container.querySelector('[data-matter-toolbar]')?.textContent).not.toContain('4 items')
    expect(container.querySelector('[data-matter-group="todo"] [data-group-count]')?.textContent).toBe('1')
    const listCount = listSpy.mock.calls.length
    expect(listCount).toBe(1)

    await click(byText(container, '[role="tab"]', en['view.table']))
    expect(container.querySelector('[data-matter-view="table"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(4)

    await click(byText(container, '[role="tab"]', en['view.board']))
    expect(container.querySelector('[data-matter-view="board"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-card]')).toHaveLength(4)

    expect(listSpy).toHaveBeenCalledTimes(listCount)
    await mounted.unmount()
  })

  it('renders seven status board columns, an empty column hint, and opens cards', async () => {
    const client = makeClient()
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
      onOpenItem,
    }))
    await flush()
    await click(byText(mounted.container, '[role="tab"]', en['view.board']))
    const columns = Array.from(mounted.container.querySelectorAll('[data-matter-column]'))
    expect(columns.map(column => column.getAttribute('data-matter-column')))
      .toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'])
    expect(columns[1]?.querySelector('[data-matter-card="ITM-10"]')).not.toBeNull()
    expect(columns[0]?.textContent).toContain(en['board.empty_column'])

    await click(mounted.container.querySelector('[data-matter-card="ITM-12"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-12')
    await mounted.unmount()
  })

  it('opens the document detail inside the main panel and returns to the list', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    await click(mounted.container.querySelector('[data-matter-row="ITM-12"]'))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-matter-main]')).toBeNull()
    expect(mounted.container.querySelector('[data-matter-detail="document"]')).not.toBeNull()
    expect(mounted.container.querySelector('[data-matter-item="ITM-12"]')).not.toBeNull()
    expect(window.location.search).toContain('item=ITM-12')
    await click(mounted.container.querySelector('button[aria-label="Back to list"]'))
    await flush()
    expect(mounted.container.querySelector('[data-matter-main="items"]')).not.toBeNull()
    expect(window.location.search).not.toContain('item=')
    await mounted.unmount()
  })

  it('pushes table header sorting down through the list query', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    await click(byText(mounted.container, '[role="tab"]', en['view.table']))
    const sortButton = mounted.container.querySelector('button[aria-label="Sort by Title"]')
    expect(sortButton).not.toBeNull()
    const callsBefore = listSpy.mock.calls.length
    await click(sortButton)
    await flush()
    expect(listSpy.mock.calls.length).toBe(callsBefore + 1)
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      orderBy: [{ path: 'title', dir: 'asc' }],
    }))
    expect(mounted.container.querySelector('[data-matter-column="title"]')?.getAttribute('aria-sort'))
      .toBe('ascending')
    await mounted.unmount()
  })

  it('shows the error state and recovers on Retry', async () => {
    const client = makeClient()
    const originalList = client.list.bind(client)
    let failed = false
    vi.spyOn(client, 'list').mockImplementation(async (query) => {
      if (!failed) {
        failed = true
        throw new Error('boom')
      }
      return originalList(query)
    })
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    expect(mounted.container.querySelector('[data-matter-state="error"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['state.error_title'])
    await click(byText(mounted.container, 'button', en['state.retry']))
    await flush()
    expect(mounted.container.querySelector('[data-matter-state="error"]')).toBeNull()
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(4)
    await mounted.unmount()
  })

  it('shows the empty state and creates an item from the dialog', async () => {
    const client = makeClient([])
    const createSpy = vi.spyOn(client, 'create')
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    expect(mounted.container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['state.empty_title'])
    await click(byText(mounted.container, 'button', en['toolbar.create']))
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const input = dialog?.querySelector('input[aria-label="Title"]') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    await type(input, 'New A')
    await click(byText(dialog, 'button', en['list.create_submit']))
    await flush()
    await flush()
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
      title: 'New A',
      status: 'todo',
      actor: 'user:local',
      requestId: expect.any(String),
    }))
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(1)
    expect(mounted.container.querySelector('[data-matter-row]')?.getAttribute('data-selected')).toBe('true')
    await mounted.unmount()
  })

  it('filters by search client-side and clears the filtered empty state', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    const callsBefore = listSpy.mock.calls.length
    await click(mounted.container.querySelector('button[aria-label="Search items"]'))
    await flush()
    await type(mounted.container.querySelector('[data-search-field] input'), 'zzzz')
    expect(mounted.container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(en['state.empty_filtered_title'])
    expect(listSpy).toHaveBeenCalledTimes(callsBefore)
    await click(byText(mounted.container, 'button', en['state.clear_filter']))
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(4)
    expect((mounted.container.querySelector('[data-search-field] input') as HTMLInputElement).value).toBe('')
    await mounted.unmount()
  })

  it('opens the filter popover, adds a condition, filters rows, and closes on Escape', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    const trigger = mounted.container.querySelector('button[aria-label="Filter"]')
    await click(trigger)
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.querySelector('[data-matter-panel="filter"]')).not.toBeNull()
    await click(byText(dialog, 'button', en['filter.add']))
    expect(dialog?.querySelectorAll('button[aria-label="Remove condition"]')).toHaveLength(1)
    expect(mounted.container.querySelector('button[aria-label="Filter · 1"]')).not.toBeNull()
    const valueInput = dialog?.querySelector('input[aria-label="Value"]') as HTMLInputElement | null
    await type(valueInput, 'SSE')
    await flush()
    expect(mounted.container.querySelectorAll('[data-matter-row]')).toHaveLength(1)
    expect(mounted.container.querySelector('[data-matter-row]')?.getAttribute('data-matter-row')).toBe('ITM-12')
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    await mounted.unmount()
  })

  it('opens the display popover, groups, toggles compact, resets, and closes outside', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    await click(mounted.container.querySelector('button[aria-label="Display"]'))
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.querySelector('[data-matter-panel="display"]')).not.toBeNull()

    await click(dialog?.querySelector('button[aria-label="Group by"]'))
    await click(byText(document.body, '[role="menuitem"]', en['display.group_none']))
    expect(mounted.container.querySelector('[data-matter-group]')).toBeNull()

    await click(dialog?.querySelector('button[aria-label="Compact mode"]'))
    expect(mounted.container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('compact')

    await click(byText(dialog, 'button', en['display.reset']))
    expect(mounted.container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('normal')
    expect(mounted.container.querySelector('[data-matter-group="todo"]')).not.toBeNull()

    await pointerDown(document.body)
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    await mounted.unmount()
  })

  it('shows capability property columns selected in the display panel', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    await click(byText(mounted.container, '[role="tab"]', en['view.table']))
    await click(mounted.container.querySelector('button[aria-label="Display"]'))
    const dialog = document.body.querySelector('[role="dialog"]')
    await click(byText(dialog, 'button', 'Acceptance · criteria'))
    await pressKey(document, 'Escape')
    expect(mounted.container.querySelector('[data-matter-column="acceptance.criteria"]')).not.toBeNull()
    expect(mounted.container.querySelector('[data-matter-column="phase.name"]')).toBeNull()
    await mounted.unmount()
  })

  it('switches across all seven views over the same items and keeps session view state', async () => {
    const client = createMockItemClient({ items: TEST_M3B_ITEMS, capabilities: TEST_M3B_CAPABILITIES })
    const listSpy = vi.spyOn(client, 'list')
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
      onOpenItem,
    }))
    await flush()
    const { container } = mounted
    const tabs = Array.from(container.querySelectorAll('[role="tab"]'))
    expect(tabs.map(tab => tab.textContent)).toEqual([
      en['view.list'],
      en['view.table'],
      en['view.board'],
      en['view.progress'],
      en['view.calendar'],
      en['view.card'],
      en['view.map'],
    ])
    expect(listSpy).toHaveBeenCalledTimes(1)

    await click(byText(container, '[role="tab"]', en['view.progress']))
    expect(container.querySelector('[data-matter-view="progress"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-progress-row]').length).toBeGreaterThan(0)
    const progressBefore = container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width')
    await click(container.querySelector('[data-progress-control="zoom-out"]'))
    const progressZoomed = container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width')
    expect(progressZoomed).not.toBe(progressBefore)
    await click(container.querySelector('[data-progress-row="ITM-10"] button'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-10')

    await click(byText(container, '[role="tab"]', en['view.calendar']))
    expect(container.querySelector('[data-matter-view="calendar"]')).not.toBeNull()
    const monthBefore = container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')
    await click(container.querySelector('[data-calendar-control="next"]'))
    const monthAfter = container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')
    expect(monthAfter).not.toBe(monthBefore)

    await click(byText(container, '[role="tab"]', en['view.card']))
    expect(container.querySelector('[data-matter-view="card"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-card]')).toHaveLength(13)

    await click(byText(container, '[role="tab"]', en['view.map']))
    expect(container.querySelector('[data-matter-view="map"]')).not.toBeNull()
    expect(container.querySelector('[data-map-point="ITM-15"]')).not.toBeNull()
    const mapZoomBefore = container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')
    await click(container.querySelector('[data-map-control="zoom-out"]'))
    const mapZoomAfter = container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')
    expect(mapZoomAfter).not.toBe(mapZoomBefore)

    await click(byText(container, '[role="tab"]', en['view.list']))
    expect(container.querySelector('[data-matter-view="list"]')).not.toBeNull()
    await click(byText(container, '[role="tab"]', en['view.progress']))
    expect(container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width')).toBe(progressZoomed)
    await click(byText(container, '[role="tab"]', en['view.calendar']))
    expect(container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')).toBe(monthAfter)
    await click(byText(container, '[role="tab"]', en['view.map']))
    expect(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')).toBe(mapZoomAfter)

    expect(listSpy).toHaveBeenCalledTimes(1)
    await mounted.unmount()
  })

  it('moves across view tabs with arrow, Home, and End keys', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    const { container } = mounted
    const listTab = container.querySelector('#matter-view-list') as HTMLElement
    listTab.focus()
    await pressKey(listTab, 'ArrowRight')
    expect(container.querySelector('[data-matter-view="table"]')).not.toBeNull()
    expect(container.querySelector('#matter-view-table')?.getAttribute('aria-selected')).toBe('true')
    await pressKey(container.querySelector('#matter-view-table') as HTMLElement, 'End')
    expect(container.querySelector('[data-matter-view="map"]')).not.toBeNull()
    await pressKey(container.querySelector('#matter-view-map') as HTMLElement, 'Home')
    expect(container.querySelector('[data-matter-view="list"]')).not.toBeNull()
    await pressKey(container.querySelector('#matter-view-list') as HTMLElement, 'ArrowLeft')
    expect(container.querySelector('[data-matter-view="map"]')).not.toBeNull()
    await mounted.unmount()
  })

})
