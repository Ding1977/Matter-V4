import { describe, expect, it } from 'vitest'
import { apply, name } from '../src/host.ts'

describe('ui-matter host entry', () => {
  it('declares the plugin name and contributes nothing on the host', () => {
    expect(name).toBe('ui-matter')
    expect(apply()).toBeUndefined()
  })
})
