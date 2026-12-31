/**
 * Inject BlockNote's core, React, and Mantine stylesheet text plus the DSH
 * theme bridge and element adaptations into `document.head`. Installation is
 * reference counted across mounted editors so one editor unmounting never
 * removes styles another editor still uses.
 *
 * @module @matter/ui-matter/client/apply/views/editor-styles
 */
import { blocknoteCoreCss, blocknoteMantineCss, blocknoteReactCss } from './editor-vendor.ts'

/** Theme bridge: map BlockNote color variables onto DSH alias tokens. */
const THEME_BRIDGE_CSS = `
.bn-root[data-color-scheme="light"],
.bn-root[data-color-scheme="dark"] {
  --bn-colors-editor-text: var(--dsw-alias-label-primary);
  --bn-colors-editor-background: transparent;
  --bn-colors-menu-text: var(--dsw-alias-label-primary);
  --bn-colors-menu-background: var(--dsw-alias-bg-layer-2);
  --bn-colors-tooltip-text: var(--dsw-alias-label-primary);
  --bn-colors-tooltip-background: var(--dsw-alias-bg-layer-3);
  --bn-colors-hovered-text: var(--dsw-alias-label-primary);
  --bn-colors-hovered-background: var(--dsw-alias-interactive-bg-hover);
  --bn-colors-selected-text: var(--dsw-alias-label-primary);
  --bn-colors-selected-background: var(--dsw-alias-interactive-bg-active);
  --bn-colors-disabled-text: var(--dsw-alias-label-tertiary);
  --bn-colors-disabled-background: var(--dsw-alias-bg-layer-1);
  --bn-colors-shadow: var(--dsw-alias-border-l2);
  --bn-colors-border: var(--dsw-alias-border-l1);
  --bn-colors-side-menu: var(--dsw-alias-label-tertiary);
}
.bn-root[data-color-scheme="light"] .bn-container,
.bn-root[data-color-scheme="dark"] .bn-container {
  background: transparent;
}
.bn-root[data-color-scheme="light"] .bn-editor,
.bn-root[data-color-scheme="dark"] .bn-editor {
  min-height: 120px;
  padding-inline: 0;
  padding-block: 4px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  font-size: 14px;
  line-height: 1.75;
}
.bn-root[data-color-scheme="light"] .bn-block-content[data-content-type="heading"],
.bn-root[data-color-scheme="dark"] .bn-block-content[data-content-type="heading"] {
  --level: 18px;
  --prev-level: 18px;
  font-weight: 600;
}
.bn-root[data-color-scheme="light"] .bn-block-content[data-content-type="heading"] .bn-inline-content,
.bn-root[data-color-scheme="dark"] .bn-block-content[data-content-type="heading"] .bn-inline-content {
  font-weight: 600;
}
.bn-root[data-color-scheme="light"] .bn-side-menu button:focus-visible,
.bn-root[data-color-scheme="dark"] .bn-side-menu button:focus-visible,
.bn-root[data-color-scheme="light"] .bn-toolbar button:focus-visible,
.bn-root[data-color-scheme="dark"] .bn-toolbar button:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}
@media (prefers-reduced-motion: reduce) {
  .bn-root[data-color-scheme="light"] .bn-block-outer,
  .bn-root[data-color-scheme="dark"] .bn-block-outer,
  .bn-root[data-color-scheme="light"] .bn-block-content,
  .bn-root[data-color-scheme="dark"] .bn-block-content {
    transition: none;
  }
}
`

/** One owned stylesheet tag: element id and CSS text. */
type StyleSheetEntry = readonly [id: string, css: string]

const STYLE_SHEETS: readonly StyleSheetEntry[] = [
  ['blocknote-core', blocknoteCoreCss],
  ['blocknote-react', blocknoteReactCss],
  ['blocknote-mantine', blocknoteMantineCss],
  ['blocknote-theme', THEME_BRIDGE_CSS],
]

interface EditorStyleState {
  installed: number
  tags: HTMLStyleElement[]
}

const REGISTRY_KEY = Symbol.for('@matter/ui-matter/editor-styles')

function styleState(): EditorStyleState {
  const host = globalThis as unknown as Record<symbol, EditorStyleState | undefined>
  let state = host[REGISTRY_KEY]
  if (state === undefined) {
    state = { installed: 0, tags: [] }
    host[REGISTRY_KEY] = state
  }
  return state
}

/**
 * Install the BlockNote stylesheets for one mounted editor.
 * @returns idempotent disposer that removes the owned style tags after the last release.
 */
export function installEditorStyles(): () => void {
  if (typeof document === 'undefined' || document.head === undefined) return () => {}
  const state = styleState()
  state.installed += 1
  if (state.installed === 1) {
    state.tags = []
    for (const [id, css] of STYLE_SHEETS) {
      const tag = document.createElement('style')
      tag.setAttribute('data-plugin', `matter-editor-${id}`)
      tag.textContent = css
      document.head.append(tag)
      state.tags.push(tag)
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    state.installed -= 1
    if (state.installed > 0) return
    for (const tag of state.tags) tag.remove()
    state.tags = []
  }
}
