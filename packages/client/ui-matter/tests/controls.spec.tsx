// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, en } from '../src/client/apply/locale.ts'
import { Popover } from '../src/client/apply/views/Popover.tsx'
import { SearchField } from '../src/client/apply/views/SearchField.tsx'
import { SelectMenu } from '../src/client/apply/views/SelectMenu.tsx'
import { byText, click, mount, pointerDown, pressKey, type } from './component-harness.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

const t = createTranslator()

describe('SelectMenu', () => {
  it('opens the menu, selects an option, and closes on Escape', async () => {
    const onChange = vi.fn()
    const mounted = await mount(createElement(SelectMenu, {
      label: 'Status',
      value: 'open',
      options: [
        { value: 'open', label: 'Open' },
        { value: 'done', label: 'Done' },
        { value: 'canceled', label: 'Canceled', disabled: true },
      ],
      onChange,
    }))

    const trigger = mounted.container.querySelector('button[aria-label="Status"]')
    expect(trigger?.getAttribute('aria-expanded')).toBe('false')
    await click(trigger)
    expect(trigger?.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    expect(byText(document.body, '[role="menuitem"]', 'Canceled')?.hasAttribute('disabled')).toBe(true)

    await click(byText(document.body, '[role="menuitem"]', 'Done'))
    expect(onChange).toHaveBeenCalledWith('done')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()

    await click(trigger)
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    await mounted.unmount()
  })

  it('stays closed when disabled', async () => {
    const onChange = vi.fn()
    const mounted = await mount(createElement(SelectMenu, {
      label: 'Status',
      value: 'open',
      options: [{ value: 'open', label: 'Open' }],
      onChange,
      disabled: true,
    }))
    const trigger = mounted.container.querySelector('button[aria-label="Status"]')
    expect(trigger?.hasAttribute('disabled')).toBe(true)
    await click(trigger)
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    await mounted.unmount()
  })
})

function PopoverHarness() {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Panel"
      trigger={toggle => (
        <button type="button" onClick={toggle}>Open panel</button>
      )}
    >
      <div data-panel-content="">Panel content</div>
    </Popover>
  )
}

describe('Popover', () => {
  it('opens, focuses the panel, closes on Escape, and restores trigger focus', async () => {
    const mounted = await mount(createElement(PopoverHarness))
    const trigger = byText(mounted.container, 'button', 'Open panel')
    await click(trigger)
    const dialog = document.body.querySelector('[role="dialog"][aria-label="Panel"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.querySelector('[data-panel-content]')).not.toBeNull()
    expect(document.activeElement).toBe(dialog)
    await pressKey(document, 'Escape')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    await mounted.unmount()
  })

  it('closes on outside pointerdown but ignores pointerdown inside', async () => {
    const mounted = await mount(createElement(PopoverHarness))
    const trigger = byText(mounted.container, 'button', 'Open panel')
    await click(trigger)
    const dialog = document.body.querySelector('[role="dialog"]')
    await pointerDown(dialog?.querySelector('[data-panel-content]'))
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await pointerDown(document.body)
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    await mounted.unmount()
  })
})

describe('SearchField', () => {
  it('reports typed text and clears through the clear button', async () => {
    const onChange = vi.fn()
    const onClear = vi.fn()
    const mounted = await mount(createElement(SearchField, {
      label: t('toolbar.search_label'),
      placeholder: t('toolbar.search_placeholder'),
      value: '',
      onChange,
      clearLabel: t('toolbar.search_clear'),
      onClear,
    }))
    const input = mounted.container.querySelector('input')
    expect(input?.getAttribute('aria-label')).toBe(en['toolbar.search_label'])
    expect(input?.getAttribute('placeholder')).toBe(en['toolbar.search_placeholder'])
    expect(mounted.container.querySelector('button[aria-label="Clear search"]')).toBeNull()
    await type(input, 'sse')
    expect(onChange).toHaveBeenCalledWith('sse')

    await mounted.render(createElement(SearchField, {
      label: t('toolbar.search_label'),
      placeholder: t('toolbar.search_placeholder'),
      value: 'sse',
      onChange,
      clearLabel: t('toolbar.search_clear'),
      onClear,
    }))
    await click(mounted.container.querySelector('button[aria-label="Clear search"]'))
    expect(onClear).toHaveBeenCalled()
    await mounted.unmount()
  })
})
