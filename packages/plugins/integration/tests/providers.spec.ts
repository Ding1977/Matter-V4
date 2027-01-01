import { afterEach, describe, expect, it, vi } from 'vitest'
import { IntegrationError } from '../src/errors.ts'
import {
  EXAMPLE_PROVIDER_ID,
  IntegrationProviderRegistry,
  checkProviderResult,
  createExampleProvider,
  type IntegrationFetch,
} from '../src/providers.ts'
import type { IntegrationProvider } from '../src/types.ts'
import { jsonResponse, linkOf, recordingFetch } from './helpers.ts'

function failureOf(run: () => unknown): IntegrationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationError)
    return error as IntegrationError
  }
  throw new Error('expected an IntegrationError')
}

async function asyncFailureOf(run: () => unknown): Promise<IntegrationError> {
  try {
    await run()
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationError)
    return error as IntegrationError
  }
  throw new Error('expected an IntegrationError')
}

function providerOf(id: string): IntegrationProvider {
  return { id, sync: () => ({ state: 'open' }) }
}

describe('IntegrationProviderRegistry', () => {
  it('registers providers by id, lists them in order, and returns idempotent disposers', () => {
    const registry = new IntegrationProviderRegistry()
    const first = providerOf('first')
    const second = providerOf('second')
    expect(registry.list()).toEqual([])
    expect(registry.get('first')).toBeUndefined()

    const disposeFirst = registry.register(first)
    const disposeSecond = registry.register(second)
    expect(registry.get('first')).toBe(first)
    expect(registry.get('second')).toBe(second)
    expect(registry.list()).toEqual([first, second])

    disposeFirst()
    disposeFirst()
    expect(registry.get('first')).toBeUndefined()
    expect(registry.list()).toEqual([second])
    disposeSecond()
  })

  it('skips deletion when the registry was cleared before a disposer runs', () => {
    const registry = new IntegrationProviderRegistry()
    const provider = providerOf('example')
    const dispose = registry.register(provider)
    registry.dispose()
    expect(registry.list()).toEqual([])
    expect(() => { dispose() }).not.toThrow()
  })

  it('rejects duplicate and malformed providers with integration/invalid', () => {
    const registry = new IntegrationProviderRegistry()
    registry.register(providerOf('example'))
    const duplicate = failureOf(() => registry.register(providerOf('example')))
    expect(duplicate.code).toBe('integration/invalid')
    expect(duplicate.details).toEqual({
      field: 'provider',
      reason: 'provider example is already registered',
    })

    const cases: readonly [unknown, string][] = [
      [undefined, 'provider must be an object'],
      [null, 'provider must be an object'],
      [{ id: 7, sync: () => ({ state: 'open' }) }, 'provider id must match ^[a-z][a-z0-9-]{0,31}$'],
      [{ id: 'Bad_Provider', sync: () => ({ state: 'open' }) }, 'provider id must match ^[a-z][a-z0-9-]{0,31}$'],
      [{ id: 'broken', sync: 7 }, 'provider sync must be a function'],
    ]
    for (const [provider, reason] of cases) {
      const error = failureOf(() => registry.register(provider as never))
      expect(error.code).toBe('integration/invalid')
      expect(error.details).toEqual({ field: 'provider', reason })
    }
  })
})

