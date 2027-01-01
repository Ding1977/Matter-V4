import { describe, expect, it } from 'vitest'
import { formatItemNumber, parseItemNumberQuery } from '../src/client/domain/index.ts'

describe('item number helpers', () => {
  it('formats internal Item ids as GitHub-style #n and leaves other values unchanged', () => {
    expect(formatItemNumber('ITM-12')).toBe('#12')
    expect(formatItemNumber('ITM-8')).toBe('#8')
    expect(formatItemNumber('ITM-08')).toBe('#8')
    expect(formatItemNumber('itm-3')).toBe('#3')
    expect(formatItemNumber('')).toBe('')
    expect(formatItemNumber('BOT-1')).toBe('BOT-1')
    expect(formatItemNumber('ITM-')).toBe('ITM-')
  })

  it('normalizes #n, n, and ITM-n queries to the internal Item id', () => {
    expect(parseItemNumberQuery('#12')).toBe('ITM-12')
    expect(parseItemNumberQuery('12')).toBe('ITM-12')
    expect(parseItemNumberQuery('ITM-12')).toBe('ITM-12')
    expect(parseItemNumberQuery(' itm-08 ')).toBe('ITM-8')
    expect(parseItemNumberQuery('#0')).toBe('ITM-0')
    expect(parseItemNumberQuery('')).toBeUndefined()
    expect(parseItemNumberQuery('   ')).toBeUndefined()
    expect(parseItemNumberQuery('#')).toBeUndefined()
    expect(parseItemNumberQuery('#abc')).toBeUndefined()
    expect(parseItemNumberQuery('ITM-')).toBeUndefined()
    expect(parseItemNumberQuery('12a')).toBeUndefined()
    expect(parseItemNumberQuery('BOT-1')).toBeUndefined()
  })
})
