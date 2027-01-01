import { describe, expect, it } from 'vitest'
import {
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type PrincipalView,
} from '../src/actor.ts'

function invocationOf(principal: PrincipalView): InvocationView {
  return { peer: { principal } }
}

describe('resolveCaller', () => {
  it('maps no invocation and the owner principal to user:owner', () => {
    expect(OWNER_ACTOR).toBe('user:owner')
    expect(resolveCaller(undefined)).toBe('user:owner')
    expect(resolveCaller(invocationOf({ kind: 'owner' }))).toBe('user:owner')
  })

  it('maps reserved member and bot principals with their id', () => {
    expect(resolveCaller(invocationOf({ kind: 'member', id: 'USR-1' }))).toBe('user:USR-1')
    expect(resolveCaller(invocationOf({ kind: 'bot', id: 'BOT-7' }))).toBe('bot:BOT-7')
  })

  it('rejects unknown kinds and reserved kinds without an id', () => {
    for (const kind of ['mystery', 'admin']) {
      let caught: unknown
      try {
        resolveCaller(invocationOf({ kind }))
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(UnknownPrincipalError)
      const failure = caught as UnknownPrincipalError
      expect(failure.code).toBe('identity/unknown-principal')
      expect(failure.principalKind).toBe(kind)
      expect(failure.message).toContain(kind)
    }
    for (const principal of [
      { kind: 'member' },
      { kind: 'member', id: '' },
      { kind: 'bot' },
      { kind: 'bot', id: '' },
    ] satisfies PrincipalView[]) {
      expect(() => resolveCaller(invocationOf(principal))).toThrow(UnknownPrincipalError)
    }
  })
})
