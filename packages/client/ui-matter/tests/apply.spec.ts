import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  apply,
  inject,
  MATTER_BOTS_PANEL_ID,
  MATTER_DECISION_TAB_ID,
  MATTER_EVIDENCE_TAB_ID,
  MATTER_LOCALE_NAMESPACE,
  MATTER_PANEL_ID,
  type MatterClientContext,
  type MatterLocaleDictionaries,
  type MatterSlotRegistration,
  type Translate,
} from '../src/client/apply/index.ts'
import { en, zh } from '../src/client/apply/locale.ts'
import { BotGlyph } from '../src/client/apply/views/BotGlyph.tsx'
import { BotsPanel } from '../src/client/apply/views/BotsPanel.tsx'
import { DecisionPanel } from '../src/client/apply/views/DecisionPanel.tsx'
import { DocumentDetailPage } from '../src/client/apply/views/DocumentDetailPage.tsx'
import { EvidencePanel } from '../src/client/apply/views/EvidencePanel.tsx'
import { MatterGlyph } from '../src/client/apply/views/MatterGlyph.tsx'
import { MatterMainPage } from '../src/client/apply/views/MatterMainPage.tsx'

interface Registration {
  readonly definition: MatterSlotRegistration
  readonly component: unknown
}

interface LocaleCall {
  readonly namespace: string
  readonly dictionaries: MatterLocaleDictionaries
}

/**
 * Build a fake client context that records registrations and effects.
 * @param withLocale - whether the context exposes a locale service.
 * @returns the context plus recorded calls.
 */
function createContext(withLocale: boolean): {
  ctx: MatterClientContext
  registrations: Registration[]
  injected: string[]
  localeCalls: LocaleCall[]
  effects: { readonly label?: string; readonly disposer: unknown }[]
} {
  const registrations: Registration[] = []
  const injected: string[] = []
  const localeCalls: LocaleCall[] = []
  const effects: { readonly label?: string; readonly disposer: unknown }[] = []
  const ctx: MatterClientContext = {
    slots: {
      inject(name, callback) {
        injected.push(name)
        return callback()
      },
      register(definition, component) {
        registrations.push({ definition, component })
        return () => {}
      },
    },
    ...(withLocale
      ? {
        locale: {
          register(namespace: string, dictionaries: MatterLocaleDictionaries) {
            localeCalls.push({ namespace, dictionaries })
            return () => {}
          },
          bind(namespace: string): Translate {
            return key => `bound:${namespace}:${key}`
          },
        },
      }
      : {}),
    effect(execute, label) {
      effects.push({ ...(label === undefined ? {} : { label }), disposer: execute() })
    },
  }
  return { ctx, registrations, injected, localeCalls, effects }
}

describe('matter client plugin apply', () => {
  it('declares slots, layout, and locale as required services', () => {
    expect(inject).toEqual(['slots', 'layout', 'locale'])
  })

  it('registers locale and all slots when the host provides a locale service', () => {
    const { ctx, registrations, injected, localeCalls, effects } = createContext(true)
    apply(ctx)

    expect(localeCalls).toEqual([{ namespace: MATTER_LOCALE_NAMESPACE, dictionaries: { zh, en } }])
    expect(injected).toEqual([
      'main',
      'main',
      'sidebar.panellist',
      'sidebar.panellist',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab',
    ])
    expect(effects.map(effect => effect.label)).toEqual([
      'ui-matter: locale',
      'ui-matter: main panel',
      'ui-matter: bots panel',
      'ui-matter: sidebar entry',
      'ui-matter: bots sidebar entry',
      'ui-matter: evidence tab',
      'ui-matter: decision tab',
    ])
    expect(effects.every(effect => typeof effect.disposer === 'function')).toBe(true)

    expect(registrations).toHaveLength(6)
    expect(registrations[0]).toEqual({
      definition: { name: 'main', key: MATTER_PANEL_ID, locale: MATTER_LOCALE_NAMESPACE },
      component: MatterMainPage,
    })
    expect(registrations[1]).toEqual({
      definition: { name: 'main', key: MATTER_BOTS_PANEL_ID, locale: MATTER_LOCALE_NAMESPACE },
      component: BotsPanel,
    })
    const entry = registrations[2]?.definition
    expect(entry).toMatchObject({
      name: 'sidebar.panellist',
      id: MATTER_PANEL_ID,
      order: 15,
      locale: MATTER_LOCALE_NAMESPACE,
    })
    expect(entry?.label?.()).toBe('bound:matter:panel.title')
    expect(registrations[2]?.component).toBe(MatterGlyph)
    const botsEntry = registrations[3]?.definition
    expect(botsEntry).toMatchObject({
      name: 'sidebar.panellist',
      id: MATTER_BOTS_PANEL_ID,
      order: 16,
      locale: MATTER_LOCALE_NAMESPACE,
    })
    expect(botsEntry?.label?.()).toBe('bound:matter:panel.bots')
    expect(registrations[3]?.component).toBe(BotGlyph)
    expect(registrations[4]).toEqual({
      definition: {
        name: 'sidebar.right.pane.tab',
        key: MATTER_EVIDENCE_TAB_ID,
        locale: MATTER_LOCALE_NAMESPACE,
      },
      component: EvidencePanel,
    })
    expect(registrations[5]).toEqual({
      definition: {
        name: 'sidebar.right.pane.tab',
        key: MATTER_DECISION_TAB_ID,
        locale: MATTER_LOCALE_NAMESPACE,
      },
      component: DecisionPanel,
    })
  })

  it('falls back to the bundled dictionary when no locale service is present', () => {
    const { ctx, registrations, localeCalls, effects } = createContext(false)
    apply(ctx)

    expect(localeCalls).toEqual([])
    expect(effects.map(effect => effect.label)).toEqual([
      'ui-matter: main panel',
      'ui-matter: bots panel',
      'ui-matter: sidebar entry',
      'ui-matter: bots sidebar entry',
      'ui-matter: evidence tab',
      'ui-matter: decision tab',
    ])
    expect(registrations[2]?.definition.label?.()).toBe('Matter')
    expect(registrations[3]?.definition.label?.()).toBe('Bots')
  })

  it('renders the views through the bundled dictionary', () => {
    expect(renderToStaticMarkup(createElement(MatterMainPage))).toContain(en['panel.description'])
    expect(renderToStaticMarkup(createElement(BotsPanel))).toContain(en['bots.title'])
    expect(renderToStaticMarkup(createElement(DocumentDetailPage))).toContain(en['state.loading'])
    expect(renderToStaticMarkup(createElement(EvidencePanel))).toContain(en['evidence.empty'])
    expect(renderToStaticMarkup(createElement(DecisionPanel))).toContain(en['decision.empty'])
    expect(renderToStaticMarkup(createElement(MatterGlyph, { size: 20 }))).toContain('width="20"')
    expect(renderToStaticMarkup(createElement(BotGlyph, { size: 18 }))).toContain('width="18"')
  })
})
