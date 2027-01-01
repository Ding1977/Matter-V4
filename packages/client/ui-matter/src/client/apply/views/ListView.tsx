/**
 * List view: status-grouped rows at 36px (30px compact) with seven-state status
 * glyph buttons, inline status menu, inline title rename, right-aligned fixed
 * metadata columns, persisted group collapse, group create actions, and loading,
 * empty, filtered-empty, and error states.
 *
 * @module @matter/ui-matter/client/apply/views/ListView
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
import {
  ALLOWED_TRANSITIONS,
  type CapabilityDescriptor,
  type Item,
  type ItemStatus,
  type ItemView,
  type MatterViewState,
} from '../../contract/index.ts'
import {
  LIST_PROPERTY_ORDER,
  PRIORITY_FIELD_PATH,
  STATUS_GROUP_ORDER,
  collapsedGroupKey,
  formatItemNumber,
  toListViewModel,
  type ListRowViewModel,
} from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { PriorityGlyph } from './PriorityGlyph.tsx'
import { StateBox } from './StateBox.tsx'
import { StatusGlyph } from './StatusGlyph.tsx'
import {
  formatShortDate,
  isItemStatus,
  isPriorityLevel,
  priorityLabel,
  statusLabel,
} from './view-helpers.tsx'
import css from './list-view.module.css'

/** Props the list view receives. */
export interface ListViewProps {
  /** Items in display order. */
  readonly items: readonly ItemView[]
  /** Active view state for grouping, density, properties, and collapse state. */
  readonly viewState: MatterViewState
  /** Capability descriptors for empty enum groups. */
  readonly descriptors: readonly CapabilityDescriptor[]
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected row id. */
  readonly selectedId?: string
  /** Surface state; defaults to ready. */
  readonly status?: 'loading' | 'ready' | 'error'
  /** Retry callback for the error state. */
  readonly onRetry?: () => void
  /** Marks the list busy without clearing rows during refresh. */
  readonly busy?: boolean
  /** Localized row errors keyed by item id. */
  readonly rowErrors?: Readonly<Record<string, string>>
  /** Save one status transition; resolves true on success. Omitted renders a read-only glyph. */
  readonly onUpdateStatus?: (item: Item, target: ItemStatus) => Promise<boolean>
  /** Save one inline title edit; resolves true on success. Omitted disables inline rename. */
  readonly onUpdateTitle?: (item: Item, title: string) => Promise<boolean>
  /** Persist a group collapse toggle; omitted keeps collapse local to this component. */
  readonly onToggleGroup?: (key: string) => void
  /** Create an item in one status group; omitted hides group add buttons. */
  readonly onCreateInGroup?: (status: ItemStatus) => void
  /** Matter translator. */
  readonly t: Translate
}

interface StatusMenuProps {
  readonly current: ItemStatus
  readonly anchor: HTMLElement
  readonly pending: boolean
  readonly onSelect: (target: ItemStatus) => void
  readonly onClose: (returnFocus: boolean) => void
  readonly t: Translate
}

interface MenuPosition {
  readonly left: number
  readonly top: number
  readonly width: number
}

/**
 * Render the row status menu in a body portal with menu keyboard semantics.
 * @param props - current status, anchor button, pending flag, callbacks, translator.
 * @returns the menu surface.
 */
