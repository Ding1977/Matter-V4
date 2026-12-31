/**
 * jsdom component test helpers: mount and unmount React roots, click targets,
 * type into controlled inputs, dispatch keys, and flush pending promises.
 */
import { act, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'

interface ReactActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}

;(globalThis as ReactActEnvironment).IS_REACT_ACT_ENVIRONMENT = true

/** Mounted component root and its container element. */
export interface Mounted {
  /** Container element appended to the document body. */
  readonly container: HTMLDivElement
  /** Render or rerender the root with one element. */
  readonly render: (element: ReactElement) => Promise<void>
  /** Unmount the root and remove its container. */
  readonly unmount: () => Promise<void>
}

/**
 * Mount one React element into a fresh container.
 * @param element - element to render.
 * @returns the mounted root controls.
 */
export async function mount(element: ReactElement): Promise<Mounted> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    container,
    render: async (next) => { await act(async () => { root.render(next) }) },
    unmount: async () => {
      await act(async () => { root.unmount() })
      container.remove()
    },
  }
}

/** Flush pending promises and timers inside an act() boundary. */
export async function flush(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

/**
 * Click one element inside act().
 * @param element - element to activate.
 */
export async function click(element: Element | null | undefined): Promise<void> {
  if (element === null || element === undefined) throw new Error('click target missing')
  if (!(element instanceof HTMLElement)) throw new Error('click target is not an element')
  await act(async () => { element.click() })
}

/**
 * Set a controlled text input value and dispatch the input event inside act().
 * @param input - native input element.
 * @param value - next text value.
 */
export async function type(input: HTMLInputElement | null, value: string): Promise<void> {
  if (input === null) throw new Error('input missing')
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/**
 * Dispatch a cancelable keydown event inside act().
 * @param target - event target, usually document or an element.
 * @param key - key value such as Escape.
 */
export async function pressKey(target: EventTarget, key: string): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}

/**
 * Dispatch a bubbling pointerdown event inside act().
 * @param target - event target.
 */
export async function pointerDown(target: EventTarget | null | undefined): Promise<void> {
  if (target === null || target === undefined) throw new Error('pointer target missing')
  await act(async () => {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
}

/**
 * Find the first element matching a selector whose text contains a label.
 * @param root - query root.
 * @param selector - CSS selector.
 * @param text - visible text fragment.
 * @returns the first matching element, or undefined.
 */
export function byText<T extends Element = HTMLElement>(
  root: ParentNode | null | undefined,
  selector: string,
  text: string,
): T | undefined {
  if (root === null || root === undefined) return undefined
  return Array.from(root.querySelectorAll<T>(selector)).find(element => element.textContent?.includes(text))
}

/** Create an isolated in-memory view-state storage for one test. */
export function memoryStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void } {
  const values = new Map<string, string>()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  }
}
