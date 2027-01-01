import { createElement } from 'react'
// Test-only runtime shim for @deepseek-ai/dsh-client-ui-primitives/client.
// The published client entries are DSH module-loader wrappers that require
// window.__ModuleLoader__; vitest aliases this specifier to the source modules
// so jsdom component tests can import the primitives directly.
export { Button } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Button.tsx'
export { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Checkbox.tsx'
export { Input } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Input.tsx'
export { Tag } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Tag.tsx'
// MarkdownText pulls in shiki/katex styles that this test environment does not
// resolve; the shim renders the sanitized text directly.
export function MarkdownText({ text }) {
  return createElement('div', { 'data-markdown-text': '' }, text ?? '')
}
export { Switch } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Switch.tsx'
export { Pill } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Pill.tsx'
export { SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/src/client/SegmentedTabs.tsx'
export { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Tooltip.tsx'
export { Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Menu.tsx'
export { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/src/client/MenuSurface.tsx'
export { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/src/client/StateDot.tsx'
export {
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconPlusOutlineRegular,
  IconCloseOutlineRegular,
  IconRefreshOutlineRegular,
  IconCopyOutlineRegular,
  IconCloseFillRegular,
  IconSearchOutlineRegular,
  IconTrashOutlineRegular,
  IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/src/client/icons/index.tsx'