describe('checkProviderResult', () => {
  it('accepts valid payloads with and without summary', () => {
    expect(checkProviderResult({ state: 'open', summary: 'synced' })).toEqual({
      ok: true,
      result: { state: 'open', summary: 'synced' },
    })
    expect(checkProviderResult({ state: 'open' })).toEqual({
      ok: true,
      result: { state: 'open' },
    })
    const result = checkProviderResult({ state: 'open' })
    expect(result.ok && result.result).not.toHaveProperty('summary')
  })

  it('rejects malformed payloads with stable reasons', () => {
    expect(checkProviderResult(null)).toEqual({ ok: false, reason: 'invalid-response' })
    expect(checkProviderResult('text')).toEqual({ ok: false, reason: 'invalid-response' })
    expect(checkProviderResult([])).toEqual({ ok: false, reason: 'invalid-response' })
    expect(checkProviderResult({})).toEqual({ ok: false, reason: 'invalid-response' })
    expect(checkProviderResult({ state: 7 })).toEqual({ ok: false, reason: 'invalid-response' })
    expect(checkProviderResult({ state: 'x'.repeat(101) })).toEqual({
      ok: false,
      reason: 'state-too-long',
    })
    expect(checkProviderResult({ state: 'open', summary: 7 })).toEqual({
      ok: false,
      reason: 'invalid-response',
    })
    expect(checkProviderResult({ state: 'open', summary: 'y'.repeat(1001) })).toEqual({
      ok: false,
      reason: 'summary-too-long',
    })
    expect(checkProviderResult({ state: 'x'.repeat(100), summary: 'y'.repeat(1000) })).toEqual({
      ok: true,
      result: { state: 'x'.repeat(100), summary: 'y'.repeat(1000) },
    })
  })
})

