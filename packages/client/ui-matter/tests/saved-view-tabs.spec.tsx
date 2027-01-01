// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { SavedViewTabs } from '../src/client/apply/views/SavedViewTabs.tsx'
import { createDefaultSavedView } from '../src/client/domain/index.ts'
import type { MatterSavedView } from '../src/client/contract/index.ts'
import { click, mount, pointerDown, pressKey, type } from './component-harness.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

function viewsFixture(): MatterSavedView[] {
  return [
    createDefaultSavedView(en['views.all']),
    { ...createDefaultSavedView('Mine'), id: 'view-1', name: 'Mine', builtin: undefined },
  ]
}

function renderTabs(overrides: Partial<Parameters<typeof SavedViewTabs>[0]> = {}) {
  const { views: overrideViews, ...rest } = overrides
  const views = overrideViews === undefined ? viewsFixture() : [...overrideViews]
  let next = 2
  const props = {
    activeId: 'view-1',
    onSelect: vi.fn(),
    onAdd: vi.fn(() => {
      const id = 'view-' + String(next)
      const name = 'View ' + String(next + 1)
      next += 1
      views.push({ ...createDefaultSavedView(name), id, name, builtin: undefined })
      return { id, name }
    }),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onSetDefault: vi.fn(),
    t,
    ...rest,
    views,
  }
  return { props, element: createElement(SavedViewTabs, props), views }
}

