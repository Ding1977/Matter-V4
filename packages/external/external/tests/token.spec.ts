import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { RECEIPT_TOKEN_BYTES, generateReceiptToken, hashReceiptToken } from '../src/token.ts'

describe('receipt token helpers', () => {
  it('generates 32-byte base64url tokens of 43 characters with unique values', () => {
    expect(RECEIPT_TOKEN_BYTES).toBe(32)
    const first = generateReceiptToken()
    const second = generateReceiptToken()
    expect(first).toHaveLength(43)
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second).toHaveLength(43)
    expect(first).not.toBe(second)
  })

  it('hashes tokens to lowercase SHA-256 hex digests', () => {
    expect(hashReceiptToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const token = generateReceiptToken()
    expect(hashReceiptToken(token)).toBe(createHash('sha256').update(token, 'utf8').digest('hex'))
    expect(hashReceiptToken(token)).toMatch(/^[0-9a-f]{64}$/)
  })
})