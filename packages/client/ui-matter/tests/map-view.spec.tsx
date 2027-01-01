// @vitest-environment jsdom
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { MapView } from '../src/client/apply/views/MapView.tsx'
import { byText, click, mount } from './component-harness.tsx'
import {
  TEST_M3B_CAPABILITIES,
  TEST_M3B_ITEMS,
  TEST_M3B_UNLOCATED_ITEMS,
} from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

describe('MapView', () => {
  it('renders world outlines, grid lines, points, clusters, and the unlocated list', async () => {
    const onOpenItem = vi.fn()
    const onSelect = vi.fn()
    const mounted = await mount(createElement(MapView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      onOpenItem,
      onSelect,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-view="map"]')).not.toBeNull()
    expect(container.querySelector('[data-map-svg]')).not.toBeNull()
    expect(container.querySelectorAll('[data-map-outline]').length).toBeGreaterThan(5)
    expect(container.querySelectorAll('[data-map-svg] line').length).toBeGreaterThan(0)

    expect(container.querySelector('[data-map-point="ITM-15"]')).not.toBeNull()
    expect(container.querySelector('[data-map-point="ITM-16"]')).toBeNull()
    const cluster = container.querySelector('[data-map-cluster="cluster-0"]')
    expect(cluster?.getAttribute('data-cluster-count')).toBe('2')
    expect(container.querySelectorAll('[data-map-point]')).toHaveLength(1)

    const point = container.querySelector('[data-map-point="ITM-15"]') as HTMLElement
    expect(point.getAttribute('aria-label')).toContain('地图选点')
    expect(point.getAttribute('aria-label')).toContain('39.90')
    expect(point.getAttribute('aria-label')).toContain('116.40')
    expect(point.getAttribute('title')).toContain('北京')
    await click(point)
    expect(onSelect).toHaveBeenCalledWith('ITM-15')
    expect(onOpenItem).toHaveBeenCalledWith('ITM-15')
    expect(container.querySelector('[data-map-point="ITM-15"]')?.getAttribute('aria-pressed')).toBe('true')

    expect(container.querySelector('[data-map-warning="missing-fields"]')?.textContent)
      .toContain(en['map.missing_fields_warning'].replace('{count}', '1'))
    expect(container.querySelectorAll('[data-map-unlocated]')).toHaveLength(10)
    expect(container.querySelector('[data-map-unlocated="ITM-18"]')?.textContent)
      .toContain(en['map.missing.lng'])
    expect(container.querySelector('[data-map-unlocated="ITM-18"]')?.textContent).toContain('#18')
    expect(container.querySelector('[data-map-unlocated="ITM-14"]')?.textContent)
      .toContain(en['map.missing.both'])
    await click(container.querySelector('[data-map-unlocated="ITM-18"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-18')

    const centerBefore = container.querySelector('[data-map-canvas]')?.getAttribute('data-map-center')
    await click(cluster)
    expect(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-center')).not.toBe(centerBefore)
    await mounted.unmount()
  })

  it('zooms, fits, and falls back to grid and points when outlines are missing', async () => {
    const mounted = await mount(createElement(MapView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      outlinePaths: [],
      t,
    }))
    const { container } = mounted
    expect(container.querySelectorAll('[data-map-outline]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-map-svg] line').length).toBeGreaterThan(0)
    expect(container.querySelector('[data-map-point="ITM-15"]')).not.toBeNull()
    const canvas = container.querySelector('[data-map-canvas]') as HTMLElement
    const initialZoom = Number(canvas.getAttribute('data-map-zoom'))
    const initialCenter = canvas.getAttribute('data-map-center')

    await click(container.querySelector('[data-map-control="zoom-out"]'))
    const zoomedOut = Number(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom'))
    expect(zoomedOut).toBeLessThan(initialZoom)
    await click(container.querySelector('[data-map-control="zoom-in"]'))
    const zoomedBack = Number(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom'))
    expect(zoomedBack).toBeGreaterThan(zoomedOut)

    await click(container.querySelector('[data-map-control="fit"]'))
    expect(Number(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-zoom')))
      .toBeCloseTo(initialZoom, 1)
    expect(container.querySelector('[data-map-canvas]')?.getAttribute('data-map-center')).toBe(initialCenter)
    await mounted.unmount()
  })

  it('zooms on a cancelable native wheel event without a passive listener', async () => {
    const mounted = await mount(createElement(MapView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      t,
    }))
    const { container } = mounted
    const canvas = container.querySelector('[data-map-canvas]') as HTMLElement
    const before = Number(canvas.getAttribute('data-map-zoom'))
    let notCanceled = true
    await act(async () => {
      const event = new WheelEvent('wheel', {
        deltaY: 120,
        clientX: 400,
        clientY: 240,
        bubbles: true,
        cancelable: true,
      })
      notCanceled = canvas.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    })
    expect(notCanceled).toBe(false)
    expect(Number(canvas.getAttribute('data-map-zoom'))).toBeLessThan(before)
    await mounted.unmount()
  })

  it('renders the dedicated unlocated empty state when no item has coordinates', async () => {
    const mounted = await mount(createElement(MapView, {
      items: TEST_M3B_UNLOCATED_ITEMS,
      onOpenItem: vi.fn(),
      t,
    }))
    const { container } = mounted
    expect(container.textContent).toContain(en['map.empty_title'])
    expect(container.textContent).toContain(en['map.empty_description'])
    expect(container.querySelector('[data-map-canvas]')).toBeNull()
    expect(container.querySelectorAll('[data-map-unlocated]')).toHaveLength(2)
    await mounted.unmount()
  })

  it('renders loading, error with retry, and generic empty states', async () => {
    const onRetry = vi.fn()
    const mounted = await mount(createElement(MapView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      status: 'loading',
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-state="loading"]')).not.toBeNull()
    expect(container.textContent).toContain(en['map.loading'])

    await mounted.render(createElement(MapView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      status: 'error',
      onRetry,
      t,
    }))
    expect(container.querySelector('[data-matter-state="error"]')).not.toBeNull()
    await click(byText(container, 'button', en['state.retry']))
    expect(onRetry).toHaveBeenCalled()

    await mounted.render(createElement(MapView, {
      items: [],
      onOpenItem: vi.fn(),
      t,
    }))
    expect(container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(container.textContent).toContain(en['state.empty_title'])
    await mounted.unmount()

    const html = renderToStaticMarkup(createElement(MapView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      status: 'loading',
      t,
    }))
    expect(html).toContain('data-matter-state="loading"')
    expect(html).toContain(en['map.loading'])
  })
})
