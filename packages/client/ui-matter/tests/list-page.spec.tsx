// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { MatterMainPage } from '../src/client/apply/views/MatterMainPage.tsx'
import { createMockItemClient, RemoteClientError } from '../src/client/domain/index.ts'
import type { Item, ItemClient, ItemStatus } from '../src/client/contract/index.ts'
import {
  byText,
  click,
  flush,
  mount,
  pointerDown,
  pressKey,
  type,
  type Mounted,
} from './component-harness.tsx'
import { LIST_CAPABILITIES, LIST_ITEMS } from './list-fixtures.ts'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
}

afterEach(() => {
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
})

const t = createTranslator()

interface TrackedStorage {
  readonly storage: { getItem(key: string): string | null; setItem(key: string, value: string): void }
  readonly values: Map<string, string>
}

function trackedStorage(initial: Record<string, string> = {}): TrackedStorage {
  const values = new Map<string, string>(Object.entries(initial))
  return {
    values,
    storage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value)
      },
    },
  }
}

function storedView(storage: TrackedStorage): Record<string, unknown> {
  const raw = storage.values.get('matter.views.v1')
  if (raw === undefined) return {}
  const store = JSON.parse(raw) as { views: Record<string, unknown>[]; activeId: string }
  return store.views.find(view => view.id === store.activeId) ?? {}
}

function storedStore(storage: TrackedStorage): { views: Record<string, unknown>[]; activeId: string; defaultViewId?: string } {
  const raw = storage.values.get('matter.views.v1')
  return raw === undefined ? { views: [], activeId: 'all' } : JSON.parse(raw) as { views: Record<string, unknown>[]; activeId: string; defaultViewId?: string }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function mountPage(options: {
  client?: ItemClient
  storage?: TrackedStorage
  onOpenItem?: (id: string) => void
} = {}): Promise<{
  client: ItemClient
  storage: TrackedStorage
  onOpenItem: ReturnType<typeof vi.fn>
  mounted: Mounted
  container: HTMLDivElement
}> {
  const client = options.client ?? createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
  const storage = options.storage ?? trackedStorage()
  const onOpenItem = vi.fn((id: string) => { options.onOpenItem?.(id) })
  const mounted = await mount(createElement(MatterMainPage, {
    client,
    storage: storage.storage,
    t,
    onOpenItem,
  }))
  await flush()
  return { client, storage, onOpenItem, mounted, container: mounted.container }
}

function row(container: ParentNode, id: string): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-matter-row="' + id + '"]')
}

function statusButton(container: ParentNode, id: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>('[data-status-button="' + id + '"]')
}

function groupHead(container: ParentNode, key: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>('[data-matter-group="' + key + '"] button')
}

async function doubleClick(element: Element | null | undefined): Promise<void> {
  if (element === null || element === undefined) throw new Error('double click target missing')
  await act(async () => {
    element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
  })
}

async function fireBlur(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.blur()
  })
}

async function openDisplay(container: ParentNode): Promise<HTMLElement> {
  await click(container.querySelector('button[aria-label="Display"]'))
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
  if (dialog === null) throw new Error('display dialog missing')
  return dialog
}

async function openFilter(container: ParentNode): Promise<HTMLElement> {
  await click(container.querySelector('button[aria-label="Filter"], button[aria-label^="Filter ·"]'))
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
  if (dialog === null) throw new Error('filter dialog missing')
  return dialog
}

async function chooseFromMenu(trigger: Element | null | undefined, label: string): Promise<void> {
  await click(trigger)
  await click(byText(document.body, '[role="menuitem"]', label))
}

function titleOf(container: ParentNode, id: string): string | null {
  return container.querySelector('[data-matter-row="' + id + '"]')?.textContent ?? null
}

function groupKeys(container: ParentNode): string[] {
  return Array.from(container.querySelectorAll('[data-matter-group]'))
    .map(element => element.getAttribute('data-matter-group') ?? '')
}

