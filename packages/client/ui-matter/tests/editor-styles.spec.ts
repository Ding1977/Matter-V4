// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocknoteCoreCss, blocknoteMantineCss, blocknoteReactCss } from '../src/client/apply/views/editor-vendor.ts'
import { installEditorStyles } from '../src/client/apply/views/editor-styles.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  document.head.innerHTML = ''
})

describe('editor vendor styles', () => {
  it('bundles non-empty BlockNote and Mantine stylesheet text', () => {
    expect(blocknoteCoreCss).toContain('.bn-block')
    expect(blocknoteReactCss.length).toBeGreaterThan(1000)
    expect(blocknoteMantineCss).toContain('.mantine-')
    expect(blocknoteMantineCss).not.toContain('@import url("@blocknote/react/style.css")')
  })
})

describe('installEditorStyles', () => {
  it('is reference counted and idempotent', () => {
    const releaseFirst = installEditorStyles()
    const releaseSecond = installEditorStyles()
    const tags = () => Array.from(document.head.querySelectorAll('style[data-plugin^="matter-editor-"]'))
    expect(tags()).toHaveLength(4)
    expect(document.head.querySelector('style[data-plugin="matter-editor-blocknote-core"]')?.textContent).toBe(blocknoteCoreCss)
    releaseFirst()
    releaseFirst()
    expect(tags()).toHaveLength(4)
    releaseSecond()
    expect(tags()).toHaveLength(0)
    const releaseAgain = installEditorStyles()
    expect(tags()).toHaveLength(4)
    releaseAgain()
    expect(tags()).toHaveLength(0)
  })

  it('returns a no-op disposer without a document', () => {
    vi.stubGlobal('document', undefined)
    const releaseWithoutDocument = installEditorStyles()
    vi.stubGlobal('document', {})
    const releaseWithoutHead = installEditorStyles()
    vi.unstubAllGlobals()
    expect(() => { releaseWithoutDocument(); releaseWithoutHead() }).not.toThrow()
  })
})
