// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { CalendarView } from '../src/client/apply/views/CalendarView.tsx'
import { civilDay } from '../src/client/domain/index.ts'
import { byText, click, mount, pressKey } from './component-harness.tsx'
import {
  TEST_M3B_CAPABILITIES,
  TEST_M3B_ITEMS,
  TEST_M3B_UNDATED_ITEMS,
} from './fixtures.tsx'

afterEach(() => {
  document.body.innerHTML = ''
  delete (window as { matchMedia?: unknown }).matchMedia
})

const t = createTranslator()
const TODAY = civilDay('2027-01-05') ?? 0

function mockNarrowMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('640'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

describe('CalendarView', () => {
  it('renders a Monday-first 6x7 month grid with today, chips, overflow, and the undated rail', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      descriptors: TEST_M3B_CAPABILITIES,
      onOpenItem,
      month: '2027-01',
      today: TODAY,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-view="calendar"]')).not.toBeNull()
    expect(container.querySelector('[data-calendar-month="2027-01"]')?.textContent)
      .toBe(en['calendar.month_title'].replace('{month}', en['calendar.month.1']).replace('{year}', '2027'))
    const headers = Array.from(container.querySelectorAll('[role="columnheader"]'))
    expect(headers.map(header => header.textContent)).toEqual([
      en['calendar.weekday.mon'],
      en['calendar.weekday.tue'],
      en['calendar.weekday.wed'],
      en['calendar.weekday.thu'],
      en['calendar.weekday.fri'],
      en['calendar.weekday.sat'],
      en['calendar.weekday.sun'],
    ])
    const cells = Array.from(container.querySelectorAll('[data-calendar-day]'))
    expect(cells).toHaveLength(42)
    expect(cells[0]?.getAttribute('data-calendar-day')).toBe('2026-12-28')
    expect(cells[0]?.getAttribute('data-in-month')).toBe('false')
    expect(container.querySelector('[data-calendar-day="2027-01-01"]')?.getAttribute('data-in-month')).toBe('true')
    const todayCell = container.querySelector('[data-calendar-day="2027-01-05"]')
    expect(todayCell?.getAttribute('data-today')).toBe('true')
    expect(todayCell?.getAttribute('aria-current')).toBe('date')
    expect(todayCell?.querySelector('[data-calendar-entry="ITM-12"]')).not.toBeNull()

    const milestoneChip = container.querySelector('[data-calendar-day="2027-01-01"] [data-calendar-entry="ITM-08"]')
    expect(milestoneChip?.getAttribute('data-milestone')).toBe('true')
    await click(milestoneChip)
    expect(onOpenItem).toHaveBeenCalledWith('ITM-08')

    const overflowCell = container.querySelector('[data-calendar-day="2027-01-12"]')
    expect(overflowCell?.querySelectorAll('[data-calendar-entry]')).toHaveLength(3)
    const overflow = overflowCell?.querySelector('[data-calendar-overflow="2027-01-12"]')
    expect(overflow?.textContent).toBe(en['calendar.overflow'].replace('{count}', '3'))

    expect(container.querySelectorAll('[data-calendar-undated-entry]')).toHaveLength(3)
    expect(container.querySelector('[data-calendar-undated-entry="ITM-14"]')).not.toBeNull()
    await click(container.querySelector('[data-calendar-undated-entry="ITM-14"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-14')
    await mounted.unmount()
  })

  it('opens the overflow popover, lists all entries, selects one, and closes on Escape with focus return', async () => {
    const onOpenItem = vi.fn()
    const mounted = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem,
      month: '2027-01',
      today: TODAY,
      t,
    }))
    const { container } = mounted
    const trigger = container.querySelector('[data-calendar-overflow="2027-01-12"]') as HTMLElement
    await click(trigger)
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('2027-01-12')
    expect(dialog?.querySelectorAll('[data-calendar-entry]')).toHaveLength(6)
    await click(dialog?.querySelector('[data-calendar-entry="ITM-16"]'))
    expect(onOpenItem).toHaveBeenCalledWith('ITM-16')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()

    await click(trigger)
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    await mounted.unmount()
  })

  it('navigates months, returns to today, and reports the controlled month callback', async () => {
    const onMonthChange = vi.fn()
    const mounted = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      month: '2027-02',
      onMonthChange,
      today: TODAY,
      t,
    }))
    const { container } = mounted
    await click(container.querySelector('[data-calendar-control="next"]'))
    expect(onMonthChange).toHaveBeenLastCalledWith('2027-03')
    await click(container.querySelector('[data-calendar-control="prev"]'))
    expect(onMonthChange).toHaveBeenLastCalledWith('2027-01')
    await click(container.querySelector('[data-calendar-control="today"]'))
    expect(onMonthChange).toHaveBeenLastCalledWith('2027-01')

    const local = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      month: '2027-01',
      today: TODAY,
      t,
    }))
    await click(local.container.querySelector('[data-calendar-control="next"]'))
    expect(local.container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')).toBe('2027-02')
    await click(local.container.querySelector('[data-calendar-control="prev"]'))
    await click(local.container.querySelector('[data-calendar-control="prev"]'))
    expect(local.container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')).toBe('2026-12')
    await click(local.container.querySelector('[data-calendar-control="today"]'))
    expect(local.container.querySelector('[data-calendar-month]')?.getAttribute('data-calendar-month')).toBe('2027-01')
    await local.unmount()
    await mounted.unmount()
  })

  it('switches to the day agenda list under narrow containers', async () => {
    mockNarrowMatchMedia()
    const mounted = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      month: '2027-01',
      today: TODAY,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-calendar-agenda]')).not.toBeNull()
    expect(container.querySelector('[data-calendar-day]')).toBeNull()
    const day = container.querySelector('[data-calendar-agenda-day="2027-01-12"]')
    expect(day).not.toBeNull()
    expect(day?.querySelectorAll('[data-calendar-entry]')).toHaveLength(6)
    expect(day?.textContent).toContain(en['status.in_progress'])
    expect(container.querySelector('[data-calendar-agenda-day="2027-01-05"]')?.getAttribute('data-today')).toBe('true')
    await mounted.unmount()
  })

  it('handles leap-year February dates in the grid', async () => {
    const mounted = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      month: '2024-02',
      today: civilDay('2024-02-01'),
      t,
    }))
    expect(mounted.container.querySelector('[data-calendar-day="2024-02-29"]')?.getAttribute('data-in-month')).toBe('true')
    await mounted.unmount()
  })

  it('renders loading, error with retry, generic empty, and dedicated undated empty states', async () => {
    const onRetry = vi.fn()
    const mounted = await mount(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      status: 'loading',
      today: TODAY,
      t,
    }))
    const { container } = mounted
    expect(container.querySelector('[data-matter-state="loading"]')).not.toBeNull()
    expect(container.textContent).toContain(en['calendar.loading'])
    expect(container.querySelectorAll('[aria-hidden="true"] span')).toHaveLength(42)

    await mounted.render(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      status: 'error',
      onRetry,
      today: TODAY,
      t,
    }))
    expect(container.querySelector('[data-matter-state="error"]')).not.toBeNull()
    await click(byText(container, 'button', en['state.retry']))
    expect(onRetry).toHaveBeenCalled()

    await mounted.render(createElement(CalendarView, {
      items: [],
      onOpenItem: vi.fn(),
      today: TODAY,
      t,
    }))
    expect(container.querySelector('[data-matter-state="empty"]')).not.toBeNull()
    expect(container.textContent).toContain(en['state.empty_title'])

    await mounted.render(createElement(CalendarView, {
      items: TEST_M3B_UNDATED_ITEMS,
      onOpenItem: vi.fn(),
      today: TODAY,
      t,
    }))
    expect(container.textContent).toContain(en['calendar.empty_title'])
    expect(container.textContent).toContain(en['calendar.empty_description'])
    expect(container.querySelectorAll('[data-calendar-undated-entry]')).toHaveLength(2)
    await mounted.unmount()

    const html = renderToStaticMarkup(createElement(CalendarView, {
      items: TEST_M3B_ITEMS,
      onOpenItem: vi.fn(),
      status: 'loading',
      today: TODAY,
      t,
    }))
    expect(html).toContain('data-matter-state="loading"')
    expect(html).toContain(en['calendar.loading'])
  })
})
