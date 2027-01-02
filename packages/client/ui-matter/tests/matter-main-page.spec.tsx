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
  it('renders the header with intro, saved view tabs, toolbar, and loading skeleton', () => {
    const html = renderToStaticMarkup(createElement(MatterMainPage, { t: createTranslator() }))
    expect(html).toContain(en['panel.title'])
    expect(html).toContain(en['panel.description'])
    expect(html).toContain(en['toolbar.create'])
    expect(html).toContain('data-matter-toolbar')
    expect(html).toContain('data-matter-state="loading"')
    expect(html).toContain(en['views.all'])
    expect(html).toContain('data-view-tabs')
    expect(html).not.toContain('data-display-tab="list"')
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

    await click(container.querySelector('button[aria-label="Display"]'))
    await click(document.body.querySelector('[data-display-tab="table"]'))
    expect(container.querySelector('[data-matter-view="table"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(4)

    await click(document.body.querySelector('[data-display-tab="board"]'))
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
    await click(mounted.container.querySelector('button[aria-label="Display"]'))
    await click(document.body.querySelector('[data-display-tab="board"]'))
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
    await click(mounted.container.querySelector('button[aria-label="Display"]'))
    await click(document.body.querySelector('[data-display-tab="table"]'))
    await pressKey(document, 'Escape')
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
    await click(dialog?.querySelector('[data-filter-add]'))
    expect(dialog?.querySelectorAll('button[aria-label="Remove condition"]')).toHaveLength(0)
    await click(dialog?.querySelector('[data-filter-field="title"]'))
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
    await click(mounted.container.querySelector('button[aria-label="Display"]'))
    await click(document.body.querySelector('[data-display-tab="table"]'))
    const dialog = document.body.querySelector('[role="dialog"]')
    await click(byText(dialog, 'button', 'Acceptance · criteria'))
    await pressKey(document, 'Escape')
    expect(mounted.container.querySelector('[data-matter-column="acceptance.criteria"]')).not.toBeNull()
    expect(mounted.container.querySelector('[data-matter-column="phase.name"]')).toBeNull()
    await mounted.unmount()
  })

  it('switches across all seven views from the display panel over the same items', async () => {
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
    expect(container.querySelector('[data-view-tabs]')?.textContent).toContain(en['views.all'])
    expect(listSpy).toHaveBeenCalledTimes(1)
    const switchTo = async (kind: string): Promise<void> => {
      await click(container.querySelector('button[aria-label="Display"]'))
      const tabs = Array.from(document.body.querySelectorAll('[data-display-tab]'))
      expect(tabs.map(tab => tab.getAttribute('data-display-tab')))
        .toEqual(['list', 'table', 'board', 'progress', 'calendar', 'card', 'map'])
      await click(document.body.querySelector('[data-display-tab="' + kind + '"]'))
      await pressKey(document, 'Escape')
    }

    await switchTo('progress')
    expect(container.querySelector('[data-matter-view="progress"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-progress-row]').length).toBeGreaterThan(0)
    const progressBefore = container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width')
    await click(container.querySelector('[data-progress-control="zoom-out"]'))
    const progressZoomed = container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width')
    expect(progressZoomed).not.toBe(progressBefore)
    await click(container.querySelector('[data-progress-row="ITM-10"] [data-progress-head]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-10')

    await switchTo('calendar')
    expect(container.querySelector('[data-matter-view="calendar"]')).not.toBeNull()
    const monthBefore = container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')
    await click(container.querySelector('[data-calendar-control="next"]'))
    const monthAfter = container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')
    expect(monthAfter).not.toBe(monthBefore)

    await switchTo('card')
    expect(container.querySelector('[data-matter-view="card"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-matter-card]')).toHaveLength(13)

    await switchTo('map')
    expect(container.querySelector('[data-matter-view="map"]')).not.toBeNull()
    expect(container.querySelector('[data-map-point="ITM-15"]')).not.toBeNull()
    const mapZoomBefore = container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')
    await click(container.querySelector('[data-map-control="zoom-out"]'))
    const mapZoomAfter = container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')
    expect(mapZoomAfter).not.toBe(mapZoomBefore)

    await switchTo('list')
    expect(container.querySelector('[data-matter-view="list"]')).not.toBeNull()
    await switchTo('progress')
    expect(container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width')).toBe(progressZoomed)
    await switchTo('calendar')
    expect(container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')).toBe(monthAfter)
    await switchTo('map')
    expect(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')).toBe(mapZoomAfter)

    expect(listSpy).toHaveBeenCalledTimes(1)
    await mounted.unmount()
  })

  it('creates, renames, configures, sets default, switches, deletes, and persists saved views', async () => {
    const storage = memoryStorage()
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage,
      t: createTranslator(),
    }))
    await flush()
    const { container } = mounted
    const tabs = (): HTMLButtonElement[] =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('[data-view-tab]'))
    expect(tabs().map(tab => tab.textContent)).toEqual([en['views.all']])
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true')

    await click(container.querySelector('[data-view-add]'))
    const rename = container.querySelector<HTMLInputElement>('[data-view-rename-input="view-1"]')
    expect(rename).not.toBeNull()
    expect(container.querySelectorAll('[data-view-tab]')).toHaveLength(1)
    expect(document.activeElement).toBe(rename)
    expect(rename?.value).toBe('View 2')
    await type(rename, 'My view')
    await pressKey(rename as HTMLElement, 'Enter')
    expect(tabs().map(tab => tab.textContent)).toEqual([en['views.all'], 'My view'])
    expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true')

    // Saved views own independent display configuration.
    await click(container.querySelector('button[aria-label="Display"]'))
    await click(document.body.querySelector('button[aria-label="Compact mode"]'))
    await pressKey(document, 'Escape')
    expect(container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('compact')
    await click(tabs()[0])
    expect(container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('normal')
    await click(tabs()[1])
    expect(container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('compact')

    // Context menu: rename (Escape cancels), set as default, delete protection.
    const menu = async (): Promise<HTMLElement> => {
      await click(container.querySelector('[data-view-more="view-1"]'))
      const surface = document.body.querySelector<HTMLElement>('[role="menu"]')
      if (surface === null) throw new Error('view menu missing')
      return surface
    }
    let surface = await menu()
    expect(Array.from(surface.querySelectorAll('[role="menuitem"]')).map(item => item.textContent))
      .toEqual([en['views.rename'], en['views.set_default'], en['views.delete']])
    await click(surface.querySelector('[data-view-action="rename"]'))
    const editAgain = container.querySelector<HTMLInputElement>('[data-view-rename-input="view-1"]')
    expect(document.activeElement).toBe(editAgain)
    await type(editAgain, 'Should cancel')
    await pressKey(editAgain as HTMLElement, 'Escape')
    expect(tabs()[1]?.textContent).toBe('My view')
    expect(document.activeElement).toBe(tabs()[1])

    surface = await menu()
    await click(surface.querySelector('[data-view-action="default"]'))
    expect(tabs()[1]?.getAttribute('data-view-default')).toBe('true')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(container.querySelector('[data-view-more="view-1"]'))

    surface = await menu()
    expect(surface.querySelector('[data-view-action="default"]')?.getAttribute('aria-disabled')).toBe('true')
    await click(surface.querySelector('[data-view-action="default"]'))
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()

    // Builtin view cannot be deleted.
    await click(tabs()[0])
    await click(container.querySelector('[data-view-more="all"]'))
    const builtinMenu = document.body.querySelector<HTMLElement>('[role="menu"]') as HTMLElement
    const builtinDelete = builtinMenu.querySelector('[data-view-action="delete"]')
    expect(builtinDelete?.getAttribute('aria-disabled')).toBe('true')
    await click(builtinDelete)
    expect(tabs()).toHaveLength(2)
    await pressKey(document, 'Escape')

    await mounted.unmount()
    const reloaded = await mount(createElement(MatterMainPage, {
      client: makeClient(),
      storage,
      t: createTranslator(),
    }))
    await flush()
    const reloadedTabs = Array.from(reloaded.container.querySelectorAll<HTMLButtonElement>('[data-view-tab]'))
    expect(reloadedTabs.map(tab => tab.textContent)).toEqual([en['views.all'], 'My view'])
    expect(reloadedTabs[1]?.getAttribute('aria-selected')).toBe('true')
    expect(reloaded.container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('compact')

    await click(reloaded.container.querySelector('[data-view-more="view-1"]'))
    const deleteMenu = document.body.querySelector<HTMLElement>('[role="menu"]') as HTMLElement
    await click(deleteMenu.querySelector('[data-view-action="delete"]'))
    expect(Array.from(reloaded.container.querySelectorAll('[data-view-tab]')).map(tab => tab.textContent))
      .toEqual([en['views.all']])
    expect(reloaded.container.querySelector('[data-view-tab="all"]')?.getAttribute('aria-selected')).toBe('true')
    await reloaded.unmount()
  })

  it('moves across saved view tabs with arrow, Home, and End keys', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: memoryStorage(),
      t: createTranslator(),
    }))
    await flush()
    const { container } = mounted
    await click(container.querySelector('[data-view-add]'))
    const input = container.querySelector<HTMLInputElement>('[data-view-rename-input="view-1"]') as HTMLInputElement
    await pressKey(input, 'Enter')
    const allTab = container.querySelector('[data-view-tab="all"]') as HTMLElement
    allTab.focus()
    await pressKey(allTab, 'ArrowRight')
    expect(container.querySelector('[data-view-tab="view-1"]')?.getAttribute('aria-selected')).toBe('true')
    await pressKey(container.querySelector('[data-view-tab="view-1"]') as HTMLElement, 'Home')
    expect(container.querySelector('[data-view-tab="all"]')?.getAttribute('aria-selected')).toBe('true')
    await pressKey(container.querySelector('[data-view-tab="all"]') as HTMLElement, 'End')
    expect(container.querySelector('[data-view-tab="view-1"]')?.getAttribute('aria-selected')).toBe('true')
    await pressKey(container.querySelector('[data-view-tab="view-1"]') as HTMLElement, 'ArrowLeft')
    expect(container.querySelector('[data-view-tab="all"]')?.getAttribute('aria-selected')).toBe('true')
    await pressKey(container.querySelector('[data-view-tab="all"]') as HTMLElement, 'ArrowRight')
    await mounted.unmount()
  })
})
