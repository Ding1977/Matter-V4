/**
 * Create-item modal: title + status with validation, Enter/Esc/IME guards,
 * pending lock, focus trap, and focus restoration on close.
 *
 * @module @matter/ui-matter/client/apply/views/CreateItemDialog
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Button,
  IconCloseOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ItemStatus } from '../../contract/index.ts'
import { STATUS_GROUP_ORDER } from '../../domain/index.ts'
import type { Translate } from '../locale.ts'
import { SelectMenu } from './SelectMenu.tsx'
import { StatusGlyph } from './StatusGlyph.tsx'
import { statusLabel } from './view-helpers.tsx'
import css from './create-item-dialog.module.css'

/** Props the create-item dialog receives. */
export interface CreateItemDialogProps {
  /** Whether the dialog is mounted open. */
  readonly open: boolean
  /** Status preselected when opened from a group header; defaults to todo. */
  readonly presetStatus?: ItemStatus
  /** Disable controls and ignore Escape/mask dismissal while creating. */
  readonly pending: boolean
  /** Localized create failure shown below the title field. */
  readonly error?: string
  /** Submit a validated trimmed title and selected status. */
  readonly onSubmit: (input: { readonly title: string; readonly status: ItemStatus }) => void
  /** Close the dialog. */
  readonly onClose: () => void
  /** Matter translator. */
  readonly t: Translate
}

/**
 * Render the create-item modal when open.
 * @param props - open state, preset status, pending/error, submit and close callbacks, translator.
 * @returns the dialog portal, or null when closed.
 */
export function CreateItemDialog({
  open,
  presetStatus,
  pending,
  error,
  onSubmit,
  onClose,
  t,
}: CreateItemDialogProps): ReactNode {
  const [title, setTitle] = useState('')
  const [status, setStatus] = useState<ItemStatus>(presetStatus ?? 'todo')
  const [localError, setLocalError] = useState<string | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const composingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    if (document.activeElement instanceof HTMLElement) restoreRef.current = document.activeElement
    setTitle('')
    setStatus(presetStatus ?? 'todo')
    setLocalError(undefined)
    return () => {
      restoreRef.current?.focus()
    }
  }, [open, presetStatus])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || pending) return
      if (event.target instanceof Element && event.target.closest('[data-menu-material]') !== null) return
      if (document.activeElement instanceof Element && document.activeElement.closest('[data-menu-material]') !== null) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, pending, onClose])

  if (!open) return null

  const submit = (): void => {
    if (pending) return
    const trimmed = title.trim()
    if (trimmed.length === 0) {
      setLocalError(t('list.create_title_required'))
      inputRef.current?.focus()
      return
    }
    if (trimmed.length > 500) {
      setLocalError(t('list.create_title_too_long'))
      inputRef.current?.focus()
      return
    }
    setLocalError(undefined)
    onSubmit({ title: trimmed, status })
  }

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter') return
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      event.preventDefault()
      return
    }
    event.preventDefault()
    submit()
  }

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return
    const panel = panelRef.current
    if (panel === null) return
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
    ))
    if (focusable.length === 0) return
    const first = focusable[0] as HTMLElement
    const last = focusable[focusable.length - 1] as HTMLElement
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const shownError = localError ?? error
  const statusOptions = STATUS_GROUP_ORDER.map(entry => ({
    value: entry,
    label: statusLabel(t, entry),
    icon: <StatusGlyph status={entry} />,
  }))

  return createPortal((
    <div className={css.overlay} role="presentation">
      <div
        className={css.mask}
        aria-hidden="true"
        onClick={() => {
          if (!pending) onClose()
        }}
      />
      <div
        ref={panelRef}
        className={css.panel}
        role="dialog"
        aria-modal="true"
        aria-label={t('list.create_dialog_title')}
        onKeyDown={handlePanelKeyDown}
      >
        <form
          className={css.form}
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className={css.content}>
            <div className={css.header}>
              <h2 className={css.title}>{t('list.create_dialog_title')}</h2>
              <button
                type="button"
                className={css.close}
                aria-label={t('list.create_cancel')}
                disabled={pending}
                onClick={onClose}
              >
                <IconCloseOutlineRegular size={14} />
              </button>
            </div>
            <label className={css.titleField}>
              <span className={css.fieldLabel}>{t('list.create_title_label')}</span>
              <input
                ref={inputRef}
                type="text"
                className={css.titleInput}
                aria-label={t('list.create_title_label')}
                placeholder={t('list.create_title_placeholder')}
                value={title}
                disabled={pending}
                onChange={(event) => {
                  setTitle(event.currentTarget.value)
                  setLocalError(undefined)
                }}
                onKeyDown={handleInputKeyDown}
                onCompositionStart={() => {
                  composingRef.current = true
                }}
                onCompositionEnd={() => {
                  composingRef.current = false
                }}
              />
            </label>
            {shownError === undefined
              ? null
              : <p className={css.error} role="alert">{shownError}</p>}
            <div className={css.statusRow}>
              <span className={css.fieldLabel}>{t('list.create_status_label')}</span>
              <SelectMenu
                className={css.statusSelect}
                label={t('list.create_status_label')}
                value={status}
                options={statusOptions}
                onChange={(value) => {
                  setStatus(value as ItemStatus)
                }}
                disabled={pending}
              />
            </div>
          </div>
          <div className={css.footer}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={css.footerBtn}
              disabled={pending}
              onClick={onClose}
            >
              {t('list.create_cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              className={css.footerBtn}
              disabled={pending}
            >
              {pending ? t('list.create_pending') : t('list.create_submit')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  ), document.body)
}