function StatusMenu({ current, anchor, pending, onSelect, onClose, t }: StatusMenuProps): ReactNode {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<MenuPosition>({ left: 8, top: 4, width: 208 })
  const targets = STATUS_GROUP_ORDER.filter(status => ALLOWED_TRANSITIONS[current].includes(status))

  useEffect(() => {
    const rect = anchor.getBoundingClientRect()
    const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth
    const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight
    const width = Math.min(208, viewportWidth - 16)
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8))
    const estimatedHeight = 8 + (targets.length + 1) * 30 + (targets.length > 0 ? 9 : 0)
    const below = rect.bottom + 4
    const top = below + estimatedHeight > viewportHeight - 8 && rect.top - estimatedHeight - 4 >= 8
      ? rect.top - estimatedHeight - 4
      : Math.min(below, Math.max(8, viewportHeight - estimatedHeight - 8))
    setPosition({ left, top, width })
  }, [anchor, targets.length])

  useEffect(() => {
    const menu = menuRef.current
    if (menu === null) return
    const first = menu.querySelector<HTMLButtonElement>('[role="menuitemradio"]')
    ;(first ?? menu).focus()
  }, [])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuRef.current?.contains(target) === true) return
      if (anchor.contains(target)) return
      onClose(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      onClose(true)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [anchor, onClose])

  const items = (): HTMLButtonElement[] =>
    Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const buttons = items()
    if (buttons.length === 0) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const active = document.activeElement
      const index = buttons.findIndex(button => button === active)
      let next = 0
      if (event.key === 'End') next = buttons.length - 1
      else if (event.key === 'Home') next = 0
      else if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % buttons.length
      else next = index < 0 ? buttons.length - 1 : (index - 1 + buttons.length) % buttons.length
      buttons[next]?.focus()
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (pending) return
      const active = document.activeElement
      if (!(active instanceof HTMLButtonElement)) return
      if (active.getAttribute('aria-disabled') === 'true') return
      const target = active.getAttribute('data-status-target')
      if (target !== null && isItemStatus(target)) onSelect(target)
    }
  }

  return createPortal((
    <MenuSurface
      ref={menuRef}
      role="menu"
      aria-label={t('list.status_menu_label')}
      tabIndex={-1}
      className={css.statusMenu}
      style={{ left: position.left, top: position.top, width: position.width }}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        role="menuitemradio"
        aria-checked="true"
        aria-disabled="true"
        className={css.statusItem}
        data-status-target={current}
        onClick={(event) => {
          event.preventDefault()
        }}
      >
        <span className={css.statusItemGlyph}><StatusGlyph status={current} /></span>
        <span className={css.statusItemLabel}>{statusLabel(t, current)}</span>
        <span className={css.statusCheck} aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M2 6.3 4.8 9 10 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>
      {targets.length === 0
        ? null
        : <div className={css.statusMenuSep} role="separator" />}
      {targets.map(target => (
        <button
          key={target}
          type="button"
          role="menuitemradio"
          aria-checked="false"
          aria-disabled={pending ? 'true' : undefined}
          className={css.statusItem}
          data-status-target={target}
          onClick={() => {
            if (!pending) onSelect(target)
          }}
        >
          <span className={css.statusItemGlyph}><StatusGlyph status={target} /></span>
          <span className={css.statusItemLabel}>{statusLabel(t, target)}</span>
        </button>
      ))}
    </MenuSurface>
  ), document.body)
}

/**
 * Render the list view with grouping, collapsible headers, inline edits, and states.
 * @param props - items, view state, descriptors, callbacks, and translator.
 * @returns the list element.
 */
