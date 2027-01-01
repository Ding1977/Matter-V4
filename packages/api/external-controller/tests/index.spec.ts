import { describe, expect, it } from 'vitest'
import * as surface from '../src/index.ts'

describe('@matter/external-controller public entry', () => {
  it('re-exports actor helpers, error mapping, Remote service, callback route, and sweeper', () => {
    expect(surface.OWNER_ACTOR).toBe('user:owner')
    expect(typeof surface.resolveCaller).toBe('function')
    expect(surface.UnknownPrincipalError).toBeTypeOf('function')
    expect(typeof surface.externalFailureOf).toBe('function')
    expect(typeof surface.externalRemoteErrorOf).toBe('function')
    expect(surface.ExternalRemoteService).toBeTypeOf('function')
    expect(surface.CALLBACK_PATH).toBe('/api/matterExternal/callback')
    expect(surface.CALLBACK_MAX_BODY_BYTES).toBe(65536)
    expect(typeof surface.createCallbackHandler).toBe('function')
    expect(typeof surface.registerCallbackRoute).toBe('function')
    expect(surface.DEFAULT_OVERDUE_SWEEP_MS).toBe(1000)
    expect(typeof surface.startOverdueSweeper).toBe('function')
  })
})