describe('list page grouping and persistence', () => {
  it('renders seven status groups in vocabulary order, row metadata, and accessible controls', async () => {
    const { container, mounted } = await mountPage()
    expect(groupKeys(container)).toEqual([
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      'done',
      'canceled',
      'duplicate',
    ])
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    expect(container.querySelector('[data-matter-group="todo"] [data-group-count]')?.textContent).toBe('2')
    expect(container.querySelector('[data-matter-group="in_progress"]')?.textContent).toContain(en['status.in_progress'])

    const parentText = titleOf(container, 'ITM-1') ?? ''
    expect(parentText).toContain('#1')
    expect(parentText).not.toContain('ITM-1')
    expect(parentText).toContain('接入远程契约的 SSE 重放')
    expect(parentText).toContain('BOT-1')
    expect(parentText).toContain('01-02 – 01-08')
    expect(parentText).toContain('1/2')
    const updated = container.querySelector('[data-matter-row="ITM-1"] [data-row-property="updatedAt"]')
    expect(updated?.textContent).toBe('01-04')
    expect(updated?.getAttribute('title')).toBe(en['list.updated_at'].replace('{date}', '01-04'))
    expect(updated?.getAttribute('aria-label')).toBe(en['list.updated_at'].replace('{date}', '01-04'))
    expect(container.querySelector('[data-matter-row="ITM-1"] [data-row-property="createdAt"]')).toBeNull()
    expect(parentText).not.toContain(en['list.created_at'].replace('{date}', '01-03'))
    expect(container.querySelector('[data-matter-row="ITM-1"] [data-row-property="assignee"]')?.textContent).toBe('BOT-1')

    const childText = titleOf(container, 'ITM-3') ?? ''
    expect(childText).toContain('01-05')
    expect(childText).not.toContain(' – ')
    expect(titleOf(container, 'ITM-4') ?? '').toContain('01-09')
    expect(container.querySelector('[data-matter-row="ITM-6"]')?.textContent).toContain('#6旧方案01-02')

    const button = statusButton(container, 'ITM-1')
    expect(button?.getAttribute('aria-label')).toBe('Change status: In progress')
    expect(button?.getAttribute('title')).toBe('Change status: In progress')
    expect(button?.getAttribute('aria-haspopup')).toBe('menu')
    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(button?.querySelector('svg')).not.toBeNull()
    expect(container.querySelector('input[type="checkbox"]')).toBeNull()
    expect(container.querySelector('[data-matter-row][draggable="true"]')).toBeNull()
    await mounted.unmount()
  })

  it('shows empty groups when enabled and persists collapse keys under namespaced groupBy', async () => {
    const client = createMockItemClient({
      items: LIST_ITEMS.filter(item => item.id === 'ITM-1'),
      capabilities: LIST_CAPABILITIES,
    })
    const storage = trackedStorage()
    const { container, mounted } = await mountPage({ client, storage })
    expect(groupKeys(container)).toEqual(['in_progress'])

    const display = await openDisplay(container)
    await click(display.querySelector('button[aria-label="Show empty groups"]'))
    expect(groupKeys(container)).toEqual([
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      'done',
      'canceled',
      'duplicate',
    ])
    expect(container.querySelector('[data-matter-group="todo"] [data-group-count]')?.textContent).toBe('0')
    await pressKey(document, 'Escape')

    await click(groupHead(container, 'in_progress'))
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(0)
    expect(groupHead(container, 'in_progress')?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-matter-group="in_progress"] [data-group-count]')?.textContent).toBe('1')
    expect(storedView(storage).collapsedGroups).toEqual(['status:in_progress'])

    const displayAgain = await openDisplay(container)
    await chooseFromMenu(displayAgain.querySelector('button[aria-label="Group by"]'), en['display.group_none'])
    expect(container.querySelector('[data-matter-group]')).toBeNull()
    const displayNone = document.body.querySelector<HTMLElement>('[data-matter-panel="display"]')
    await chooseFromMenu(
      displayNone?.querySelector('button[aria-label="Group by"]'),
      'Assignment · assignee',
    )
    expect(groupKeys(container)).toEqual(['BOT-1'])
    await pressKey(document, 'Escape')

    const displayForCap = await openDisplay(container)
    await chooseFromMenu(
      displayForCap.querySelector('button[aria-label="Group by"]'),
      'Assignment · assignee',
    )
    expect(groupKeys(container)).toEqual(['BOT-1'])
    await pressKey(document, 'Escape')
    await click(groupHead(container, 'BOT-1'))
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(0)
    expect(storedView(storage).collapsedGroups).toEqual(['status:in_progress', 'assignment.assignee:BOT-1'])

    const displayBack = await openDisplay(container)
    await chooseFromMenu(displayBack.querySelector('button[aria-label="Group by"]'), en['field.status'])
    expect(groupKeys(container)).toContain('in_progress')
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(0)
    expect(groupHead(container, 'in_progress')?.getAttribute('aria-expanded')).toBe('false')
    await click(byText(document.body, 'button', en['display.reset']))
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(1)
    expect(groupKeys(container)).toEqual(['in_progress'])
    expect(storedView(storage).collapsedGroups).toEqual([])
    expect(storedView(storage).showEmptyGroups).toBe(false)
    await mounted.unmount()

    const persisted = storedStore(storage)
    const storageReload = trackedStorage({
      'matter.views.v1': JSON.stringify({
        ...persisted,
        views: persisted.views.map(view => (view.id === persisted.activeId
          ? { ...view, showEmptyGroups: true, collapsedGroups: ['status:in_progress'] }
          : view)),
      }),
    })
    const second = await mountPage({
      client: createMockItemClient({
        items: LIST_ITEMS.filter(item => item.id === 'ITM-1'),
        capabilities: LIST_CAPABILITIES,
      }),
      storage: storageReload,
    })
    expect(groupHead(second.container, 'in_progress')?.getAttribute('aria-expanded')).toBe('false')
    expect(second.container.querySelectorAll('[data-matter-row]')).toHaveLength(0)
    expect(groupKeys(second.container)).toHaveLength(7)
    await second.mounted.unmount()
  })

  it('opens the create dialog preselected from a status group add button', async () => {
    const { client, container, mounted } = await mountPage()
    const createSpy = vi.spyOn(client, 'create')
    const addButton = container.querySelector('[data-matter-group="backlog"] button[aria-label="New item in Backlog"]')
    expect(addButton).not.toBeNull()
    expect(container.querySelector('[data-matter-group="todo"] button[aria-label^="New item in"]')).not.toBeNull()
    await click(addButton)
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog?.querySelector('button[aria-label="Status"]')?.textContent).toContain(en['status.backlog'])
    await type(dialog?.querySelector<HTMLInputElement>('input[aria-label="Title"]') ?? null, '新待排期条目')
    await click(byText(dialog, 'button', en['list.create_submit']))
    await flush()
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
      title: '新待排期条目',
      status: 'backlog',
    }))
    await mounted.unmount()
  })
})

