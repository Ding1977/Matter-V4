import { describe, expect, it } from 'vitest'
import * as surface from '../src/index.ts'

describe('@matter/plugin-integration public entry', () => {
  it('re-exports types, store, providers, service, errors, actor helpers, and Remote service', () => {
    expect(surface.INTEGRATION_ERROR_CODES).toEqual([
      'integration/invalid',
      'integration/item-not-found',
      'integration/link-not-found',
      'integration/provider-not-found',
      'integration/provider-failed',
    ])
    expect(surface.INTEGRATION_LIMITS).toEqual({
      listDefaultLimit: 50,
      maxLimit: 200,
      providerIdMaxLength: 32,
      externalIdMinLength: 1,
      externalIdMaxLength: 200,
      urlMaxLength: 1000,
      stateMaxLength: 100,
      summaryMaxLength: 1000,
      defaultSyncTimeoutMs: 5000,
    })
    expect(surface.INTEGRATION_ID_PATTERN.test('LNK-1')).toBe(true)
    expect(surface.INTEGRATION_ID_PATTERN.test('LNK-0')).toBe(false)
    expect(surface.INTEGRATION_PROVIDER_ID_PATTERN.test('example-1')).toBe(true)
    expect(surface.INTEGRATION_PROVIDER_ID_PATTERN.test('Example')).toBe(false)
    expect(surface.EXAMPLE_PROVIDER_ID).toBe('example')
    expect(surface.OWNER_ACTOR).toBe('user:owner')
    expect(typeof surface.resolveCaller).toBe('function')
    expect(surface.UnknownPrincipalError).toBeTypeOf('function')
    expect(surface.IntegrationError).toBeTypeOf('function')
    expect(typeof surface.isIntegrationError).toBe('function')
    expect(typeof surface.integrationFailureOf).toBe('function')
    expect(typeof surface.integrationRemoteErrorOf).toBe('function')
    expect(typeof surface.checkProviderResult).toBe('function')
    expect(typeof surface.createExampleProvider).toBe('function')
    expect(surface.IntegrationProviderRegistry).toBeTypeOf('function')
    expect(surface.IntegrationService).toBeTypeOf('function')
    expect(surface.MemoryIntegrationStore).toBeTypeOf('function')
    expect(surface.IntegrationRemoteService).toBeTypeOf('function')
    expect(surface.IntegrationRemoteService).not.toBe(surface.IntegrationService)
  })
})