describe('SavedViewTabs', () => {
  it('renders tabs, marks the active/default view, selects tabs, and adds a view with inline rename', async () => {
    const { props, element } = renderTabs({ defaultViewId: 'view-1' })
    const mounted = await mount(element)
    const tabs = mounted.container.querySelectorAll<HTMLButtonElement>('[data-view-tab]')
    expect(Array.from(tabs).map(tab => tab.textContent)).toEqual([en['views.all'], 'Mine'])
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[1]?.getAttribute('data-view-default')).toBe('true')
    expect(mounted.container.querySelector('[data-view-default-dot]')).not.toBeNull()
    expect(mounted.container.querySelectorAll('[data-view-more]')).toHaveLength(1)
    await click(tabs[0])
    expect(props.onSelect).toHaveBeenCalledWith('all')

    await click(mounted.container.querySelector('[data-view-add]'))
    expect(props.onAdd).toHaveBeenCalledTimes(1)
    expect(mounted.container.querySelector('[data-view-rename-input="view-2"]')).not.toBeNull()
    const input = mounted.container.querySelector<HTMLInputElement>('[data-view-rename-input]')
    expect(input?.value).toBe('View 3')
    expect(document.activeElement).toBe(input)
    await type(input, '   ')
    await act(async () => { input?.blur() })
    expect(props.onRename).not.toHaveBeenCalled()
    expect(mounted.container.querySelector('[data-view-rename-input]')).toBeNull()

    await click(mounted.container.querySelector('[data-view-add]'))
    const second = mounted.container.querySelector<HTMLInputElement>('[data-view-rename-input="view-3"]') as HTMLInputElement
    await type(second, '  Renamed  ')
    await act(async () => { second.blur() })
    expect(props.onRename).toHaveBeenCalledWith('view-3', 'Renamed')
    await mounted.unmount()
  })

  it('renames with double click, Enter, Escape, and menu rename', async () => {
    const { props, element } = renderTabs()
    const mounted = await mount(element)
    const tab = mounted.container.querySelector<HTMLButtonElement>('[data-view-tab="view-1"]') as HTMLButtonElement
    await act(async () => {
      tab.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    let input = mounted.container.querySelector<HTMLInputElement>('[data-view-rename-input="view-1"]') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    await type(input, 'Draft')
    await pressKey(input, 'Enter')
    expect(props.onRename).toHaveBeenCalledWith('view-1', 'Draft')
    await mounted.render(createElement(SavedViewTabs, props))
    expect(document.activeElement).toBe(mounted.container.querySelector('[data-view-tab="view-1"]'))

    const tabAgain = mounted.container.querySelector<HTMLButtonElement>('[data-view-tab="view-1"]') as HTMLButtonElement
    await click(mounted.container.querySelector('[data-view-more="view-1"]'))
    await click(document.body.querySelector('[data-view-action="rename"]'))
    input = mounted.container.querySelector<HTMLInputElement>('[data-view-rename-input="view-1"]') as HTMLInputElement
    await type(input, 'Discard')
    await pressKey(input, 'Escape')
    expect(mounted.container.querySelector('[data-view-rename-input]')).toBeNull()
    expect(document.activeElement).toBe(mounted.container.querySelector('[data-view-tab="view-1"]'))
    await mounted.unmount()
  })

  it('opens the context menu by right click and keyboard, navigates items, sets default, and deletes', async () => {
    const { props, element } = renderTabs()
    const mounted = await mount(element)
    const tab = mounted.container.querySelector<HTMLButtonElement>('[data-view-tab="view-1"]') as HTMLButtonElement
    await act(async () => {
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    })
    let menu = document.body.querySelector<HTMLElement>('[role="menu"]') as HTMLElement
    expect(menu.getAttribute('aria-label')).toBe(en['views.menu_label'])
    expect(document.activeElement).toBe(menu.querySelector('[data-view-action="rename"]'))
    await pressKey(document.activeElement as HTMLElement, 'ArrowDown')
    expect(document.activeElement?.getAttribute('data-view-action')).toBe('default')
    await pressKey(document.activeElement as HTMLElement, 'ArrowDown')
    expect(document.activeElement?.getAttribute('data-view-action')).toBe('delete')
    await pressKey(document.activeElement as HTMLElement, 'ArrowDown')
    expect(document.activeElement?.getAttribute('data-view-action')).toBe('rename')
    await pressKey(document.activeElement as HTMLElement, 'End')
    expect(document.activeElement?.getAttribute('data-view-action')).toBe('delete')
    await pressKey(document.activeElement as HTMLElement, 'Home')
    await pressKey(document.activeElement as HTMLElement, 'ArrowUp')
    expect(document.activeElement?.getAttribute('data-view-action')).toBe('delete')
    await pressKey(document.activeElement as HTMLElement, 'Home')
    await pressKey(document.activeElement as HTMLElement, 'ArrowDown')
    await pressKey(document.activeElement as HTMLElement, ' ')
    expect(props.onSetDefault).toHaveBeenCalledWith('view-1')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(tab)

    await pressKey(tab, 'ContextMenu')
    menu = document.body.querySelector('[role="menu"]') as HTMLElement
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(mounted.container.querySelector('[data-view-rename-input="view-1"]')).not.toBeNull()
    await pressKey(mounted.container.querySelector('[data-view-rename-input="view-1"]') as HTMLElement, 'Escape')

    const tabAfter = mounted.container.querySelector<HTMLButtonElement>('[data-view-tab="view-1"]') as HTMLButtonElement
    await act(async () => {
      tabAfter.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }))
    })
    menu = document.body.querySelector('[role="menu"]') as HTMLElement
    await pressKey(menu, 'ArrowDown')
    await pressKey(menu, 'ArrowDown')
    await pressKey(document.activeElement as HTMLElement, 'Enter')
    expect(props.onDelete).toHaveBeenCalledWith('view-1')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    await mounted.unmount()

    const builtin = renderTabs({ activeId: 'all', defaultViewId: 'all' })
    const mountedBuiltin = await mount(builtin.element)
    await click(mountedBuiltin.container.querySelector('[data-view-more="all"]'))
    const builtinMenu = document.body.querySelector<HTMLElement>('[role="menu"]') as HTMLElement
    const deleteItem = builtinMenu.querySelector('[data-view-action="delete"]') as HTMLButtonElement
    expect(deleteItem.getAttribute('aria-disabled')).toBe('true')
    await click(deleteItem)
    expect(builtin.props.onDelete).not.toHaveBeenCalled()
    const defaultItem = builtinMenu.querySelector('[data-view-action="default"]') as HTMLButtonElement
    expect(defaultItem.textContent).toBe(en['views.default_badge'])
    await click(defaultItem)
    expect(builtin.props.onSetDefault).not.toHaveBeenCalled()
    await pressKey(document.body, 'Escape')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(mountedBuiltin.container.querySelector('[data-view-more="all"]'))
    await mountedBuiltin.unmount()
  })

  it('closes the more menu on toggle, outside pointerdown, Escape, and arrow keys on tabs', async () => {
    const { props, element } = renderTabs()
    const mounted = await mount(element)
    const more = mounted.container.querySelector<HTMLButtonElement>('[data-view-more="view-1"]') as HTMLButtonElement
    await click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    await click(more)
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(more)

    await click(more)
    await pointerDown(document.body)
    expect(document.body.querySelector('[role="menu"]')).toBeNull()

    await click(more)
    await pressKey(document.body, 'Escape')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()

    const allTab = mounted.container.querySelector<HTMLButtonElement>('[data-view-tab="all"]') as HTMLButtonElement
    allTab.focus()
    await pressKey(allTab, 'ArrowLeft')
    expect(props.onSelect).toHaveBeenCalledWith('view-1')
    await pressKey(allTab, 'ArrowRight')
    expect(props.onSelect).toHaveBeenCalledWith('view-1')
    await pressKey(allTab, 'Home')
    expect(props.onSelect).toHaveBeenCalledWith('all')
    await pressKey(allTab, 'End')
    expect(props.onSelect).toHaveBeenCalledWith('view-1')
    await pressKey(allTab, 'Escape')
    await mounted.unmount()
  })
})
