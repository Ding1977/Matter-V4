// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { EmbeddedItemView } from '../src/client/apply/views/EmbeddedItemView.tsx'
import { createMockItemClient } from '../src/client/domain/index.ts'
import type { MatterItemViewBlock, MatterViewKind } from '../src/client/contract/index.ts'
import { click, flush, mount } from './component-harness.tsx'
import { TEST_M3B_CAPABILITIES, TEST_M3B_ITEMS } from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

function blockFor(view: MatterViewKind): MatterItemViewBlock {
  return {
    id: 'embed-m3b',
    type: 'matterItemView',
    props: {
      view,
      groupBy: 'status',
      sort: { path: 'createdAt', dir: 'asc' },
      limit: 50,
    },
  }
}

function makeClient() {
  return createMockItemClient({ items: TEST_M3B_ITEMS, capabilities: TEST_M3B_CAPABILITIES })
}

describe('EmbeddedItemView seven views', () => {
  it('renders all seven view switcher labels and legacy three projections', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: blockFor('list'),
      onViewChange: vi.fn(),
    }))
    await flush()
    await flush()
    const group = mounted.container.querySelector('[role="group"]')
    const labels = Array.from(group?.querySelectorAll('button') ?? []).map(button => button.textContent)
    expect(labels).toEqual([
      en['view.list'],
      en['view.table'],
      en['view.board'],
      en['view.progress'],
      en['view.calendar'],
      en['view.card'],
      en['view.map'],
    ])
    expect(mounted.container.querySelector('[data-matter-embed="list"]')).not.toBeNull()
    expect(mounted.container.querySelector('[data-matter-view="list"]')).not.toBeNull()
    expect(mounted.container.querySelectorAll('[data-matter-row]').length).toBeGreaterThan(0)
    await mounted.unmount()
  })

  it('switches through progress, calendar, card, and map projections without refetching', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const onViewChange = vi.fn()
    const mounted = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: blockFor('list'),
      onViewChange,
    }))
    await flush()
    await flush()
    expect(listSpy).toHaveBeenCalledTimes(1)
    const { container } = mounted

    const expectations: readonly { readonly view: MatterViewKind; readonly selector: string }[] = [
      { view: 'table', selector: '[data-matter-view="table"]' },
      { view: 'board', selector: '[data-matter-view="board"]' },
      { view: 'progress', selector: '[data-matter-view="progress"]' },
      { view: 'calendar', selector: '[data-matter-view="calendar"]' },
      { view: 'card', selector: '[data-matter-view="card"]' },
      { view: 'map', selector: '[data-matter-view="map"]' },
      { view: 'list', selector: '[data-matter-view="list"]' },
    ]
    for (const expectation of expectations) {
      await click(Array.from(container.querySelectorAll('[role="group"] button'))
        .find(button => button.textContent === en[`view.${expectation.view}`]))
      expect(onViewChange).toHaveBeenLastCalledWith(expectation.view)
      await mounted.render(createElement(EmbeddedItemView, {
        t,
        client,
        block: blockFor(expectation.view),
        onViewChange,
      }))
      expect(container.querySelector(`[data-matter-embed="${expectation.view}"]`)).not.toBeNull()
      expect(container.querySelector(expectation.selector)).not.toBeNull()
      expect(listSpy).toHaveBeenCalledTimes(1)
    }
    expect(container.querySelector('[data-progress-row]')).toBeNull()
    expect(container.querySelector('[data-matter-row]')).not.toBeNull()
    await mounted.unmount()
  })

  it('renders the progress, calendar, card, and map projections for mounted data', async () => {
    const client = makeClient()
    const mounted = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: blockFor('progress'),
      onViewChange: vi.fn(),
    }))
    await flush()
    await flush()
    expect(mounted.container.querySelector('[data-matter-embed="progress"]')).not.toBeNull()
    expect(mounted.container.querySelectorAll('[data-progress-row]').length).toBeGreaterThan(0)
    expect(mounted.container.querySelectorAll('[data-progress-bar]').length).toBeGreaterThan(0)
    await mounted.unmount()

    const card = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: blockFor('card'),
      onViewChange: vi.fn(),
    }))
    await flush()
    await flush()
    expect(card.container.querySelectorAll('[data-matter-card]').length).toBeGreaterThan(0)
    await card.unmount()

    const map = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: blockFor('map'),
      onViewChange: vi.fn(),
    }))
    await flush()
    await flush()
    expect(map.container.querySelector('[data-map-svg]')).not.toBeNull()
    expect(map.container.querySelector('[data-map-point="ITM-15"]')).not.toBeNull()
    await map.unmount()

    const calendar = await mount(createElement(EmbeddedItemView, {
      t,
      client,
      block: blockFor('calendar'),
      onViewChange: vi.fn(),
    }))
    await flush()
    await flush()
    expect(calendar.container.querySelector('[data-matter-view="calendar"]')).not.toBeNull()
    expect(calendar.container.querySelector('[data-calendar-month]')).not.toBeNull()
    await calendar.unmount()
  })
})