describe('inline status editing', () => {
  it('lists current and legal targets in vocabulary order and saves keyboard selection', async () => {
    const { client, container, mounted } = await mountPage()
    const updateSpy = vi.spyOn(client, 'update')
    const button = statusButton(container, 'ITM-3')
    await click(button)
    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')
    expect(menu?.getAttribute('aria-label')).toBe(en['list.status_menu_label'])
    const items = Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
    expect(items.map(item => item.getAttribute('data-status-target')))
      .toEqual(['todo', 'backlog', 'in_progress', 'canceled', 'duplicate'])
    expect(items[0]?.getAttribute('aria-checked')).toBe('true')
    expect(items[0]?.getAttribute('aria-disabled')).toBe('true')
    expect(items[1]?.getAttribute('aria-checked')).toBe('false')
    expect(statusButton(container, 'ITM-3')?.getAttribute('aria-expanded')).toBe('true')

    await click(items[0])
    expect(updateSpy).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(items[0])

    await pressKey(document.activeElement ?? document, 'ArrowDown')
    expect(document.activeElement).toBe(items[1])
    await pressKey(document.activeElement ?? document, 'End')
    expect(document.activeElement).toBe(items[4])
    await pressKey(document.activeElement ?? document, 'Home')
    expect(document.activeElement).toBe(items[0])
    await pressKey(document.activeElement ?? document, 'ArrowDown')
    await pressKey(document.activeElement ?? document, 'ArrowDown')
    expect(document.activeElement).toBe(items[2])
    await pressKey(document.activeElement ?? document, 'Enter')
    expect(updateSpy).toHaveBeenCalledWith('ITM-3', {
      status: 'in_progress',
      expectedRev: 1,
      actor: 'user:local',
    })
    await flush()
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(container.querySelector('[data-matter-group="in_progress"] [data-matter-row="ITM-3"]')).not.toBeNull()
    expect(container.querySelector('[data-matter-group="todo"]')?.textContent).not.toContain('#3')
    expect(statusButton(container, 'ITM-3')?.getAttribute('aria-label')).toBe('Change status: In progress')
    expect(document.activeElement).toBe(statusButton(container, 'ITM-3'))
    await mounted.unmount()
  })

  it('closes with Escape and outside pointerdown, returns focus, and does not bubble to row open', async () => {
    const { container, onOpenItem, mounted } = await mountPage()
    await click(statusButton(container, 'ITM-4'))
    expect(onOpenItem).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(statusButton(container, 'ITM-4'))

    await click(statusButton(container, 'ITM-4'))
    await pressKey(document.activeElement ?? document, ' ')
    await pointerDown(document.body)
    expect(document.body.querySelector('[role="menu"]')).toBeNull()

    await click(statusButton(container, 'ITM-4'))
    await click(document.body.querySelector('[data-status-target="todo"]'))
    await flush()
    expect(onOpenItem).not.toHaveBeenCalled()

    await click(row(container, 'ITM-4')?.querySelector('[data-row-hit="ITM-4"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-4')
    await mounted.unmount()
  })

  it('waits for the server before moving the row and disables the menu while pending', async () => {
    const { client, container, mounted } = await mountPage()
    const originalUpdate = client.update.bind(client)
    const gate = deferred<void>()
    const updateSpy = vi.spyOn(client, 'update').mockImplementationOnce(async (id, patch) => {
      await gate.promise
      return originalUpdate(id, patch)
    })
    await click(statusButton(container, 'ITM-4'))
    await click(document.body.querySelector('[data-status-target="todo"]'))
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-matter-group="backlog"] [data-matter-row="ITM-4"]')).not.toBeNull()
    const pendingTarget = document.body.querySelector('[data-status-target="canceled"]')
    expect(pendingTarget?.getAttribute('aria-disabled')).toBe('true')
    await click(pendingTarget)
    expect(updateSpy).toHaveBeenCalledTimes(1)
    gate.resolve(undefined)
    await flush()
    expect(container.querySelector('[data-matter-group="todo"] [data-matter-row="ITM-4"]')).not.toBeNull()
    expect(container.querySelector('[data-matter-group="backlog"] [data-matter-row="ITM-4"]')).toBeNull()
    expect(document.activeElement).toBe(statusButton(container, 'ITM-4'))
    await mounted.unmount()
  })

  it('syncs the latest revision on conflict and allows retrying with the new rev', async () => {
    const { client, container, mounted } = await mountPage()
    const originalUpdate = client.update.bind(client)
    const getSpy = vi.spyOn(client, 'get').mockResolvedValueOnce({
      ...(LIST_ITEMS.find(item => item.id === 'ITM-3') as Item),
      rev: 5,
      updatedAt: 999,
    })
    const updateSpy = vi.spyOn(client, 'update')
      .mockRejectedValueOnce(new RemoteClientError('item/conflict', 'stale'))
      .mockImplementation(async (id, patch) => originalUpdate(id, patch))
    await click(statusButton(container, 'ITM-3'))
    await click(document.body.querySelector('[data-status-target="in_progress"]'))
    await flush()
    expect(getSpy).toHaveBeenCalledWith('ITM-3', { include: ['progress'] })
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.conflict_error'])
    expect(statusButton(container, 'ITM-3')?.getAttribute('aria-label')).toBe('Change status: To do')
    expect(document.activeElement).toBe(statusButton(container, 'ITM-3'))

    updateSpy.mockImplementationOnce(async (id, patch) => {
      expect(patch.expectedRev).toBe(5)
      return originalUpdate(id, { ...patch, expectedRev: 1 })
    })
    await click(statusButton(container, 'ITM-3'))
    await click(document.body.querySelector('[data-status-target="in_progress"]'))
    await flush()
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelector('[data-matter-group="in_progress"] [data-matter-row="ITM-3"]')).not.toBeNull()
    await mounted.unmount()
  })

  it('routes transition-invalid, denied, not-found, and generic errors to row alerts', async () => {
    const { client, container, mounted } = await mountPage()
    const originalUpdate = client.update.bind(client)
    const updateSpy = vi.spyOn(client, 'update')
    await click(statusButton(container, 'ITM-3'))
    updateSpy.mockRejectedValueOnce(new RemoteClientError('remote-access/denied', 'no'))
    await click(document.body.querySelector('[data-status-target="in_progress"]'))
    await flush()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.error_denied'])

    await click(statusButton(container, 'ITM-3'))
    updateSpy.mockRejectedValueOnce(new RemoteClientError('whatever', 'boom'))
    await click(document.body.querySelector('[data-status-target="in_progress"]'))
    await flush()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.save_error'])

    const listSpy = vi.spyOn(client, 'list')
    await click(statusButton(container, 'ITM-3'))
    updateSpy.mockRejectedValueOnce(new RemoteClientError('item/not-found', 'gone'))
    await click(document.body.querySelector('[data-status-target="in_progress"]'))
    await flush()
    await flush()
    expect(listSpy).toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.error_not_found'])

    await click(statusButton(container, 'ITM-3'))
    updateSpy.mockRejectedValueOnce(new RemoteClientError('item/transition-invalid', 'bad'))
    vi.spyOn(client, 'get').mockResolvedValueOnce(undefined)
    await click(document.body.querySelector('[data-status-target="in_progress"]'))
    await flush()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.conflict_error'])
    updateSpy.mockImplementation(originalUpdate)
    await mounted.unmount()
  })
})

