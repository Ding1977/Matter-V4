/**
 * Saved-view toolbar: pill tabs for each saved view, a plus button to clone
 * the active view into a new tab, inline rename on double click or menu, and
 * a context menu with rename, set-as-default, and delete actions.
 *
 * @module @matter/ui-matter/client/apply/views/SavedViewTabs
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  IconPlusOutlineRegular,
  MenuSurface,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MatterSavedView } from '../../contract/index.ts'
import type { Translate } from '../locale.ts'
import css from './saved-views.module.css'

/** Props of the saved-view tab strip. */
export interface SavedViewTabsProps {
  /** Saved views in tab order. */
  readonly views: readonly MatterSavedView[]
  /** Active saved-view id. */
  readonly activeId: string
  /** Personal default view id, if set. */
  readonly defaultViewId?: string | undefined
  /** Switch to one saved view. */
  readonly onSelect: (id: string) => void
  /** Create a new view cloned from the active one; returns its id and initial name. */
  readonly onAdd: () => { readonly id: string; readonly name: string }
  /** Rename one view. */
  readonly onRename: (id: string, name: string) => void
  /** Delete one non-builtin view. */
  readonly onDelete: (id: string) => void
  /** Mark one view as the personal default. */
  readonly onSetDefault: (id: string) => void
  /** Matter translator. */
  readonly t: Translate
}

interface MenuState {
  readonly id: string
  readonly anchor: HTMLElement
  readonly returnFocus: HTMLElement | null
  readonly left: number
  readonly top: number
}

interface RenameState {
  readonly id: string
  readonly draft: string
}

const MENU_WIDTH = 184

function menuPosition(anchor: HTMLElement): { left: number; top: number } {
  const rect = anchor.getBoundingClientRect()
  const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight
  const left = Math.max(8, Math.min(rect.left, viewportWidth - MENU_WIDTH - 8))
  const estimatedHeight = 120
  const below = rect.bottom + 4
  const top = below + estimatedHeight > viewportHeight - 8 && rect.top - estimatedHeight - 4 >= 8
    ? rect.top - estimatedHeight - 4
    : Math.min(below, Math.max(8, viewportHeight - estimatedHeight - 8))
  return { left, top }
}

/**
 * Render the saved-view tabs and their context menu.
 * @param props - views, active/default ids, callbacks, and translator.
 * @returns the saved-view tab strip.
 */
