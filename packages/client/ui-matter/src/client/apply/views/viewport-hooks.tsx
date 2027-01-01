/**
 * Browser sizing helpers shared by the progress, calendar, and map views:
 * measured element sizes via ResizeObserver with fallback dimensions, and a
 * container-width narrow check that falls back to viewport matchMedia when
 * layout measurement is unavailable (for example in jsdom).
 *
 * @module @matter/ui-matter/client/apply/views/viewport-hooks
 */
import { useEffect, useState, type RefObject } from 'react'

/** Measured element size in CSS pixels. */
export interface ElementSize {
  /** Element width in CSS pixels. */
  readonly width: number
  /** Element height in CSS pixels. */
  readonly height: number
}

/**
 * Observe an element's client size, falling back to fixed dimensions until a
 * non-zero layout measurement is available.
 * @param ref - element reference to observe.
 * @param fallbackWidth - width used before measurement.
 * @param fallbackHeight - height used before measurement.
 * @returns current size in CSS pixels.
 */
export function useElementSize(
  ref: RefObject<HTMLElement | null>,
  fallbackWidth: number,
  fallbackHeight: number,
): ElementSize {
  const [size, setSize] = useState<ElementSize>({ width: fallbackWidth, height: fallbackHeight })
  useEffect(() => {
    const element = ref.current
    if (element === null) return
    const update = (): void => {
      const width = element.clientWidth
      const height = element.clientHeight
      if (width <= 0 && height <= 0) return
      setSize(current => {
        const nextWidth = width > 0 ? width : current.width
        const nextHeight = height > 0 ? height : current.height
        if (nextWidth === current.width && nextHeight === current.height) return current
        return { width: nextWidth, height: nextHeight }
      })
    }
    update()
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(entries => {
        const entry = entries[0]
        if (entry === undefined) return
        const width = entry.contentRect.width
        const height = entry.contentRect.height
        if (width <= 0 && height <= 0) return
        setSize(current => {
          const nextWidth = width > 0 ? width : current.width
          const nextHeight = height > 0 ? height : current.height
          if (nextWidth === current.width && nextHeight === current.height) return current
          return { width: nextWidth, height: nextHeight }
        })
      })
      observer.observe(element)
    }
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [ref])
  return size
}

/**
 * Whether an element's container width is at or below a pixel breakpoint.
 * Uses the measured element width when available and falls back to
 * `window.matchMedia` otherwise.
 * @param ref - container element reference.
 * @param maxWidth - inclusive breakpoint in CSS pixels.
 * @returns true when the container is narrow.
 */
export function useNarrowContainer(ref: RefObject<HTMLElement | null>, maxWidth: number): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const element = ref.current
    const update = (): void => {
      const width = element?.clientWidth ?? 0
      if (width > 0) {
        setNarrow(width <= maxWidth)
        return
      }
      if (typeof window.matchMedia === 'function') {
        setNarrow(window.matchMedia(`(max-width: ${String(maxWidth)}px)`).matches)
      }
    }
    update()
    let observer: ResizeObserver | undefined
    if (element !== null && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(entries => {
        const entry = entries[0]
        if (entry === undefined) return
        const width = entry.contentRect.width
        if (width > 0) setNarrow(width <= maxWidth)
      })
      observer.observe(element)
    }
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [ref, maxWidth])
  return narrow
}