describe('inline title editing', () => {
  it('edits via double click and F2, saves on Enter and blur, and cancels on Escape', async () => {
    const { client, container, mounted } = await mountPage()
    const updateSpy = vi.spyOn(client, 'update')
    await doubleClick(container.querySelector('[data-matter-row="ITM-4"] [data-row-hit="ITM-4"] span:nth-child(2)'))
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]')
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
    expect(input?.value).toBe('门店保洁外包')
    await type(input, '门店保洁外包 · 改')
    await pressKey(input ?? document, 'Enter')
    await flush()
    expect(updateSpy).toHaveBeenLastCalledWith('ITM-4', {
      title: '门店保洁外包 · 改',
      expectedRev: 1,
      actor: 'user:local',
    })
    expect(titleOf(container, 'ITM-4')).toContain('门店保洁外包 · 改')
    expect(container.querySelector('input[aria-label="Rename item"]')).toBeNull()
    expect(document.activeElement).toBe(container.querySelector('[data-row-hit="ITM-4"]'))

    const hit = container.querySelector('[data-row-hit="ITM-5"]') as HTMLElement
    hit.focus()
    await pressKey(hit, 'F2')
    const second = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]')
    expect(document.activeElement).toBe(second)
    await type(second, '招牌与菜单设计 2')
    await fireBlur(second as HTMLElement)
    await flush()
    expect(titleOf(container, 'ITM-5')).toContain('招牌与菜单设计 2')

    await doubleClick(container.querySelector('[data-matter-row="ITM-6"] [data-row-hit="ITM-6"] span:nth-child(2)'))
    const third = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]')
    await type(third, '不应保存')
    await pressKey(third ?? document, 'Escape')
    expect(container.querySelector('input[aria-label="Rename item"]')).toBeNull()
    expect(titleOf(container, 'ITM-6')).toContain('旧方案')
    expect(titleOf(container, 'ITM-6')).not.toContain('不应保存')
    expect(document.activeElement).toBe(container.querySelector('[data-row-hit="ITM-6"]'))
    await mounted.unmount()
  })

  it('validates titles locally, skips unchanged values, and guards IME Enter', async () => {
    const { client, container, mounted } = await mountPage()
    const updateSpy = vi.spyOn(client, 'update')
    await doubleClick(container.querySelector('[data-matter-row="ITM-6"] [data-row-hit="ITM-6"] span:nth-child(2)'))
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]') as HTMLInputElement
    await type(input, '   ')
    await pressKey(input, 'Enter')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.create_title_required'])
    expect(updateSpy).not.toHaveBeenCalled()
    await type(input, 'x'.repeat(501))
    await pressKey(input, 'Enter')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.create_title_too_long'])
    await type(input, '旧方案')
    await pressKey(input, 'Enter')
    expect(container.querySelector('input[aria-label="Rename item"]')).toBeNull()
    expect(updateSpy).not.toHaveBeenCalled()

    await doubleClick(container.querySelector('[data-matter-row="ITM-6"] [data-row-hit="ITM-6"] span:nth-child(2)'))
    const imeInput = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]') as HTMLInputElement
    await type(imeInput, '刘易斯')
    await act(async () => {
      imeInput.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    })
    await pressKey(imeInput, 'Enter')
    expect(updateSpy).not.toHaveBeenCalled()
    expect(container.querySelector('input[aria-label="Rename item"]')).not.toBeNull()
    await act(async () => {
      imeInput.dispatchEvent(new Event('compositionend', { bubbles: true }))
    })
    await pressKey(imeInput, 'Enter')
    await flush()
    expect(updateSpy).toHaveBeenCalledWith('ITM-6', expect.objectContaining({ title: '刘易斯' }))
    await mounted.unmount()
  })

  it('keeps the draft on conflict, syncs rev, and retries with the new rev', async () => {
    const { client, container, mounted } = await mountPage()
    const latest: Item = {
      ...(LIST_ITEMS.find(item => item.id === 'ITM-4') as Item),
      rev: 9,
      title: '别处改过的标题',
    }
    const getSpy = vi.spyOn(client, 'get').mockResolvedValueOnce(latest)
    const updateSpy = vi.spyOn(client, 'update')
      .mockRejectedValueOnce(new RemoteClientError('item/conflict', 'stale'))
      .mockResolvedValueOnce({ ...latest, title: '我的草稿', rev: 10 })
    await doubleClick(container.querySelector('[data-matter-row="ITM-4"] [data-row-hit="ITM-4"] span:nth-child(2)'))
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]') as HTMLInputElement
    await type(input, '我的草稿')
    await pressKey(input, 'Enter')
    await flush()
    expect(getSpy).toHaveBeenCalledWith('ITM-4', { include: ['progress'] })
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.conflict_error'])
    const retained = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]')
    expect(retained).not.toBeNull()
    expect(retained?.value).toBe('我的草稿')
    expect(updateSpy).toHaveBeenLastCalledWith('ITM-4', expect.objectContaining({ expectedRev: 1 }))

    await pressKey(retained as HTMLElement, 'Enter')
    await flush()
    expect(updateSpy).toHaveBeenLastCalledWith('ITM-4', {
      title: '我的草稿',
      expectedRev: 9,
      actor: 'user:local',
    })
    expect(container.querySelector('input[aria-label="Rename item"]')).toBeNull()
    expect(titleOf(container, 'ITM-4')).toContain('我的草稿')

    const deniedSpy = vi.spyOn(client, 'update').mockRejectedValueOnce(new RemoteClientError('remote-access/denied', 'no'))
    await doubleClick(container.querySelector('[data-matter-row="ITM-6"] [data-row-hit="ITM-6"] span:nth-child(2)'))
    const deniedInput = container.querySelector<HTMLInputElement>('input[aria-label="Rename item"]') as HTMLInputElement
    await type(deniedInput, '无权限标题')
    await pressKey(deniedInput, 'Enter')
    await flush()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(en['list.error_denied'])
    expect(deniedSpy).toHaveBeenCalled()
    await mounted.unmount()
  })
})

