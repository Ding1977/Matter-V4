import { describe, expect, it } from 'vitest'
import { createTranslator, en, zh, type MatterLocaleKey } from '../src/client/apply/locale.ts'

/**
 * Collect `{name}` placeholders from one dictionary value.
 * @param value - dictionary template.
 * @returns sorted placeholder names.
 */
function placeholders(value: string): string[] {
  return [...new Set([...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match => match[1]))].sort()
}

describe('matter locale dictionaries', () => {
  it('keeps zh and en keys and placeholders aligned', () => {
    const keys = Object.keys(en) as MatterLocaleKey[]
    expect(Object.keys(zh).sort()).toEqual([...keys].sort())
    for (const key of keys) {
      expect(placeholders(zh[key])).toEqual(placeholders(en[key]))
    }
  })

  it('uses English as the baseline and merges overrides', () => {
    expect(createTranslator()('panel.title')).toBe('Matter')
    expect(createTranslator(zh)('detail.title')).toBe('条目详情')
    expect(createTranslator({ 'detail.title': 'Item' })('detail.title')).toBe('Item')
  })

  it('interpolates present placeholders and leaves absent ones intact', () => {
    const t = createTranslator({ 'panel.description': '{count} items' })
    expect(t('panel.description')).toBe('{count} items')
    expect(t('panel.description', { count: 3 })).toBe('3 items')
    expect(t('panel.description', { other: 3 })).toBe('{count} items')
  })
})
