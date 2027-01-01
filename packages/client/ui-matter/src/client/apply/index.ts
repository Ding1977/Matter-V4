/**
 * Client plugin entry for `@matter/ui-matter`.
 *
 * Registers the Matter main panel, the system-sidebar launcher, the optional
 * right-sidebar tabs, and the `matter` locale namespace. Each registration is
 * owned by `ctx.effect` so plugin unload removes it; slot registrations wait
 * through `ctx.slots.inject` for the shell's slot declarations.
 *
 * @module @matter/ui-matter/client/apply
 */
import { createTranslator, en, zh, type Translate } from './locale.ts'
import { BotsPanel } from './views/BotsPanel.tsx'
import { BotGlyph } from './views/BotGlyph.tsx'
import { DecisionPanel } from './views/DecisionPanel.tsx'
import { EvidencePanel } from './views/EvidencePanel.tsx'
import { MatterGlyph } from './views/MatterGlyph.tsx'
import { MatterMainPage } from './views/MatterMainPage.tsx'

export { createTranslator, en, zh, type MatterLocaleKey, type Translate } from './locale.ts'
export { BotsPanel } from './views/BotsPanel.tsx'
export { BotGlyph } from './views/BotGlyph.tsx'
export { DecisionPanel } from './views/DecisionPanel.tsx'
export { DocumentDetailPage } from './views/DocumentDetailPage.tsx'
export { EvidencePanel } from './views/EvidencePanel.tsx'
export { MatterGlyph } from './views/MatterGlyph.tsx'
export { MatterMainPage } from './views/MatterMainPage.tsx'

/** Client services required by the Matter plugin. */
export const inject = ['slots', 'layout', 'locale']

/** Panel id shared by the `main` slot key and the sidebar list entry. */
export const MATTER_PANEL_ID = 'matter-items'

/** Panel id shared by the Bots `main` slot key and its sidebar list entry. */
export const MATTER_BOTS_PANEL_ID = 'matter-bots'

/** Right-sidebar tab key for the evidence view. */
export const MATTER_EVIDENCE_TAB_ID = 'matter-item-evidence'

/** Right-sidebar tab key for the decision view. */
export const MATTER_DECISION_TAB_ID = 'matter-decision-detail'

/** Locale namespace owned by this plugin. */
export const MATTER_LOCALE_NAMESPACE = 'matter'

/** Minimal slot registry surface used by the plugin. */
export interface MatterSlotRegistry {
  /** Wait for one slot declaration and install an effect for its lifetime. */
  inject(name: string, callback: () => unknown): unknown
  /** Contribute one component to a declared slot. */
  register(definition: MatterSlotRegistration, component: unknown): unknown
}

/** Registration options passed to {@link MatterSlotRegistry.register}. */
export interface MatterSlotRegistration {
  /** Target slot key. */
  readonly name: string
  /** Keyed-slot dispatch key. */
  readonly key?: string
  /** List-slot entry id. */
  readonly id?: string
  /** List-slot ordering position. */
  readonly order?: number
  /** Localized list-slot label, evaluated on each read. */
  readonly label?: () => string
  /** Locale namespace backing the component's `t` seat. */
  readonly locale?: string
}

/** Minimal layout surface used to select the Matter panel. */
export interface MatterLayoutService {
  /** Select one registered main panel key. */
  selectPanel?(id: string | null): void
}

/** Locale dictionaries accepted by {@link MatterLocaleService.register}. */
export interface MatterLocaleDictionaries {
  /** Chinese dictionary. */
  readonly zh: Readonly<Record<string, string>>
  /** English baseline dictionary. */
  readonly en: Readonly<Record<string, string>>
}

/** Minimal locale service surface used by the plugin. */
export interface MatterLocaleService {
  /** Register both baseline dictionaries for the `matter` namespace. */
  register(namespace: string, dictionaries: MatterLocaleDictionaries): unknown
  /** Bind the `matter` namespace to a translator. */
  bind(namespace: string): Translate
}

/** Minimal client context surface used by the plugin. */
export interface MatterClientContext {
  /** Slot registry. */
  readonly slots: MatterSlotRegistry
  /** Frame layout service; the sidebar selects the panel through it. */
  readonly layout?: MatterLayoutService
  /** Locale service. */
  readonly locale?: MatterLocaleService
  /** Own one registration for the plugin lifetime. */
  effect(execute: () => unknown, label?: string): void
}

/**
 * Register the Matter client surfaces on one host context.
 * @param ctx - client context providing slots, layout, locale, and effect.
 */
export function apply(ctx: MatterClientContext): void {
  const locale = ctx.locale
  if (locale !== undefined) {
    ctx.effect(() => locale.register(MATTER_LOCALE_NAMESPACE, { zh, en }), 'ui-matter: locale')
  }
  const t: Translate = locale?.bind(MATTER_LOCALE_NAMESPACE) ?? createTranslator()

  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: MATTER_PANEL_ID,
    locale: MATTER_LOCALE_NAMESPACE,
  }, MatterMainPage)), 'ui-matter: main panel')

  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: MATTER_BOTS_PANEL_ID,
    locale: MATTER_LOCALE_NAMESPACE,
  }, BotsPanel)), 'ui-matter: bots panel')

  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: MATTER_PANEL_ID,
    order: 15,
    label: () => t('panel.title'),
    locale: MATTER_LOCALE_NAMESPACE,
  }, MatterGlyph)), 'ui-matter: sidebar entry')

  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: MATTER_BOTS_PANEL_ID,
    order: 16,
    label: () => t('panel.bots'),
    locale: MATTER_LOCALE_NAMESPACE,
  }, BotGlyph)), 'ui-matter: bots sidebar entry')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: MATTER_EVIDENCE_TAB_ID,
    locale: MATTER_LOCALE_NAMESPACE,
  }, EvidencePanel)), 'ui-matter: evidence tab')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: MATTER_DECISION_TAB_ID,
    locale: MATTER_LOCALE_NAMESPACE,
  }, DecisionPanel)), 'ui-matter: decision tab')
}
