/**
 * Local search field composed from exported ui-primitives icons: leading
 * magnifier, 168x28 field geometry (36px/16px coarse), focus-within ring, and
 * an optional clear button. All visible copy and accessible names come from
 * the caller's dictionary.
 *
 * @module @matter/ui-matter/client/apply/views/SearchField
 */
import clsx from 'clsx'
import {
  IconCloseFillRegular,
  IconSearchOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ReactNode, Ref } from 'react'
import css from './search-field.module.css'

/** Props the local search field receives. */
export interface SearchFieldProps {
  /** Localized accessible name of the input. */
  readonly label: string
  /** Localized placeholder text. */
  readonly placeholder: string
  /** Controlled search text. */
  readonly value: string
  /** Called with the new text on every input event. */
  readonly onChange: (value: string) => void
  /** Localized accessible name of the clear button. */
  readonly clearLabel: string
  /** Clear the current search text. */
  readonly onClear: () => void
  /** Optional ref to the native input for focus management. */
  readonly inputRef?: Ref<HTMLInputElement>
  /** Optional layout class on the field wrapper. */
  readonly className?: string | undefined
}

/**
 * Render the local search field.
 * @param props - localized labels, controlled value, change and clear callbacks, ref, and class.
 * @returns the search field wrapper.
 */
export function SearchField({
  label,
  placeholder,
  value,
  onChange,
  clearLabel,
  onClear,
  inputRef,
  className,
}: SearchFieldProps): ReactNode {
  return (
    <div className={clsx(css.field, className)} data-search-field="">
      <span className={css.leading} aria-hidden="true"><IconSearchOutlineRegular size={14} /></span>
      <input
        ref={inputRef}
        className={css.input}
        type="text"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => { onChange(event.currentTarget.value) }}
      />
      {value === ''
        ? null
        : (
          <button
            type="button"
            className={css.clear}
            aria-label={clearLabel}
            onClick={(event) => {
              event.stopPropagation()
              onClear()
            }}
          >
            <IconCloseFillRegular size={14} />
          </button>
        )}
    </div>
  )
}
