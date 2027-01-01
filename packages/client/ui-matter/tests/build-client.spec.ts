import { describe, expect, it } from 'vitest'
import { scopeCss } from '../scripts/build-client.mjs'

describe('build-client scopeCss', () => {
  it('scopes every class token in compound selectors and keeps attribute selectors intact', () => {
    const { css, exports } = scopeCss(
      '.button.button, .search.search { width: 28px; margin: 0.5px; }\n'
      + '.row[data-selected="true"] .glyph { color: red; }\n',
      'Abcdef',
    )
    expect(exports).toEqual({
      button: 'Abcdef_button',
      search: 'Abcdef_search',
      row: 'Abcdef_row',
      glyph: 'Abcdef_glyph',
    })
    expect(css).toContain('.Abcdef_button.Abcdef_button')
    expect(css).toContain('.Abcdef_search.Abcdef_search')
    expect(css).toContain('.Abcdef_row[data-selected="true"] .Abcdef_glyph')
    expect(css).toContain('margin: 0.5px')
    expect(css).not.toMatch(/\.(button|search|row|glyph)(?![\w-])/)
  })
})