export function SavedViewTabs({
  views,
  activeId,
  defaultViewId,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onSetDefault,
  t,
}: SavedViewTabsProps): ReactNode {
  const [editing, setEditing] = useState<RenameState | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const renameRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const tabRefs = useRef(new Map<string, HTMLButtonElement>())
  const pendingFocusRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (editing === null) {
      const target = pendingFocusRef.current
      if (target === undefined) return
      pendingFocusRef.current = undefined
      tabRefs.current.get(target)?.focus()
      return
    }
    const input = renameRef.current
    if (input === null) return
    input.focus()
    input.select()
  }, [editing?.id])

  useEffect(() => {
    if (menu === null) return
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])')
    ;(first ?? menuRef.current)?.focus()
  }, [menu?.id])

  useEffect(() => {
    if (menu === null) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuRef.current?.contains(target) === true) return
      if (menu.anchor.contains(target)) return
      setMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      closeMenu(true)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  })

  const startRename = (view: MatterSavedView): void => {
    setMenu(null)
    setEditing({ id: view.id, draft: view.name })
  }

  const commitRename = (): void => {
    if (editing === null) return
    const view = views.find(entry => entry.id === editing.id)
    const trimmed = editing.draft.trim()
    if (view !== undefined && trimmed !== '' && trimmed !== view.name) onRename(editing.id, trimmed)
    pendingFocusRef.current = editing.id
    setEditing(null)
  }

  const cancelRename = (): void => {
    if (editing === null) return
    pendingFocusRef.current = editing.id
    setEditing(null)
  }

  const closeMenu = (returnFocus: boolean): void => {
    const returnTarget = menu?.returnFocus
    setMenu(null)
    if (returnFocus && returnTarget !== null && returnTarget !== undefined && returnTarget.isConnected) {
      returnTarget.focus()
    }
  }

  const openMenu = (view: MatterSavedView, anchor: HTMLElement, returnFocus: HTMLElement | null): void => {
    const position = menuPosition(anchor)
    setEditing(null)
    setMenu({ id: view.id, anchor, returnFocus, ...position })
  }

  const createView = (): void => {
    const created = onAdd()
    setEditing({ id: created.id, draft: created.name })
  }

  const moveTab = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number | undefined
    if (event.key === 'ArrowLeft') next = (index + views.length - 1) % views.length
    else if (event.key === 'ArrowRight') next = (index + 1) % views.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = views.length - 1
    if (next === undefined) return
    event.preventDefault()
    const target = views[next]
    if (target === undefined) return
    onSelect(target.id)
    tabRefs.current.get(target.id)?.focus()
  }

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, view: MatterSavedView, index: number): void => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      openMenu(view, event.currentTarget, event.currentTarget)
      return
    }
    moveTab(event, index)
  }

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [],
    )
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu(true)
      return
    }
    if (items.length === 0) return
    const active = document.activeElement
    const index = items.findIndex(item => item === active)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      let next = 0
      if (event.key === 'End') next = items.length - 1
      else if (event.key === 'Home') next = 0
      else if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length
      else next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length
      items[next]?.focus()
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const target = document.activeElement
      if (target instanceof HTMLButtonElement && menuRef.current?.contains(target) === true) target.click()
    }
  }

  const menuView = menu === null ? undefined : views.find(view => view.id === menu.id)

  return (
    <div className={css.root} data-view-tabs="">
      <div className={css.tabs} role="tablist" aria-label={t('views.label')}>
        {views.map((view, index) => {
          const active = view.id === activeId
          const isDefault = view.id === defaultViewId
          if (editing?.id === view.id) {
            return (
              <input
                key={view.id}
                ref={renameRef}
                type="text"
                className={css.renameInput}
                data-view-rename-input={view.id}
                aria-label={t('views.rename_label')}
                value={editing.draft}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  setEditing(current => (current?.id === view.id
                    ? { ...current, draft: value }
                    : current))
                }}
                onBlur={commitRename}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitRename()
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    cancelRename()
                  }
                }}
              />
            )
          }
          return (
            <div key={view.id} className={css.tabWrap} data-active={active ? 'true' : 'false'}>
              <button
                ref={(element) => {
                  if (element === null) tabRefs.current.delete(view.id)
                  else tabRefs.current.set(view.id, element)
                }}
                type="button"
                role="tab"
                id={'matter-saved-view-' + view.id}
                className={clsx(css.tab, active && css.tabActive)}
                data-view-tab={view.id}
                data-view-default={isDefault ? 'true' : 'false'}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                title={isDefault ? t('views.default_badge') : undefined}
                onClick={() => { onSelect(view.id) }}
                onDoubleClick={() => { startRename(view) }}
                onContextMenu={(event: ReactMouseEvent<HTMLButtonElement>) => {
                  event.preventDefault()
                  openMenu(view, event.currentTarget, event.currentTarget)
                }}
                onKeyDown={(event) => { handleTabKeyDown(event, view, index) }}
              >
                <span>{view.name}</span>
                {isDefault
                  ? <span className={css.defaultDot} data-view-default-dot="" aria-hidden="true" />
                  : null}
              </button>
              {active
                ? (
                  <button
                    type="button"
                    className={css.moreBtn}
                    data-view-more={view.id}
                    aria-label={t('views.more', { name: view.name })}
                    aria-haspopup="menu"
                    aria-expanded={menu?.id === view.id}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (menu?.id === view.id) closeMenu(true)
                      else openMenu(view, event.currentTarget, event.currentTarget)
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                      <circle cx="3" cy="7" r="1.1" />
                      <circle cx="7" cy="7" r="1.1" />
                      <circle cx="11" cy="7" r="1.1" />
                    </svg>
                  </button>
                )
                : null}
            </div>
          )
        })}
      </div>
      <button
        type="button"
        className={css.addBtn}
        data-view-add=""
        aria-label={t('views.new')}
        title={t('views.new_hint')}
        onClick={createView}
      >
        <IconPlusOutlineRegular size={14} />
      </button>
      {menu !== null && menuView !== undefined
        ? createPortal((
          <MenuSurface
            ref={menuRef}
            role="menu"
            aria-label={t('views.menu_label')}
            tabIndex={-1}
            className={css.menu}
            style={{ left: menu.left, top: menu.top, width: MENU_WIDTH }}
            onKeyDown={handleMenuKeyDown}
          >
            <button
              type="button"
              role="menuitem"
              className={css.menuItem}
              data-view-action="rename"
              onClick={() => { startRename(menuView) }}
            >
              {t('views.rename')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={css.menuItem}
              data-view-action="default"
              aria-disabled={menuView.id === defaultViewId ? 'true' : undefined}
              onClick={() => {
                if (menuView.id === defaultViewId) return
                onSetDefault(menuView.id)
                closeMenu(true)
              }}
            >
              {menuView.id === defaultViewId ? t('views.default_badge') : t('views.set_default')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={css.menuItem}
              data-view-action="delete"
              aria-disabled={menuView.builtin === true ? 'true' : undefined}
              onClick={() => {
                if (menuView.builtin === true) return
                onDelete(menuView.id)
                setMenu(null)
              }}
            >
              {t('views.delete')}
            </button>
          </MenuSurface>
        ), document.body)
        : null}
    </div>
  )
}
