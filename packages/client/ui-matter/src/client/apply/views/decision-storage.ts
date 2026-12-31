/**
 * Local-only "remember my choice" storage for approval decision cards. The
 * remembered answer lives under `matter.decision.remember` in client
 * `localStorage` as a JSON map from decision Item id to answer; it never
 * writes a server field. Reads and writes tolerate blocked or malformed
 * storage.
 *
 * @module @matter/ui-matter/client/apply/views/decision-storage
 */

/** Local storage key holding remembered approval answers. */
export const DECISION_REMEMBER_STORAGE_KEY = 'matter.decision.remember'

/** Minimal storage surface accepted by the decision card. */
export interface DecisionRememberStorage {
  /** Read one raw value, or null when missing. */
  getItem(key: string): string | null
  /** Write one raw value. */
  setItem(key: string, value: string): void
}

/**
 * Resolve the storage used for remembered approval answers.
 * @param explicit - storage supplied by the caller or a test.
 * @returns explicit storage, `window.localStorage`, or undefined when blocked.
 */
export function resolveDecisionStorage(explicit?: DecisionRememberStorage): DecisionRememberStorage | undefined {
  if (explicit !== undefined) return explicit
  try {
    if (typeof window === 'undefined') return undefined
    return window.localStorage
  } catch (_error) {
    // Restricted embedding contexts can deny localStorage; remembering is optional.
    return undefined
  }
}

function parseRemembered(raw: string | null): Record<string, string> {
  if (raw === null) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'string') return {}
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') result[key] = value
    }
    return result
  } catch (_error) {
    // Malformed local storage is treated as empty instead of breaking the card.
    return {}
  }
}

/**
 * Read the remembered approval answer for one decision Item.
 * @param storage - storage surface, or undefined when unavailable.
 * @param itemId - decision Item id.
 * @returns remembered answer, or undefined when missing or unreadable.
 */
export function readRememberedAnswer(
  storage: DecisionRememberStorage | undefined,
  itemId: string,
): string | undefined {
  if (storage === undefined) return undefined
  let raw: string | null
  try {
    raw = storage.getItem(DECISION_REMEMBER_STORAGE_KEY)
  } catch (_error) {
    // Storage reads can fail in restricted contexts; remembering is best-effort.
    return undefined
  }
  return parseRemembered(raw)[itemId]
}

/**
 * Persist one remembered approval answer for a decision Item, keeping other
 * remembered entries intact. Failures are swallowed because remembering is
 * best-effort local state.
 * @param storage - storage surface, or undefined when unavailable.
 * @param itemId - decision Item id.
 * @param answer - accepted answer text.
 */
export function writeRememberedAnswer(
  storage: DecisionRememberStorage | undefined,
  itemId: string,
  answer: string,
): void {
  if (storage === undefined) return
  let existing: Record<string, string> = {}
  try {
    existing = parseRemembered(storage.getItem(DECISION_REMEMBER_STORAGE_KEY))
  } catch (_error) {
    // Unreadable existing storage is replaced with the new answer.
    existing = {}
  }
  const next = { ...existing, [itemId]: answer }
  try {
    storage.setItem(DECISION_REMEMBER_STORAGE_KEY, JSON.stringify(next))
  } catch (_error) {
    // Storage writes can fail when quota or embedding restrictions apply.
  }
}
