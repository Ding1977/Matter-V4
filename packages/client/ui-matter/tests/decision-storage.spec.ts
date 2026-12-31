import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DECISION_REMEMBER_STORAGE_KEY,
  readRememberedAnswer,
  resolveDecisionStorage,
  writeRememberedAnswer,
  type DecisionRememberStorage,
} from '../src/client/apply/views/decision-storage.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

function memory(initial: Record<string, string> = {}): DecisionRememberStorage & { values: Map<string, string> } {
  const values = new Map<string, string>(Object.entries(initial))
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  }
}

describe('resolveDecisionStorage', () => {
  it('prefers explicit storage and falls back to window.localStorage', () => {
    const explicit = memory()
    expect(resolveDecisionStorage(explicit)).toBe(explicit)
    expect(resolveDecisionStorage()).toBeUndefined()
    const local = memory()
    vi.stubGlobal('window', { localStorage: local })
    expect(resolveDecisionStorage()).toBe(local)
  })

  it('returns undefined when localStorage cannot be read', () => {
    const blocked = {
      get localStorage(): DecisionRememberStorage {
        throw new Error('blocked')
      },
    }
    vi.stubGlobal('window', blocked)
    expect(resolveDecisionStorage()).toBeUndefined()
  })
})

describe('readRememberedAnswer', () => {
  it('reads a remembered answer per item id and tolerates bad storage', () => {
    expect(readRememberedAnswer(undefined, 'ITM-1')).toBeUndefined()
    const store = memory({ [DECISION_REMEMBER_STORAGE_KEY]: JSON.stringify({ 'ITM-1': 'approve', 'ITM-2': 5 }) })
    expect(readRememberedAnswer(store, 'ITM-1')).toBe('approve')
    expect(readRememberedAnswer(store, 'ITM-2')).toBeUndefined()
    expect(readRememberedAnswer(store, 'ITM-3')).toBeUndefined()
    expect(readRememberedAnswer(memory(), 'ITM-1')).toBeUndefined()
    expect(readRememberedAnswer(memory({ [DECISION_REMEMBER_STORAGE_KEY]: 'not-json' }), 'ITM-1')).toBeUndefined()
    expect(readRememberedAnswer(memory({ [DECISION_REMEMBER_STORAGE_KEY]: '"approve"' }), 'ITM-1')).toBeUndefined()
    expect(readRememberedAnswer(memory({ [DECISION_REMEMBER_STORAGE_KEY]: '[]' }), 'ITM-1')).toBeUndefined()
    expect(readRememberedAnswer(memory({ [DECISION_REMEMBER_STORAGE_KEY]: 'null' }), 'ITM-1')).toBeUndefined()
    const throwing: DecisionRememberStorage = {
      getItem: () => { throw new Error('denied') },
      setItem: () => {},
    }
    expect(readRememberedAnswer(throwing, 'ITM-1')).toBeUndefined()
  })
})

describe('writeRememberedAnswer', () => {
  it('merges into the stored map and swallows storage failures', () => {
    writeRememberedAnswer(undefined, 'ITM-1', 'approve')
    const store = memory({ [DECISION_REMEMBER_STORAGE_KEY]: JSON.stringify({ 'ITM-2': 'yes' }) })
    writeRememberedAnswer(store, 'ITM-1', 'approve')
    expect(JSON.parse(store.values.get(DECISION_REMEMBER_STORAGE_KEY) ?? '{}')).toEqual({
      'ITM-2': 'yes',
      'ITM-1': 'approve',
    })
    const written: { key?: string; value?: string } = {}
    const unreadable: DecisionRememberStorage = {
      getItem: () => { throw new Error('denied') },
      setItem: (key, value) => { written.key = key; written.value = value },
    }
    writeRememberedAnswer(unreadable, 'ITM-3', 'no')
    expect(written.key).toBe(DECISION_REMEMBER_STORAGE_KEY)
    expect(JSON.parse(written.value ?? '{}')).toEqual({ 'ITM-3': 'no' })
    const blockedWrite: DecisionRememberStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota') },
    }
    expect(() => { writeRememberedAnswer(blockedWrite, 'ITM-4', 'maybe') }).not.toThrow()
  })
})