describe('toolbar search, filter, sort, properties, density, and refresh', () => {
  it('collapsible search filters by title or id, clears, collapses with Escape, and retains text', async () => {
    const { client, container, mounted } = await mountPage()
    const listSpy = vi.spyOn(client, 'list')
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Search items"]')
    expect(container.querySelector('[data-search-field]')).toBeNull()
    await click(toggle)
    const input = container.querySelector<HTMLInputElement>('[data-search-field] input')
    expect(document.activeElement).toBe(input)
    await type(input, 'sse')
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-1'])
    expect(listSpy).not.toHaveBeenCalled()
    await type(input, 'itm-4')
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-4'])
    await type(input, '#4')
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-4'])
    await type(input, '4')
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-4'])
    await click(container.querySelector('button[aria-label="Clear search"]'))
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    await type(input, 'zzz')
    expect(container.querySelector('[data-matter-state="empty"]')?.textContent).toContain(en['state.empty_filtered_title'])
    await click(toggle)
    expect(container.querySelector('[data-search-field]')).toBeNull()
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    await click(toggle)
    const reopened = container.querySelector<HTMLInputElement>('[data-search-field] input')
    expect(reopened?.value).toBe('zzz')
    expect(document.activeElement).toBe(reopened)
    await pressKey(reopened as HTMLElement, 'Escape')
    expect(container.querySelector('[data-search-field]')).toBeNull()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    expect(document.activeElement).toBe(toggle)
    await mounted.unmount()
  })

  it('pushes AND filters down as where, evaluates OR client-side, and clears filtered empty states', async () => {
    const { client, container, mounted } = await mountPage()
    const listSpy = vi.spyOn(client, 'list')
    const dialog = await openFilter(container)
    await click(dialog.querySelector('input[data-filter-add]'))
    await click(dialog.querySelector('[data-filter-field="title"]'))
    const valueInput = dialog.querySelector<HTMLInputElement>('input[aria-label="Value"]')
    await type(valueInput, 'SSE')
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      where: [{ path: 'title', op: 'contains', value: 'SSE' }],
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
    }))
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(1)
    expect(container.querySelector('button[aria-label="Filter · 1"]')).not.toBeNull()

    await click(byText(dialog, 'button', en['filter.clear']))
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
    }))
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)

    await click(dialog.querySelector('button[aria-label="Logic"]'))
    await click(byText(document.body, '[role="menuitem"]', en['filter.logic_or']))

    const panel = document.body.querySelector<HTMLElement>('[data-matter-panel="filter"]') as HTMLElement
    const addCondition = async (fieldPath: string, value: string): Promise<void> => {
      await click(panel.querySelector('input[data-filter-add]'))
      await click(panel.querySelector('[data-filter-field="' + fieldPath + '"]'))
      await click(panel.querySelector('[data-filter-value="' + value + '"]'))
    }
    await addCondition('status', 'done')
    await addCondition('status', 'todo')
    await flush()
    const lastCall = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(lastCall?.where).toBeUndefined()
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')).sort())
      .toEqual(['ITM-2', 'ITM-3', 'ITM-8'])
    expect(container.querySelector('button[aria-label="Filter · 2"]')).not.toBeNull()

    const rowButtons = panel.querySelectorAll('button[aria-label="Value"]')
    await chooseFromMenu(rowButtons[0], en['status.duplicate'])
    await flush()
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')).sort())
      .toEqual(['ITM-3', 'ITM-7', 'ITM-8'])
    const rowButtonsAfter = document.body.querySelectorAll('[data-matter-panel="filter"] button[aria-label="Value"]')
    await chooseFromMenu(rowButtonsAfter[1], en['status.canceled'])
    await flush()
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')).sort())
      .toEqual(['ITM-6', 'ITM-7'])

    const fieldsAfter = panel.querySelectorAll('button[aria-label="Field"]')
    await chooseFromMenu(fieldsAfter[0], en['field.title'])
    await chooseFromMenu(fieldsAfter[1], en['field.title'])
    const inputsAfter = panel.querySelectorAll<HTMLInputElement>('input[aria-label="Value"]')
    await type(inputsAfter[0], 'nomatch-one')
    await type(inputsAfter[1], 'nomatch-two')
    await flush()
    expect(container.querySelector('[data-matter-state="empty"]')?.textContent).toContain(en['state.empty_filtered_title'])
    await click(byText(container, 'button', en['state.clear_filter']))
    await flush()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    expect(container.querySelector('button[aria-label="Filter"]')).not.toBeNull()
    await mounted.unmount()
  })

  it('normalizes #n, n, and ITM-n filter values for the id field before comparison', async () => {
    const { client, container, mounted } = await mountPage()
    const listSpy = vi.spyOn(client, 'list')
    const dialog = await openFilter(container)
    await click(dialog.querySelector('input[data-filter-add]'))
    await click(dialog.querySelector('[data-filter-field="id"]'))
    const valueInput = dialog.querySelector<HTMLInputElement>('input[aria-label="Value"]')
    await type(valueInput, '#1')
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      where: [{ path: 'id', op: 'eq', value: 'ITM-1' }],
    }))
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-1'])
    await type(valueInput, '1')
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      where: [{ path: 'id', op: 'eq', value: 'ITM-1' }],
    }))
    await type(valueInput, 'ITM-1')
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      where: [{ path: 'id', op: 'eq', value: 'ITM-1' }],
    }))
    expect(valueInput?.value).toBe('#1')
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-1'])
    await mounted.unmount()
  })

  it('sorts with orderBy pushdown while keeping status group order stable', async () => {
    const client = createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
    const listSpy = vi.spyOn(client, 'list')
    const { container, mounted } = await mountPage({ client })
    const firstCall = listSpy.mock.calls[0]?.[0]
    expect(firstCall).toEqual(expect.objectContaining({
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
      include: ['progress'],
    }))
    const todoOrder = (): string[] =>
      Array.from(container.querySelectorAll('[data-matter-group="todo"] [data-matter-row]'))
        .map(node => node.getAttribute('data-matter-row') ?? '')
    expect(todoOrder()).toEqual(['ITM-3', 'ITM-8'])

    const display = await openDisplay(container)
    await chooseFromMenu(display.querySelector('button[aria-label="Sort by"]'), en['field.updatedAt'])
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      orderBy: [{ path: 'updatedAt', dir: 'desc' }],
      include: ['progress'],
    }))
    expect(todoOrder()).toEqual(['ITM-8', 'ITM-3'])
    expect(groupKeys(container)).toEqual([
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      'done',
      'canceled',
      'duplicate',
    ])
    expect(container.querySelector('[data-matter-group="backlog"] [data-matter-row="ITM-4"]')).not.toBeNull()
    await click(document.body.querySelector('button[aria-label="Descending"]'))
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      orderBy: [{ path: 'updatedAt', dir: 'asc' }],
    }))
    expect(todoOrder()).toEqual(['ITM-3', 'ITM-8'])
    await mounted.unmount()
  })

  it('toggles list properties and compact density with persistence and reset', async () => {
    const client = createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
    const listSpy = vi.spyOn(client, 'list')
    const { container, storage, mounted } = await mountPage({ client })
    expect(container.querySelector('button[aria-label="Compact mode"]')).toBeNull()
    const display = await openDisplay(container)
    const chips = display.querySelectorAll<HTMLButtonElement>('[data-list-property]')
    expect(Array.from(chips).map(chip => chip.getAttribute('data-list-property')))
      .toEqual(['assignee', 'schedule', 'progress', 'updatedAt', 'createdAt'])
    expect(chips[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(chips[4]?.getAttribute('aria-pressed')).toBe('false')

    await click(chips[0])
    expect(container.querySelector('[data-matter-row="ITM-1"] [data-row-property="assignee"]')).toBeNull()
    await click(chips[2])
    expect(container.querySelector('[data-matter-row="ITM-1"] [data-row-property="progress"]')).toBeNull()
    await click(chips[4])
    expect(container.querySelector('[data-matter-row="ITM-1"] [data-row-property="createdAt"]')?.textContent)
      .toBe('01-03')
    expect(container.querySelector('[data-matter-row="ITM-1"] [data-row-property="createdAt"]')?.getAttribute('title'))
      .toBe(en['list.created_at'].replace('{date}', '01-03'))
    expect(storedView(storage).listProperties).toEqual(['schedule', 'updatedAt', 'createdAt'])

    await click(display.querySelector('button[aria-label="Compact mode"]'))
    expect(container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('compact')
    expect(storedView(storage).compact).toBe(true)
    expect(listSpy).toHaveBeenCalledTimes(1)
    await pressKey(document, 'Escape')

    const reloaded = await mountPage({ storage: trackedStorage({ 'matter.views.v1': storage.values.get('matter.views.v1') ?? '{}' }) })
    expect(reloaded.container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('compact')
    expect(reloaded.container.querySelector('[data-matter-row="ITM-1"] [data-row-property="assignee"]')).toBeNull()
    expect(reloaded.container.querySelector('[data-matter-row="ITM-1"] [data-row-property="createdAt"]')).not.toBeNull()
    const displayReloaded = await openDisplay(reloaded.container)
    await click(byText(displayReloaded, 'button', en['display.reset']))
    expect(reloaded.container.querySelector('[data-matter-view="list"]')?.getAttribute('data-density')).toBe('normal')
    expect(reloaded.container.querySelector('[data-matter-row="ITM-1"] [data-row-property="assignee"]')).not.toBeNull()
    await reloaded.mounted.unmount()
    await mounted.unmount()
  })

  it('refreshes with aria-busy and keeps rows on failure with an error bar and retry', async () => {
    const client = createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
    const originalList = client.list.bind(client)
    const capabilitiesSpy = vi.spyOn(client, 'capabilities')
    const { container, mounted } = await mountPage({ client })
    const gate = deferred<Awaited<ReturnType<ItemClient['list']>>>()
    const listSpy = vi.spyOn(client, 'list').mockImplementationOnce(() => gate.promise)
    const refresh = container.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')
    await click(refresh)
    expect(refresh?.disabled).toBe(true)
    expect(refresh?.getAttribute('data-refreshing')).toBe('true')
    expect(container.querySelector('[data-matter-view="list"]')?.getAttribute('aria-busy')).toBe('true')
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    expect(capabilitiesSpy).toHaveBeenCalledTimes(2)
    gate.resolve(await originalList({}))
    await flush()
    expect(refresh?.disabled).toBe(false)
    expect(container.querySelector('[data-matter-view="list"]')?.getAttribute('aria-busy')).toBe('false')

    vi.spyOn(client, 'list').mockRejectedValueOnce(new Error('refresh boom'))
    await click(refresh)
    await flush()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(en['list.refresh_error'])
    const retryButton = byText(container.querySelector('[role="alert"]') ?? container, 'button', en['state.retry'])
    expect(retryButton).not.toBeNull()
    await click(retryButton)
    await flush()
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    await mounted.unmount()
  })
})

describe('priority capability in list view', () => {
  it('shows the priority glyph before status and id and keeps it out of listProperties', async () => {
    const { container, mounted } = await mountPage()
    const rowEl = row(container, 'ITM-1')
    const priority = rowEl?.querySelector<HTMLElement>('[data-row-priority="urgent"]')
    expect(priority?.querySelector('svg[data-priority-glyph="urgent"]')).not.toBeNull()
    expect(row(container, 'ITM-3')?.querySelector('[data-row-priority="high"] svg')).not.toBeNull()
    expect(row(container, 'ITM-5')?.querySelector('[data-row-priority="medium"] svg')).not.toBeNull()
    expect(row(container, 'ITM-8')?.querySelector('[data-row-priority="low"] svg')).not.toBeNull()
    expect(row(container, 'ITM-2')?.querySelector('[data-row-priority="none"] svg')).not.toBeNull()
    const status = rowEl?.querySelector('[data-status-button="ITM-1"]')
    const hit = rowEl?.querySelector('[data-row-hit="ITM-1"]')
    const id = rowEl?.querySelector('[data-row-id]')
    expect(priority?.compareDocumentPosition(status as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(status?.compareDocumentPosition(hit as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(hit?.compareDocumentPosition(id as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY,
    )
    expect(priority?.getAttribute('title')).toBe(en['priority.slot_label'].replace('{priority}', en['priority.urgent']))
    const urgentSvg = priority?.querySelector('svg[data-priority-glyph="urgent"]')
    expect(urgentSvg?.getAttribute('fill')).toBe('currentColor')
    expect(urgentSvg?.getAttribute('style')).toBeNull()
    expect(urgentSvg?.querySelectorAll('path')).toHaveLength(1)
    expect(urgentSvg?.querySelectorAll('rect')).toHaveLength(0)
    const barsOf = (level: string): string[] => Array.from(
      row(container, level === 'high' ? 'ITM-3' : level === 'medium' ? 'ITM-5' : 'ITM-8')
        ?.querySelectorAll(`svg[data-priority-glyph="${level}"] rect`) ?? [],
    ).map(node => node.getAttribute('fill-opacity') ?? '')
    expect(barsOf('high')).toEqual(['1', '1', '1'])
    expect(barsOf('medium')).toEqual(['1', '1', '0.4'])
    expect(barsOf('low')).toEqual(['1', '0.4', '0.4'])
    const noneSvg = row(container, 'ITM-2')?.querySelector('svg[data-priority-glyph="none"]')
    expect(Array.from(noneSvg?.querySelectorAll('rect') ?? []).map(node => node.getAttribute('opacity'))).toEqual(['0.9', '0.9', '0.9'])
    expect(noneSvg?.getAttribute('style')).toBeNull()
    const display = await openDisplay(container)
    expect(Array.from(display.querySelectorAll('[data-list-property]')).map(node => node.getAttribute('data-list-property')))
      .toEqual(['assignee', 'schedule', 'progress', 'updatedAt', 'createdAt'])
    await mounted.unmount()
  })

  it('filters, groups, and sorts by priority with localized headers and client-side fallback', async () => {
    const client = createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
    const listSpy = vi.spyOn(client, 'list')
    const { container, mounted } = await mountPage({ client })
    const dialog = await openFilter(container)
    await click(dialog.querySelector('input[data-filter-add]'))
    await click(dialog.querySelector('[data-filter-field="priority.level"]'))
    await click(dialog.querySelector('[data-filter-value="urgent"]'))
    await flush()
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')))
      .toEqual(['ITM-1'])
    expect(listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]?.where).toBeUndefined()
    expect(container.querySelector('button[aria-label="Filter · 1"]')).not.toBeNull()
    await click(byText(dialog, 'button', en['filter.clear']))
    await flush()
    expect(container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    await pressKey(document, 'Escape')

    const display = await openDisplay(container)
    await chooseFromMenu(display.querySelector('button[aria-label="Group by"]'), en['field.priority'])
    expect(groupKeys(container)).toEqual(['none', 'low', 'medium', 'high', 'urgent'])
    expect(container.querySelector('[data-matter-group="urgent"] [data-group-icon] svg[data-priority-glyph="urgent"]'))
      .not.toBeNull()
    expect(container.querySelector('[data-matter-group="urgent"] [data-group-label]')?.textContent).toBe(en['priority.urgent'])
    expect(container.querySelector('[data-matter-group="none"] [data-group-icon] svg[data-priority-glyph="none"]'))
      .not.toBeNull()
    await chooseFromMenu(display.querySelector('button[aria-label="Group by"]'), en['display.group_none'])
    await chooseFromMenu(display.querySelector('button[aria-label="Sort by"]'), en['field.priority'])
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      orderBy: [{ path: 'priority.level', dir: 'desc' }],
      include: ['progress'],
    }))
    expect(Array.from(container.querySelectorAll('[data-matter-row]')).map(node => node.getAttribute('data-matter-row')).slice(0, 4))
      .toEqual(['ITM-1', 'ITM-3', 'ITM-5', 'ITM-8'])
    await mounted.unmount()
  })
})

describe('create dialog and states', () => {
  it('validates titles, guards IME, locks pending, reuses requestId, and selects the created row', async () => {
    const scrollSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: scrollSpy, configurable: true })
    const { client, container, onOpenItem, mounted } = await mountPage()
    const originalCreate = client.create.bind(client)
    const createSpy = vi.spyOn(client, 'create')
      .mockRejectedValueOnce(new RemoteClientError('remote-access/denied', 'denied'))
    const createButton = byText(container, 'button', en['toolbar.create'])
    createButton?.focus()
    await click(createButton)
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(dialog?.getAttribute('aria-label')).toBe(en['list.create_dialog_title'])
    const input = dialog?.querySelector<HTMLInputElement>('input[aria-label="Title"]') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('placeholder')).toBe(en['list.create_title_placeholder'])
    expect(dialog?.querySelector('button[aria-label="Status"]')?.textContent).toContain(en['status.todo'])

    await click(dialog?.querySelector('button[aria-label="Status"]'))
    const menuItems = Array.from(document.body.querySelectorAll('[role="menu"] [role="menuitem"]'))
    expect(menuItems.map(item => item.textContent)).toEqual([
      en['status.backlog'],
      en['status.todo'],
      en['status.in_progress'],
      en['status.in_review'],
      en['status.done'],
      en['status.canceled'],
      en['status.duplicate'],
    ])
    expect(menuItems[0]?.querySelector('svg')).not.toBeNull()
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await click(document.body.querySelector('button[aria-label="Status"]'))
    await click(byText(document.body, '[role="menuitem"]', en['status.in_review']))

    await click(byText(dialog, 'button', en['list.create_submit']))
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(en['list.create_title_required'])
    expect(createSpy).not.toHaveBeenCalled()
    await type(input, 'x'.repeat(501))
    await click(byText(dialog, 'button', en['list.create_submit']))
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(en['list.create_title_too_long'])

    await type(input, '  新条目 A  ')
    await act(async () => {
      input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    })
    await pressKey(input, 'Enter')
    expect(createSpy).not.toHaveBeenCalled()
    await act(async () => {
      input.dispatchEvent(new Event('compositionend', { bubbles: true }))
    })
    await pressKey(input, 'Enter')
    await flush()
    expect(createSpy).toHaveBeenCalledTimes(1)
    const firstCall = createSpy.mock.calls[0]?.[0]
    expect(firstCall).toEqual({
      title: '新条目 A',
      status: 'in_review',
      actor: 'user:local',
      requestId: expect.any(String),
    })
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(en['list.error_denied'])
    expect(dialog?.querySelector('button[type="submit"]')?.textContent).toBe(en['list.create_submit'])

    const gate = deferred<void>()
    createSpy.mockImplementationOnce(async (request) => {
      await gate.promise
      return originalCreate(request)
    })
    await click(dialog?.querySelector('button[type="submit"]'))
    expect(dialog?.querySelector('button[type="submit"]')?.textContent).toBe(en['list.create_pending'])
    expect(dialog?.querySelector('button[type="submit"]')?.hasAttribute('disabled')).toBe(true)
    await pressKey(document, 'Escape')
    await pointerDown(dialog?.parentElement?.querySelector('[aria-hidden="true"]'))
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    gate.resolve(undefined)
    await flush()
    await flush()
    expect(createSpy.mock.calls[1]?.[0].requestId).toBe(firstCall?.requestId)
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(container.querySelector('[data-matter-row][data-selected="true"]')?.textContent).toContain('新条目 A')
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' })
    expect(onOpenItem).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(createButton)
    await mounted.unmount()
  })

  it('closes on Escape and mask click, traps Tab focus, and clears search and filter when created hidden', async () => {
    const { client, container, storage, mounted } = await mountPage()
    const trigger = byText(container, 'button', en['toolbar.create']) as HTMLButtonElement
    trigger.focus()
    await click(trigger)
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement
    const inputs = dialog.querySelectorAll<HTMLElement>('input, button:not([disabled])')
    const last = inputs[inputs.length - 1] as HTMLElement
    last.focus()
    await pressKey(last, 'Tab')
    expect(document.activeElement).toBe(dialog.querySelector('button'))
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    await click(trigger)
    const mask = document.body.querySelector('[role="dialog"]')?.parentElement?.querySelector('[aria-hidden="true"]')
    await pointerDown(mask)
    await click(mask)
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()

    await click(container.querySelector('button[aria-label="Search items"]'))
    await type(container.querySelector('[data-search-field] input'), 'nomatch')
    const dialogFilter = await openFilter(container)
    await click(dialogFilter.querySelector('input[data-filter-add]'))
    await click(dialogFilter.querySelector('[data-filter-field="title"]'))
    await type(dialogFilter.querySelector('input[aria-label="Value"]'), 'zzz')
    await flush()
    await pressKey(document, 'Escape')
    await click(trigger)
    const createDialog = document.body.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement
    await type(createDialog.querySelector('input[aria-label="Title"]'), '新条目 B')
    const listSpy = vi.spyOn(client, 'list')
    await click(byText(createDialog, 'button', en['list.create_submit']))
    await flush()
    await flush()
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      include: ['progress'],
      orderBy: [{ path: 'createdAt', dir: 'desc' }],
    }))
    expect(storedView(storage).query).toBe('')
    expect((storedView(storage).filter as { conditions: unknown[] }).conditions).toEqual([])
    const createdRow = container.querySelector('[data-matter-row][data-selected="true"]')
    expect(createdRow?.textContent).toContain('新条目 B')
    await mounted.unmount()
  })

  it('renders five skeleton rows, empty, filtered-empty, and retryable initial error states', async () => {
    const pending = deferred<Awaited<ReturnType<ItemClient['list']>>>()
    const client = createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
    vi.spyOn(client, 'list').mockImplementationOnce(() => pending.promise)
    const mounted = await mount(createElement(MatterMainPage, {
      client,
      storage: trackedStorage().storage,
      t,
      onOpenItem: vi.fn(),
    }))
    const skeleton = mounted.container.querySelector('[data-matter-state="loading"]')
    expect(skeleton).not.toBeNull()
    expect(skeleton?.querySelectorAll('span[style*="width"]')).toHaveLength(5)
    expect(Array.from(skeleton?.querySelectorAll<HTMLElement>('span[style*="width"]') ?? [])
      .map(node => node.style.width)).toEqual(['42%', '56%', '34%', '48%', '38%'])
    pending.resolve({ items: [] })
    await flush()
    expect(mounted.container.querySelector('[data-matter-state="empty"]')?.textContent).toContain(en['state.empty_title'])
    const emptyAction = byText(mounted.container, 'button', en['toolbar.create'])
    expect(emptyAction).not.toBeNull()
    await click(emptyAction)
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await pressKey(document, 'Escape')
    await mounted.unmount()

    const errorClient = createMockItemClient({ items: LIST_ITEMS, capabilities: LIST_CAPABILITIES })
    const originalList = errorClient.list.bind(errorClient)
    let fail = true
    vi.spyOn(errorClient, 'list').mockImplementation(async (query) => {
      if (fail) {
        fail = false
        throw new Error('initial boom')
      }
      return originalList(query)
    })
    const errored = await mountPage({ client: errorClient })
    expect(errored.container.querySelector('[data-matter-state="error"]')?.textContent).toContain(en['state.error_title'])
    await click(byText(errored.container, 'button', en['state.retry']))
    await flush()
    expect(errored.container.querySelectorAll('[data-matter-row]')).toHaveLength(8)
    await errored.mounted.unmount()
  })
})
