/**
 * Anchored portal popover used by the list toolbar panels. The panel is
 * portaled to the body with fixed positioning so scrolling containers and
 * overflow rules on the Matter pane cannot clip it. It aligns to the trigger's
 * end edge, clamps inside the viewport, flips above the trigger when below
 * runs out of room, closes on outside pointerdown or Escape, and returns focus
 * to the trigger on Escape. The panel body uses the shared MenuSurface material
 * and the panel elevation token.
 *
 * @module @matter/ui-matter/client/apply/views/Popover
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './popover.module.css'

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Props the popover receives. */
export interface PopoverProps {
  /** Whether the panel is open. */
  readonly open: boolean
  /** Open or close request from the trigger, outside pointer, or Escape. */
  readonly onOpenChange: (open: boolean) => void
  /** Accessible name of the dialog panel. */
  readonly label: string
  /** Desired panel width in pixels; clamped to the viewport. */
  readonly width?: number
  /** Horizontal alignment against the trigger. */
  readonly align?: 'start' | 'end'
  /** Trigger renderer; receives the click toggle. */
  readonly trigger: (toggle: () => void) => ReactNode
  /** Panel content. */
  readonly children: ReactNode
  /** Focus the first focusable control in the panel on open instead of the panel itself. */
  readonly autoFocusFirst?: boolean
}

/** Computed fixed position of the open panel. */
interface Position {
  readonly top?: number
  readonly bottom?: number
  readonly left: number
  readonly width: number
  readonly maxHeight: number
}

/**
 * Render an anchored popover panel in a body portal.
 * @param props - open state, trigger renderer, width, label, and panel content.
 * @returns the trigger and, when open, the portaled panel.
 */
export function Popover({
  open,
  onOpenChange,
  label,
  width = 340,
  align = 'end',
  trigger,
  children,
  autoFocusFirst = false,
}: PopoverProps): ReactNode {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<Position | null>(null)

  useIsomorphicLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    const update = (): void => {
      const anchor = anchorRef.current
      if (anchor === null) return
      const rect = anchor.getBoundingClientRect()
      const viewportWidth = window.innerWidth
      const viewportHeight = window.innerHeight
      const panelWidth = Math.min(width, viewportWidth - 16)
      const rawLeft = align === 'end' ? rect.right - panelWidth : rect.left
      const left = Math.max(8, Math.min(rawLeft, viewportWidth - panelWidth - 8))
      const spaceBelow = viewportHeight - rect.bottom - 8
      const spaceAbove = rect.top - 8
      const flip = spaceBelow < 300 && spaceAbove > spaceBelow
      const maxHeight = Math.max(120, Math.min(520, flip ? spaceAbove : spaceBelow))
      if (flip) setPosition({ bottom: viewportHeight - rect.top + 6, left, width: panelWidth, maxHeight })
      else setPosition({ top: rect.bottom + 6, left, width: panelWidth, maxHeight })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, width, align])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) === true) return
      if (anchorRef.current?.contains(target) === true) return
      // Select menus portal their list surface to the body; a choice inside
      // one must not dismiss the owning popover before the click selects it.
      if (target instanceof Element && target.closest('[data-menu-material], [data-menu-backing]') !== null) return
      onOpenChange(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.stopPropagation()
      onOpenChange(false)
      anchorRef.current?.querySelector<HTMLElement>('button')?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onOpenChange])

  useEffect(() => {
    if (!open || position === null) return
    const panel = panelRef.current
    if (panel === null || panel.contains(document.activeElement)) return
    const first = autoFocusFirst ? panel.querySelector<HTMLElement>('button:not([disabled]), [href], input, select, textarea') : null
    ;(first ?? panel).focus({ preventScroll: true })
  }, [open, position, autoFocusFirst])

  const style: CSSProperties = position === null
    ? {}
    : {
      left: position.left,
      width: position.width,
      maxHeight: position.maxHeight,
      ...(position.bottom === undefined ? { top: position.top } : { bottom: position.bottom }),
    }

  return (
    <>
      <span ref={anchorRef} className={css.anchor}>{trigger(() => { onOpenChange(!open) })}</span>
      {open && position !== null
        ? createPortal(
          <MenuSurface
            ref={panelRef}
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            className={css.surface}
            style={style}
          >
            {children}
          </MenuSurface>,
          document.body,
        )
        : null}
    </>
  )
}
