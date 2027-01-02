// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { ProgressView } from '../src/client/apply/views/ProgressView.tsx'
import { createDefaultViewState, civilDay } from '../src/client/domain/index.ts'
import type { MatterViewState } from '../src/client/contract/index.ts'
import { byText, click, mount, pressKey } from './component-harness.tsx'
import {
  TEST_M3B_CAPABILITIES,
  TEST_M3B_ITEMS,
  TEST_M3B_UNDATED_ITEMS,
} from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()
const TODAY = civilDay('2027-01-10') ?? 0

function stateWith(patch: Partial<MatterViewState>): MatterViewState {
  return { ...createDefaultViewState(), ...patch }
}

describe('ProgressView', () => {
  it('renders dated rows, bars, indentation, milestones, edges, warnings, today line, and unscheduled rail', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'status' }),
      onOpenItem,
      selectedId: 'ITM-12',
      today: TODAY,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-view="progress"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-progress-row]')).toHaveLength(10)
    expect(container.querySelector('[data-progress-row="ITM-10-C"]')?.getAttribute('data-depth')).toBe('1')
    expect(container.querySelector('[data-progress-row="ITM-10"]')?.getAttribute('data-depth')).toBe('0')
    expect(container.querySelector('[data-progress-row="ITM-12"]')?.getAttribute('data-selected')).toBe('true')
    expect(container.querySelector('[data-progress-row="ITM-12"]')?.getAttribute('data-cycle')).toBe('true')
    expect(container.querySelector('[data-progress-row="ITM-12"]')?.textContent).toContain('#12')
    expect(container.querySelector('[data-progress-row="ITM-12"]')?.textContent).not.toContain('ITM-12')

    const bar = container.querySelector('[data-progress-bar="ITM-12"]')
    expect(bar?.getAttribute('data-status')).toBe('in_progress')
    expect(bar?.getAttribute('data-same-day')).toBe('false')
    expect(bar?.textContent).toContain('接入远程契约的 SSE 重放')
    expect(container.querySelector('[data-progress-bar="ITM-16"]')?.getAttribute('data-same-day')).toBe('true')

    expect(container.querySelector('[data-milestone="ITM-08"]')?.getAttribute('data-milestone-state')).toBe('done')
    expect(container.querySelector('[data-milestone="ITM-12"]')?.getAttribute('data-milestone-state')).toBe('open')
    expect(container.querySelector('[data-progress-cycle-badge="ITM-12"]')).not.toBeNull()
    expect(container.querySelector('[data-progress-invalid-badge="ITM-23"]')).not.toBeNull()

    const cycleEdge = container.querySelector('[data-dependency-edge="ITM-10->ITM-12"]')
    expect(cycleEdge).not.toBeNull()
    expect(cycleEdge?.getAttribute('data-cycle')).toBe('true')
    expect(container.querySelector('[data-dependency-edge="ITM-12->ITM-10"]')?.getAttribute('data-cycle')).toBe('true')
    const normalEdge = container.querySelector('[data-dependency-edge="ITM-12->ITM-11"]')
    expect(normalEdge).not.toBeNull()
    expect(normalEdge?.getAttribute('data-cycle')).toBe('false')
    expect(container.querySelector('[data-dependency-arrow="ITM-12->ITM-11"]')).not.toBeNull()

    expect(container.querySelector('[data-progress-warning="cycle"]')?.textContent)
      .toContain(en['dependency.cycle_warning'].replace('{count}', '1'))
    expect(container.querySelector('[data-progress-warning="missing"]')).not.toBeNull()
    expect(container.querySelector('[data-progress-warning="invalid-range"]')).not.toBeNull()
    expect(container.querySelector('[data-progress-today]')).not.toBeNull()
    expect(container.querySelector('[data-progress-group="in_progress"]')).not.toBeNull()

    const unscheduledToggle = container.querySelector('[data-timeline-toggle-unscheduled]')
    expect(unscheduledToggle?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-timeline-unscheduled-section]')).toBeNull()
    expect(unscheduledToggle?.textContent).toContain('3')
    await click(unscheduledToggle)
    expect(container.querySelector('[data-timeline-unscheduled-section]')).not.toBeNull()
    expect(container.querySelectorAll('[data-progress-unscheduled]')).toHaveLength(3)
    expect(container.querySelector('[data-progress-unscheduled="ITM-14"]')).not.toBeNull()
    expect(container.querySelector('[data-progress-unscheduled="ITM-14"]')?.textContent).toContain('#14')

    await click(container.querySelector('[data-progress-bar="ITM-11"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-11')
    await click(container.querySelector('[data-progress-unscheduled="ITM-14"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-14')
    await click(container.querySelector('[data-progress-row="ITM-10"] [data-progress-head]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-10')
    await mounted.unmount()
  })

  it('colors bars by real status, indents visible children in ungrouped rows, and warns on reversed ranges', async () => {
    const mounted = await mount(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'none' }),
      onOpenItem: vi.fn(),
      today: TODAY,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-progress-group="all"]')).not.toBeNull()
    expect(container.querySelector('[data-progress-bar="ITM-10"]')?.getAttribute('data-status')).toBe('todo')
    expect(container.querySelector('[data-progress-bar="ITM-08"]')?.getAttribute('data-status')).toBe('done')
    expect(container.querySelector('[data-progress-bar="ITM-22"]')?.getAttribute('data-status')).toBe('canceled')
    const child = container.querySelector('[data-progress-row="ITM-10-C"]') as HTMLElement | null
    expect(child?.getAttribute('data-depth')).toBe('1')
    expect(Array.from(child?.querySelectorAll('[style]') ?? []).some(node => node.getAttribute('style')?.includes('padding-left: 20px'))).toBe(true)
    expect(container.querySelector('[data-progress-warning="invalid-range"]')?.textContent)
      .toContain(en['progress.invalid_range_warning'].replace('{count}', '1'))
    await mounted.unmount()
  })

  it('supports zoom, pan, fit, today jump, and keyboard shortcuts on the canvas', async () => {
    const onCanvasChange = vi.fn()
    const mounted = await mount(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'none' }),
      onOpenItem: vi.fn(),
      onCanvasChange,
      today: TODAY,
      t,
    }))
    const { container } = mounted
    const canvas = container.querySelector('[data-progress-canvas]') as HTMLElement
    const dayWidth = Number(canvas.getAttribute('data-day-width'))
    const startDay = Number(canvas.getAttribute('data-start-day'))

    await click(container.querySelector('[data-progress-control="zoom-out"]'))
    const zoomOutCall = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(zoomOutCall.dayWidth).toBeLessThan(dayWidth)

    await mounted.render(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'none' }),
      onOpenItem: vi.fn(),
      canvas: zoomOutCall,
      onCanvasChange,
      today: TODAY,
      t,
    }))
    await click(container.querySelector('[data-progress-control="zoom-in"]'))
    const zoomInCall = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(zoomInCall.dayWidth).toBeCloseTo(dayWidth, 5)

    await mounted.render(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'none' }),
      onOpenItem: vi.fn(),
      canvas: { startDay: startDay - 5, dayWidth },
      onCanvasChange,
      today: TODAY,
      t,
    }))
    await click(container.querySelector('[data-progress-control="today"]'))
    const todayCall = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(todayCall.startDay).toBeGreaterThan(startDay - 5)
    expect(todayCall.startDay).toBeLessThan(startDay)

    await click(container.querySelector('[data-progress-control="fit"]'))
    expect(onCanvasChange).toHaveBeenLastCalledWith(undefined)

    await mounted.render(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'none' }),
      onOpenItem: vi.fn(),
      onCanvasChange,
      today: TODAY,
      t,
    }))
    const freshCanvas = container.querySelector('[data-progress-canvas]') as HTMLElement
    await pressKey(freshCanvas, 'ArrowRight')
    const panned = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(panned.startDay).toBeGreaterThan(Number(freshCanvas.getAttribute('data-start-day')))
    await pressKey(freshCanvas, '+')
    const zoomed = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(zoomed.dayWidth).toBeGreaterThan(dayWidth)
    await pressKey(freshCanvas, 't')
    expect(onCanvasChange.mock.calls.at(-1)?.[0]).toHaveProperty('startDay')
    await mounted.unmount()
  })

  it('renders loading, error with retry, generic empty, and dedicated unscheduled empty states', async () => {
    const onRetry = vi.fn()
    const mounted = await mount(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      status: 'loading',
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-state="loading"]')).not.toBeNull()
    expect(container.textContent).toContain(en['progress.loading'])

    await mounted.render(createElement(ProgressView, {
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

    await mounted.render(createElement(ProgressView, {
      items: [],
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      t,
    }))
    expect(container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(container.textContent).toContain(en['state.empty_title'])

    await mounted.render(createElement(ProgressView, {
      items: TEST_M3B_UNDATED_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      t,
    }))
    expect(container.querySelector('[data-matter-view="progress"]')).not.toBeNull()
    expect(container.textContent).toContain(en['progress.empty_title'])
    expect(container.textContent).toContain(en['progress.empty_description'])
    expect(container.querySelectorAll('[data-progress-unscheduled]')).toHaveLength(2)
    await mounted.unmount()
  })

  it('renders v3 timeline structure, collapsible groups and children, zoom presets, wheel pan/zoom, and offscreen today edge', async () => {
    const onCanvasChange = vi.fn()
    const mounted = await mount(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'status' }),
      onOpenItem: vi.fn(),
      onCanvasChange,
      today: TODAY,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-timeline-view]')).not.toBeNull()
    expect(container.querySelector('[data-timeline-scroll]')).not.toBeNull()
    expect(container.querySelector('[data-timeline-scale-row]')?.textContent).toContain(en['progress.col_id'])
    expect(container.querySelector('[data-timeline-scale-row]')?.textContent).toContain(en['progress.col_priority'])
    expect(container.querySelector('[data-progress-code="ITM-12"]')?.textContent).toBe('#12')
    expect(container.querySelector('[data-progress-row="ITM-12"] [data-priority] svg')).not.toBeNull()
    expect(container.querySelector('[data-progress-row="ITM-12"] [data-progress-cycle-badge] svg')).not.toBeNull()

    const groupToggle = container.querySelector('[data-timeline-group-toggle="in_progress"]')
    expect(groupToggle?.getAttribute('aria-expanded')).toBe('true')
    await click(groupToggle)
    expect(container.querySelector('[data-timeline-group-toggle="in_progress"]')?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-progress-row="ITM-12"]')).toBeNull()
    await click(container.querySelector('[data-timeline-group-toggle="in_progress"]'))
    expect(container.querySelector('[data-progress-row="ITM-12"]')).not.toBeNull()

    await click(container.querySelector('[data-timeline-toggle-all-groups]'))
    expect(container.querySelector('[data-timeline-toggle-all-groups]')?.textContent).toBe(en['progress.expand_all'])
    expect(container.querySelector('[data-progress-row="ITM-12"]')).toBeNull()
    await click(container.querySelector('[data-timeline-toggle-all-groups]'))
    expect(container.querySelector('[data-progress-row="ITM-12"]')).not.toBeNull()

    expect(container.querySelector('[data-progress-row="ITM-10-C"]')).not.toBeNull()
    await click(container.querySelector('[data-timeline-entry-toggle="ITM-10"]'))
    expect(container.querySelector('[data-timeline-entry-toggle="ITM-10"]')?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-progress-row="ITM-10-C"]')).toBeNull()
    await click(container.querySelector('[data-timeline-entry-toggle="ITM-10"]'))
    expect(container.querySelector('[data-progress-row="ITM-10-C"]')).not.toBeNull()

    const initialDayWidth = Number(container.querySelector('[data-progress-canvas]')?.getAttribute('data-day-width'))
    await click(container.querySelector('button[aria-label="Timeline density"]'))
    await click(byText(document.body, '[role="menuitem"]', en['progress.zoom_day']))
    const presetCall = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(presetCall.dayWidth).toBeCloseTo(22, 5)

    const canvas = container.querySelector('[data-progress-canvas]') as HTMLElement
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: 200, cancelable: true, bubbles: true }))
    const wheelZoom = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(wheelZoom.dayWidth).toBeGreaterThan(Number(canvas.getAttribute('data-day-width')))
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 60, shiftKey: true, cancelable: true, bubbles: true }))
    const wheelPan = onCanvasChange.mock.calls.at(-1)?.[0] as { dayWidth: number; startDay: number }
    expect(wheelPan.startDay).not.toBe(wheelZoom.startDay)
    expect(initialDayWidth).toBeGreaterThan(0)

    await mounted.render(createElement(ProgressView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({ groupBy: 'none' }),
      onOpenItem: vi.fn(),
      canvas: { startDay: TODAY + 200, dayWidth: 5 },
      onCanvasChange,
      today: TODAY,
      t,
    }))
    const edge = container.querySelector('[data-timeline-today-edge="left"]')
    expect(edge).not.toBeNull()
    await click(edge)
    const jumped = onCanvasChange.mock.calls.at(-1)?.[0] as { startDay: number; dayWidth: number }
    expect(jumped.startDay).toBeLessThan(TODAY + 200)
    await mounted.unmount()
  })

  it('renders a static loading skeleton with the row axis', () => {
    const html = renderToStaticMarkup(createElement(ProgressView, {
      items: [],
      descriptors: TEST_M3B_CAPABILITIES,
      viewState: stateWith({}),
      onOpenItem: vi.fn(),
      status: 'loading',
      t,
    }))
    expect(html).toContain('data-matter-state="loading"')
    expect(html).toContain(en['progress.loading'])
  })
})
