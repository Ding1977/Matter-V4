/**
 * Item number display and query normalization: internal Item ids stay
 * `ITM-<n>`, while user-visible numbers render GitHub-style as `#<n>`.
 *
 * @module @matter/ui-matter/client/domain/item-number
 */

const ITEM_ID = /^ITM-(\d+)$/i
const ITEM_NUMBER_QUERY = /^(?:#|itm-)?(\d+)$/i

/**
 * Format an Item id for user-visible display as `#<n>`; non-Item ids return unchanged.
 * @param id - internal Item id such as `ITM-12`.
 * @returns display number such as `#12`, or the original input when it is not an Item id.
 */
export function formatItemNumber(id: string): string {
  const match = ITEM_ID.exec(id.trim())
  if (match === null) return id
  return `#${String(Number(match[1]))}`
}

/**
 * Normalize a number query such as `#12`, `12`, or `ITM-12` to the internal id.
 * @param text - user-entered search or filter text.
 * @returns internal id such as `ITM-12`, or undefined when the text is not a number query.
 */
export function parseItemNumberQuery(text: string): string | undefined {
  const match = ITEM_NUMBER_QUERY.exec(text.trim())
  if (match === null) return undefined
  return `ITM-${String(Number(match[1]))}`
}
