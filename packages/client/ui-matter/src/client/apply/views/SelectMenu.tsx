/**
 * Select control composed from the shared DSH Button and Menu primitives.
 * Button owns the trigger geometry and focus ring; Menu owns the portaled list
 * surface, keyboard walk, selection check, and theme highlight.
 *
 * @module @matter/ui-matter/client/apply/views/SelectMenu
 */
import { useState, type ReactNode } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  Menu,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './select-menu.module.css'

/** One selectable option. */
export interface SelectMenuOption {
  /** Wire value returned on selection. */
  readonly value: string
  /** Localized label shown in the trigger and menu row. */
  readonly label: string
  /** Optional leading glyph shown in the trigger and menu row. */
  readonly icon?: ReactNode
  /** Whether the option refuses selection. */
  readonly disabled?: boolean
}

/** Props of the shared select control. */
export interface SelectMenuProps {
  /** Localized accessible name of the select. */
  readonly label: string
  /** Current value in single-select mode. */
  readonly value: string
  /** Selectable options in display order. */
  readonly options: readonly SelectMenuOption[]
  /** Called when the user chooses another value. */
  readonly onChange: (value: string) => void
  /** Optional layout class on the anchor wrapper. */
  readonly className?: string | undefined
  /** Disable the trigger and keep the menu closed. */
  readonly disabled?: boolean | undefined
  /** Trigger height preset; defaults to the compact 28px control. */
  readonly size?: 'sm' | 'md' | undefined
  /** Replace the default Button contents with a custom trigger such as the zoom control. */
  readonly trigger?: ReactNode
  /** Trigger class used with a custom {@link trigger}. */
  readonly triggerClassName?: string | undefined
  /** Optional class on the portaled menu card. */
  readonly listClassName?: string | undefined
}

/**
 * Render one official-Menu select.
 * @param props - label, current value, options, trigger and change callbacks.
 * @returns the Menu with its trigger anchor.
 */
export function SelectMenu({
  label,
  value,
  options,
  onChange,
  className,
  disabled = false,
  size = 'sm',
  trigger,
  triggerClassName,
  listClassName,
}: SelectMenuProps): ReactNode {
  const [open, setOpen] = useState(false)
  const current = options.find(option => option.value === value)
  const items: MenuEntry[] = options.map(option => ({
    id: option.value,
    label: option.label,
    ...(option.icon === undefined ? {} : { icon: option.icon }),
    ...(option.disabled === true ? { disabled: true } : {}),
  }))
  const anchor = trigger === undefined
    ? (
      <Button
        type="button"
        variant="outline"
        size={size}
        className={css.trigger}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open && !disabled}
        disabled={disabled}
        onClick={() => { setOpen(currentOpen => !currentOpen) }}
      >
        {current?.icon === undefined ? null : <span className={css.triggerIcon}>{current.icon}</span>}
        <span className={css.triggerLabel}>{current?.label ?? ''}</span>
        <span className={css.chevron}><IconChevronDownOutlineRegular size={14} /></span>
      </Button>
    )
    : (
      <button
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open && !disabled}
        disabled={disabled}
        onClick={() => { setOpen(currentOpen => !currentOpen) }}
      >
        {trigger}
      </button>
    )
  const listClass = listClassName === undefined ? css.list : css.list + ' ' + listClassName
  return (
    <Menu
      open={open && !disabled}
      className={className === undefined ? css.anchor : css.anchor + ' ' + className}
      anchor={anchor}
      items={items}
      selectedId={value}
      onSelect={(id) => { onChange(id); setOpen(false) }}
      onClose={() => { setOpen(false) }}
      portal
      align="start"
      side="bottom"
      autoFocus
      minWidthFromAnchor
      listClassName={listClass}
    />
  )
}
