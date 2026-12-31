/**
 * Copy for the Matter client views. The registered namespace is `matter`;
 * English is the baseline dictionary and every visible string passes through
 * `t()`. Interpolation uses `{name}` placeholders.
 *
 * @module @matter/ui-matter/client/apply/locale
 */

/** Baseline English dictionary; its keys define the namespace vocabulary. */
export const en = {
  'panel.title': 'Matter',
  'panel.description': 'Items, documents, and decisions',
  'detail.title': 'Item detail',
  'detail.tab_evidence': 'Evidence',
  'detail.tab_decision': 'Decision',
  'evidence.empty': 'No evidence yet',
  'decision.empty': 'No open decisions',
} as const

/** Key union of the `matter` locale namespace. */
export type MatterLocaleKey = keyof typeof en

/** Translate one dictionary key, interpolating `{name}` placeholders. */
export type Translate = (key: MatterLocaleKey, vars?: Readonly<Record<string, unknown>>) => string

/** Chinese dictionary; every key and placeholder matches {@link en}. */
export const zh: Readonly<Record<MatterLocaleKey, string>> = {
  'panel.title': 'Matter',
  'panel.description': '条目、文档与决策',
  'detail.title': '条目详情',
  'detail.tab_evidence': '证据',
  'detail.tab_decision': '决策',
  'evidence.empty': '暂无证据',
  'decision.empty': '暂无待回答决策',
}

/**
 * Replace `{name}` placeholders in one template.
 * @param template - dictionary value.
 * @param vars - interpolation values.
 * @returns the rendered string.
 */
function interpolate(template: string, vars?: Readonly<Record<string, unknown>>): string {
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match)
}

/**
 * Build a translator over the English baseline plus optional overrides.
 * @param overrides - dictionary from the active language.
 * @returns the translator.
 */
export function createTranslator(overrides?: Readonly<Partial<Record<MatterLocaleKey, string>>>): Translate {
  const dictionary: Readonly<Record<MatterLocaleKey, string>> = { ...en, ...overrides }
  return (key, vars) => interpolate(dictionary[key], vars)
}
