import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { OWNER_ACTOR, UnknownPrincipalError, resolveCaller, type InvocationView } from '../src/index.ts'

type Assert<T extends true> = T
type _CordisInvocationAccepted = Assert<Context['invocation'] extends InvocationView | undefined ? true : false>

function caught(action: () => unknown): UnknownPrincipalError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(UnknownPrincipalError)
    expect(error).toBeInstanceOf(Error)
    return error as UnknownPrincipalError
  }
  throw new Error('expected resolveCaller to throw')
}

describe('resolveCaller', () => {
  it('maps an absent invocation to the owner actor', () => {
    expect(OWNER_ACTOR).toBe('user:owner')
    expect(resolveCaller(undefined)).toBe('user:owner')
  })

  it('maps the owner principal to the owner actor', () => {
    const invocation: InvocationView = { peer: { principal: { kind: 'owner' } } }
    expect(resolveCaller(invocation)).toBe('user:owner')
  })

  it('maps reserved member and bot principals to their actor ids', () => {
    expect(resolveCaller({ peer: { principal: { kind: 'member', id: 'USR-1' } } })).toBe('user:USR-1')
    expect(resolveCaller({ peer: { principal: { kind: 'bot', id: 'BOT-7' } } })).toBe('bot:BOT-7')
  })

  it('rejects unknown principal kinds without degrading to owner', () => {
    const error = caught(() => resolveCaller({ peer: { principal: { kind: 'mystery', id: 'X-1' } } }))
    expect(error.code).toBe('identity/unknown-principal')
    expect(error.principalKind).toBe('mystery')
    expect(error.message).toContain('mystery')
    expect(error.name).toBe('UnknownPrincipalError')
  })

  it('rejects reserved principals without a non-empty id', () => {
    for (const kind of ['member', 'bot']) {
      const missing = caught(() => resolveCaller({ peer: { principal: { kind } } }))
      expect(missing.principalKind).toBe(kind)
      expect(missing.message).toContain('missing an id')
      const empty = caught(() => resolveCaller({ peer: { principal: { kind, id: '' } } }))
      expect(empty.principalKind).toBe(kind)
      expect(empty.message).toContain('missing an id')
    }
  })
})