describe('createExampleProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('issues one GET request with provider/externalId query params and returns state/summary', async () => {
    const { fetch, calls } = recordingFetch(() =>
      Promise.resolve(jsonResponse({ state: 'in-progress', summary: 'Working on it' })),
    )
    const provider = createExampleProvider({
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      syncTimeoutMs: 250,
      fetch,
    })
    expect(provider.id).toBe(EXAMPLE_PROVIDER_ID)
    expect(provider.id).toBe('example')

    const result = await provider.sync({ link: linkOf({ id: 'LNK-7', externalId: 'EXT-9' }) })
    expect(result).toEqual({ state: 'in-progress', summary: 'Working on it' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(
      'http://127.0.0.1:4321/issue?provider=example&externalId=EXT-9',
    )
    expect(calls[0]?.init.method).toBe('GET')
    expect(calls[0]?.init.headers).toEqual({ accept: 'application/json' })
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal)
  })

  it('omits summary when the response has none', async () => {
    const fetch: IntegrationFetch = () => Promise.resolve(jsonResponse({ state: 'done' }))
    const provider = createExampleProvider({
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      fetch,
    })
    const result = await provider.sync({ link: linkOf() })
    expect(result).toEqual({ state: 'done' })
    expect(result).not.toHaveProperty('summary')
  })

  it('uses the runtime fetch and 5000ms timeout by default', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    const fetchCalls: { readonly url: string; readonly init: unknown }[] = []
    vi.stubGlobal('fetch', (url: string, init: unknown) => {
      fetchCalls.push({ url, init })
      return Promise.resolve(jsonResponse({ state: 'open', summary: 'ok' }))
    })
    const provider = createExampleProvider({ exampleEndpoint: 'http://127.0.0.1:9/issue' })
    const result = await provider.sync({ link: linkOf({ externalId: 'EXT-1' }) })
    expect(result).toEqual({ state: 'open', summary: 'ok' })
    expect(timeoutSpy).toHaveBeenCalledWith(5000)
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.url).toBe('http://127.0.0.1:9/issue?provider=example&externalId=EXT-1')
  })

  it('fails as unconfigured when the endpoint is absent, empty, or whitespace', async () => {
    for (const provider of [createExampleProvider(), createExampleProvider({}), createExampleProvider({ exampleEndpoint: '' }), createExampleProvider({ exampleEndpoint: '   ' })]) {
      const error = await asyncFailureOf(() => provider.sync({ link: linkOf() }))
      expect(error.code).toBe('integration/provider-failed')
      expect(error.details).toEqual({
        linkId: 'LNK-1',
        provider: 'example',
        reason: 'example-endpoint-not-configured',
      })
    }
  })

  it('fails as invalid endpoint when the configured endpoint is not a URL', async () => {
    const provider = createExampleProvider({ exampleEndpoint: 'not a url' })
    const error = await asyncFailureOf(() => provider.sync({ link: linkOf() }))
    expect(error.code).toBe('integration/provider-failed')
    expect(error.details).toEqual({
      linkId: 'LNK-1',
      provider: 'example',
      reason: 'invalid-example-endpoint',
    })
  })

  it('maps fetch failures to timeout or network-error', async () => {
    const cases: readonly [() => Promise<never>, string][] = [
      [() => Promise.reject(new DOMException('timed out', 'TimeoutError')), 'timeout'],
      [() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 'timeout'],
      [() => Promise.reject(new Error('connection refused')), 'network-error'],
      [() => Promise.reject('offline'), 'network-error'],
      [() => Promise.reject(null), 'network-error'],
    ]
    for (const [handler, reason] of cases) {
      const provider = createExampleProvider({
        exampleEndpoint: 'http://127.0.0.1:4321/issue',
        fetch: () => handler(),
      })
      const error = await asyncFailureOf(() => provider.sync({ link: linkOf() }))
      expect(error.code).toBe('integration/provider-failed')
      expect(error.details).toEqual({
        linkId: 'LNK-1',
        provider: 'example',
        reason,
      })
    }
  })

  it('maps non-200 statuses to unexpected-status', async () => {
    const provider = createExampleProvider({
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      fetch: () => Promise.resolve(jsonResponse({ state: 'open' }, 500)),
    })
    const error = await asyncFailureOf(() => provider.sync({ link: linkOf() }))
    expect(error.code).toBe('integration/provider-failed')
    expect(error.details).toEqual({
      linkId: 'LNK-1',
      provider: 'example',
      reason: 'unexpected-status',
    })
  })

  it('maps JSON parse failures to invalid-json or timeout', async () => {
    const invalidJson: IntegrationFetch = () =>
      Promise.resolve({ status: 200, json: () => Promise.reject(new SyntaxError('bad json')) })
    const fromInvalid = createExampleProvider({
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      fetch: invalidJson,
    })
    const invalidError = await asyncFailureOf(() => fromInvalid.sync({ link: linkOf() }))
    expect(invalidError.details).toEqual({
      linkId: 'LNK-1',
      provider: 'example',
      reason: 'invalid-json',
    })

    const timeoutJson: IntegrationFetch = () =>
      Promise.resolve({
        status: 200,
        json: () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      })
    const fromTimeout = createExampleProvider({
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      fetch: timeoutJson,
    })
    const timeoutError = await asyncFailureOf(() => fromTimeout.sync({ link: linkOf() }))
    expect(timeoutError.details).toEqual({
      linkId: 'LNK-1',
      provider: 'example',
      reason: 'timeout',
    })
  })

  it('maps invalid or oversized response fields to provider-failed', async () => {
    const payloads: readonly [unknown, string][] = [
      [{ state: 7 }, 'invalid-response'],
      [{ state: 'x'.repeat(101) }, 'state-too-long'],
      [{ state: 'open', summary: 7 }, 'invalid-response'],
      [{ state: 'open', summary: 'y'.repeat(1001) }, 'summary-too-long'],
    ]
    for (const [payload, reason] of payloads) {
      const provider = createExampleProvider({
        exampleEndpoint: 'http://127.0.0.1:4321/issue',
        fetch: () => Promise.resolve(jsonResponse(payload)),
      })
      const error = await asyncFailureOf(() => provider.sync({ link: linkOf() }))
      expect(error.code).toBe('integration/provider-failed')
      expect(error.details).toEqual({
        linkId: 'LNK-1',
        provider: 'example',
        reason,
      })
    }
  })

  it('only ever issues GET requests', async () => {
    const { fetch, calls } = recordingFetch()
    const provider = createExampleProvider({
      exampleEndpoint: 'http://127.0.0.1:4321/issue',
      fetch,
    })
    await provider.sync({ link: linkOf() })
    expect(calls.map(call => call.init.method)).toEqual(['GET'])
  })
})
