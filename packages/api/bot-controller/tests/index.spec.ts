import { describe, expect, it } from 'vitest'
import * as surface from '../src/index.ts'

describe('@matter/bot-controller public entry', () => {
  it('re-exports the actor helpers, error mapping, and Remote service', () => {
    expect(surface.OWNER_ACTOR).toBe('user:owner')
    expect(typeof surface.resolveCaller).toBe('function')
    expect(surface.UnknownPrincipalError).toBeTypeOf('function')
    expect(typeof surface.botFailureOf).toBe('function')
    expect(typeof surface.botRemoteErrorOf).toBe('function')
    expect(surface.BotRemoteService).toBeTypeOf('function')
  })
})