export function ListView({
  items,
  viewState,
  descriptors,
  onOpenItem,
  selectedId,
  status = 'ready',
  onRetry,
  busy = false,
  rowErrors,
  onUpdateStatus,
  onUpdateTitle,
  onToggleGroup,
  onCreateInGroup,
  t,
}: ListViewProps): ReactNode {
  const [localCollapsed, setLocalCollapsed] = useState<readonly string[]>([])
  const [menuState, setMenuState] = useState<{ id: string; anchor: HTMLElement } | null>(null)
  const [menuPending, setMenuPending] = useState(false)
  const [editing, setEditing] = useState<{ id: string; draft: string; error?: string; pending: boolean } | null>(null)
  const [pendingFocus, setPendingFocus] = useState<{ kind: 'status' | 'hit'; id: string } | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)
  const editInputRef = useRef<HTMLInputElement>(null)
  const statusRefs = useRef(new Map<string, HTMLButtonElement>())
  const hitRefs = useRef(new Map<string, HTMLButtonElement>())
  const composingRef = useRef(false)
  const skipBlurRef = useRef(false)
  const saveInFlightRef = useRef(false)
  const openTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    if (openTimerRef.current !== undefined) window.clearTimeout(openTimerRef.current)
  }, [])

  useEffect(() => {
    if (pendingFocus === undefined) return
    const target = pendingFocus.kind === 'status'
      ? statusRefs.current.get(pendingFocus.id)
      : hitRefs.current.get(pendingFocus.id)
    target?.focus()
    setPendingFocus(undefined)
  }, [pendingFocus, items, viewState.groupBy, viewState.collapsedGroups])

  useEffect(() => {
    if (editing === null) return
    const input = editInputRef.current
    if (input === null) return
    input.focus()
    input.select()
  }, [editing?.id])

  const itemById = new Map(items.map(item => [item.id, item]))
  const model = toListViewModel(items, {
    groupBy: viewState.groupBy,
    includeEmptyGroups: viewState.showEmptyGroups,
    descriptors,
    listProperties: viewState.listProperties,
  })
  const storedCollapsed = onToggleGroup === undefined ? localCollapsed : viewState.collapsedGroups
  const isCollapsed = (key: string): boolean => storedCollapsed.includes(collapsedGroupKey(viewState.groupBy, key))

  if (status === 'loading') return <StateBox kind="loading" page compact={viewState.compact} t={t} />
  if (status === 'error') {
    return <StateBox kind="error" page t={t} actionLabel={t('state.retry')} onAction={onRetry} />
  }
  if (items.length === 0) {
    return (
      <StateBox
        kind="empty"
        page
        t={t}
        title={t('state.empty_title')}
        description={t('state.empty_description')}
      />
    )
  }

  const cancelScheduledOpen = (): void => {
    if (openTimerRef.current !== undefined) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = undefined
    }
  }

  const scheduleOpen = (id: string): void => {
    cancelScheduledOpen()
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = undefined
      onOpenItem(id)
    }, 250)
  }

  const startEdit = (item: Item): void => {
    if (onUpdateTitle === undefined) return
    cancelScheduledOpen()
    setMenuState(null)
    skipBlurRef.current = false
    setEditing({ id: item.id, draft: item.title, pending: false })
  }

  const cancelEdit = (id: string): void => {
    setEditing(current => (current?.id === id ? null : current))
    setPendingFocus({ kind: 'hit', id })
  }

  const saveEdit = async (item: Item): Promise<void> => {
    if (editing === null || editing.id !== item.id || editing.pending || saveInFlightRef.current) return
    const current = editing
    const trimmed = current.draft.trim()
    if (trimmed.length === 0) {
      setEditing({ ...current, error: t('list.create_title_required') })
      return
    }
    if (trimmed.length > 500) {
      setEditing({ ...current, error: t('list.create_title_too_long') })
      return
    }
    if (trimmed === item.title) {
      setEditing(entry => (entry?.id === item.id ? null : entry))
      setPendingFocus({ kind: 'hit', id: item.id })
      return
    }
    if (onUpdateTitle === undefined) return
    saveInFlightRef.current = true
    setEditing({ ...current, error: undefined, pending: true })
    try {
      const saved = await onUpdateTitle(item, trimmed)
      if (saved) {
        setEditing(entry => (entry?.id === item.id ? null : entry))
        setPendingFocus({ kind: 'hit', id: item.id })
      } else {
        setEditing(entry => (entry?.id === item.id ? { ...entry, pending: false } : entry))
      }
    } finally {
      saveInFlightRef.current = false
    }
  }

  const closeMenu = (returnFocus: boolean): void => {
    const id = menuState?.id
    setMenuState(null)
    setMenuPending(false)
    if (returnFocus && id !== undefined) setPendingFocus({ kind: 'status', id })
  }

  const selectStatus = async (target: ItemStatus): Promise<void> => {
    if (menuState === null || menuPending) return
    const item = itemById.get(menuState.id)
    if (item === undefined) return
    if (onUpdateStatus === undefined) return
    setMenuPending(true)
    try {
      await onUpdateStatus(item, target)
    } finally {
      setMenuPending(false)
      setMenuState(null)
      setPendingFocus({ kind: 'status', id: item.id })
    }
  }

  const toggleGroup = (key: string): void => {
    if (onToggleGroup !== undefined) {
      onToggleGroup(key)
      return
    }
    const fullKey = collapsedGroupKey(viewState.groupBy, key)
    setLocalCollapsed(current => (current.includes(fullKey)
      ? current.filter(entry => entry !== fullKey)
      : [...current, fullKey]))
  }

  const renderTrailing = (row: ListRowViewModel): ReactNode => LIST_PROPERTY_ORDER.map(property => {
    if (!viewState.listProperties.includes(property)) return null
    if (property === 'assignee') {
      const assignee = row.assignee
      if (assignee === undefined) {
        return <span key={property} className={css.propCell} data-row-property={property} data-empty="true" aria-hidden="true" />
      }
      return (
        <span
          key={property}
          className={clsx(css.propCell, css.assigneePill)}
          data-row-property={property}
          title={t('field.assignee')}
        >
          {assignee}
        </span>
      )
    }
    if (property === 'schedule') {
      if (row.schedule === undefined) {
        return <span key={property} className={css.propCell} data-row-property={property} data-empty="true" aria-hidden="true" />
      }
      return (
        <span key={property} className={css.propCell} data-row-property={property} title={t('field.schedule')}>
          {row.schedule}
        </span>
      )
    }
    if (property === 'progress') {
      if (row.progress === undefined) {
        return <span key={property} className={css.propCell} data-row-property={property} data-empty="true" aria-hidden="true" />
      }
      return (
        <span key={property} className={css.propCell} data-row-property={property} title={t('field.progress')}>
          {row.progress}
        </span>
      )
    }
    const timestamp = property === 'updatedAt' ? row.updatedAt : row.createdAt
    if (timestamp === undefined) {
      return <span key={property} className={css.propCell} data-row-property={property} data-empty="true" aria-hidden="true" />
    }
    const date = formatShortDate(timestamp)
    if (date === '') {
      return <span key={property} className={css.propCell} data-row-property={property} data-empty="true" aria-hidden="true" />
    }
    const label = property === 'updatedAt'
      ? t('list.updated_at', { date })
      : t('list.created_at', { date })
    return (
      <span
        key={property}
        className={clsx(css.propCell, css.dateCell)}
        data-row-property={property}
        title={label}
        aria-label={label}
      >
        {date}
      </span>
    )
  })

  const openMenu = (item: Item, anchor: HTMLElement, event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation()
    if (menuState?.id === item.id) {
      closeMenu(true)
      return
    }
    cancelScheduledOpen()
    setEditing(null)
    setMenuPending(false)
    setMenuState({ id: item.id, anchor })
  }

  const renderRow = (row: ListRowViewModel): ReactNode => {
    const item = itemById.get(row.id)
    if (item === undefined) return null
    const editingThis = editing?.id === row.id
    const statusText = statusLabel(t, row.status)
    const statusButtonLabel = t('list.status_button_label', { status: statusText })
    const menuOpen = menuState?.id === row.id
    const rowError = editingThis && editing.error !== undefined
      ? editing.error
      : rowErrors?.[row.id]
    return (
      <li key={row.id} className={css.rowItem}>
        <div
          className={clsx(css.row, viewState.compact && css.compact)}
          data-matter-row={row.id}
          data-selected={selectedId === row.id ? 'true' : 'false'}
          onClick={() => {
            if (editingThis || menuState !== null) return
            onOpenItem(row.id)
          }}
        >
          <span className={css.rowIndent} data-row-indent="" aria-hidden="true" />
          <span
            className={css.prioritySlot}
            data-row-priority={row.priority}
            title={t('priority.slot_label', { priority: priorityLabel(t, row.priority) })}
            aria-label={t('priority.slot_label', { priority: priorityLabel(t, row.priority) })}
          >
            <PriorityGlyph priority={row.priority} />
          </span>
          {onUpdateStatus === undefined
            ? (
              <span className={css.statusSlot} data-status-slot={row.id}>
                <StatusGlyph status={row.status} />
              </span>
            )
            : (
              <button
                ref={(element) => {
                  if (element === null) statusRefs.current.delete(row.id)
                  else statusRefs.current.set(row.id, element)
                }}
                type="button"
                className={css.statusBtn}
                data-status-button={row.id}
                aria-label={statusButtonLabel}
                title={statusButtonLabel}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={(event) => {
                  openMenu(item, event.currentTarget, event)
                }}
              >
                <StatusGlyph status={row.status} />
              </button>
            )}
          {editingThis
            ? (
              <div className={css.hit} data-row-hit={row.id}>
                <span className={css.id} data-row-id="">{formatItemNumber(row.id)}</span>
                <input
                  ref={editInputRef}
                  type="text"
                  className={css.titleInput}
                  aria-label={t('list.rename_label')}
                  value={editing.draft}
                  disabled={editing.pending}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setEditing(current => (current?.id === row.id
                      ? { ...current, draft: value, error: undefined }
                      : current))
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) {
                        event.preventDefault()
                        return
                      }
                      event.preventDefault()
                      void saveEdit(item)
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      event.stopPropagation()
                      skipBlurRef.current = true
                      cancelEdit(row.id)
                    }
                  }}
                  onCompositionStart={() => {
                    composingRef.current = true
                  }}
                  onCompositionEnd={() => {
                    composingRef.current = false
                  }}
                  onBlur={() => {
                    if (skipBlurRef.current) {
                      skipBlurRef.current = false
                      return
                    }
                    void saveEdit(item)
                  }}
                />
                <span className={css.trailing}>{renderTrailing(row)}</span>
              </div>
            )
            : (
              <button
                ref={(element) => {
                  if (element === null) hitRefs.current.delete(row.id)
                  else hitRefs.current.set(row.id, element)
                }}
                type="button"
                className={css.hit}
                data-row-hit={row.id}
                onKeyDown={(event) => {
                  if (event.key === 'F2' && onUpdateTitle !== undefined) {
                    event.preventDefault()
                    event.stopPropagation()
                    startEdit(item)
                  }
                }}
              >
                <span className={css.id} data-row-id="">{formatItemNumber(row.id)}</span>
                <span
                  className={css.title}
                  onDoubleClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    startEdit(item)
                  }}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (menuState !== null) return
                    if (event.detail === 0) {
                      onOpenItem(row.id)
                      return
                    }
                    scheduleOpen(row.id)
                  }}
                >
                  {row.title === '' ? t('field.empty') : row.title}
                </span>
                <span className={css.trailing}>{renderTrailing(row)}</span>
              </button>
            )}
        </div>
        {rowError === undefined || rowError === ''
          ? null
          : <p className={css.rowError} role="alert">{rowError}</p>}
      </li>
    )
  }

  const menuItem = menuState === null ? undefined : itemById.get(menuState.id)

  return (
    <div
      ref={rootRef}
      className={css.root}
      data-matter-view="list"
      data-density={viewState.compact ? 'compact' : 'normal'}
      aria-busy={busy ? 'true' : 'false'}
    >
      {model.groups === undefined
        ? <ul className={css.body}>{model.rows.map(renderRow)}</ul>
        : (
          <div className={css.body}>
            {model.groups.map(group => {
              const statusGroupKey = isItemStatus(group.key) ? group.key : undefined
              const priorityGroupKey = viewState.groupBy === PRIORITY_FIELD_PATH && isPriorityLevel(group.key)
                ? group.key
                : undefined
              const label = statusGroupKey !== undefined
                ? statusLabel(t, statusGroupKey)
                : priorityGroupKey !== undefined
                  ? priorityLabel(t, priorityGroupKey)
                  : group.label === '' ? t('field.empty') : group.label
              const collapsed = isCollapsed(group.key)
              const toggleLabel = t('list.group_toggle', { label })
              return (
                <section key={group.key} className={css.group} data-matter-group={group.key}>
                  <div className={css.groupHeadRow}>
                    <button
                      type="button"
                      className={css.groupHead}
                      data-group-toggle=""
                      aria-expanded={!collapsed}
                      aria-label={toggleLabel}
                      onClick={() => {
                        toggleGroup(group.key)
                      }}
                    >
                      <span className={css.groupCaret} data-group-caret="" aria-hidden="true">
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                          <path d="m2 3.5 3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                      <span className={css.groupPrioritySpacer} data-group-priority-spacer="" aria-hidden="true" />
                      {statusGroupKey !== undefined
                        ? <span className={css.groupIcon} data-group-icon="" aria-hidden="true"><StatusGlyph status={statusGroupKey} /></span>
                        : priorityGroupKey !== undefined
                          ? <span className={css.groupIcon} data-group-icon="" aria-hidden="true"><PriorityGlyph priority={priorityGroupKey} /></span>
                          : null}
                      <span className={css.groupLabel} data-group-label="">{label}</span>
                      <span className={css.groupCount} data-group-count="">{String(group.rows.length)}</span>
                    </button>
                    {statusGroupKey !== undefined && onCreateInGroup !== undefined
                      ? (
                        <button
                          type="button"
                          className={css.groupAdd}
                          data-group-add=""
                          aria-label={t('list.group_add', { status: label })}
                          title={t('list.group_add', { status: label })}
                          onClick={(event) => {
                            event.stopPropagation()
                            onCreateInGroup(statusGroupKey)
                          }}
                        >
                          <IconPlusOutlineRegular size={14} />
                        </button>
                      )
                      : null}
                  </div>
                  {collapsed
                    ? null
                    : <ul className={css.rows}>{group.rows.map(renderRow)}</ul>}
                </section>
              )
            })}
          </div>
        )}
      {menuState !== null && menuItem !== undefined
        ? (
          <StatusMenu
            current={menuItem.status}
            anchor={menuState.anchor}
            pending={menuPending}
            onSelect={(target) => {
              void selectStatus(target)
            }}
            onClose={closeMenu}
            t={t}
          />
        )
        : null}
    </div>
  )
}
