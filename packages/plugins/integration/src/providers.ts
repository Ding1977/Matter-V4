/**
 * Integration provider registry, response validation, and the built-in
 * `example` provider.
 *
 * The registry stores providers by unique id and returns idempotent disposers.
 * The built-in `example` provider synchronizes one link by issuing a real GET
 * request to the configured loopback endpoint and validating the JSON result;
 * every failure is mapped to `integration/provider-failed` with a stable reason.
 *
 * @module @matter/plugin-integration/providers
 */
import { IntegrationError } from './errors.ts'
import {
  INTEGRATION_LIMITS,
  INTEGRATION_PROVIDER_ID_PATTERN,
  type IntegrationLink,
  type IntegrationProvider,
  type IntegrationProviderResult,
} from './types.ts'

/** Provider id of the built-in loopback example provider. */
export const EXAMPLE_PROVIDER_ID = 'example'

/** Minimal fetch request shape used by the example provider. */
export interface IntegrationFetchInit {
  /** Always a GET request; the provider never writes to the external system. */
  readonly method: 'GET'
  /** JSON accept header. */
  readonly headers: { readonly accept: string }
  /** Abort signal bounded by `syncTimeoutMs`. */
  readonly signal: AbortSignal
}

/** Minimal fetch response shape used by the example provider. */
export interface IntegrationFetchResponse {
  /** HTTP status code. */
  readonly status: number
  /**
   * Parse the response body as JSON.
   * @returns parsed JSON value.
   */
  json(): Promise<unknown>
}

/** Injectable fetch implementation for tests and the built-in example provider. */
export type IntegrationFetch = (
  url: string,
  init: IntegrationFetchInit,
) => Promise<IntegrationFetchResponse>

/** Options for {@link createExampleProvider}. */
export interface ExampleProviderOptions {
  /** Loopback endpoint base URL; absent means every sync fails as unconfigured. */
  readonly exampleEndpoint?: string
  /** Timeout in milliseconds for one sync request; defaults to 5000. */
  readonly syncTimeoutMs?: number
  /** Optional fetch implementation; defaults to the runtime global `fetch`. */
  readonly fetch?: IntegrationFetch
}

/** Outcome of validating a provider result payload. */
export type ProviderResultCheck =
  | { readonly ok: true; readonly result: IntegrationProviderResult }
  | { readonly ok: false; readonly reason: string }

function invalidProvider(reason: string): IntegrationError<'integration/invalid'> {
  return new IntegrationError('integration/invalid', { field: 'provider', reason })
}

function providerIdOf(provider: IntegrationProvider): string {
  if (typeof provider !== 'object' || provider === null) {
    throw invalidProvider('provider must be an object')
  }
  if (
    typeof provider.id !== 'string'
    || !INTEGRATION_PROVIDER_ID_PATTERN.test(provider.id)
  ) {
    throw invalidProvider(
      `provider id must match ${INTEGRATION_PROVIDER_ID_PATTERN.source}`,
    )
  }
  if (typeof provider.sync !== 'function') {
    throw invalidProvider('provider sync must be a function')
  }
  return provider.id
}

/**
 * Validate an untrusted provider result payload.
 * @param value - parsed JSON value or provider return value.
 * @returns normalized result, or a stable failure reason.
 */
export function checkProviderResult(value: unknown): ProviderResultCheck {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, reason: 'invalid-response' }
  }
  const record = value as Record<string, unknown>
  if (typeof record.state !== 'string') {
    return { ok: false, reason: 'invalid-response' }
  }
  if (record.state.length > INTEGRATION_LIMITS.stateMaxLength) {
    return { ok: false, reason: 'state-too-long' }
  }
  if (record.summary !== undefined) {
    if (typeof record.summary !== 'string') {
      return { ok: false, reason: 'invalid-response' }
    }
    if (record.summary.length > INTEGRATION_LIMITS.summaryMaxLength) {
      return { ok: false, reason: 'summary-too-long' }
    }
  }
  const summary = record.summary as string | undefined
  return {
    ok: true,
    result: {
      state: record.state,
      ...(summary === undefined ? {} : { summary }),
    },
  }
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const name = (error as { readonly name?: unknown }).name
  return name === 'TimeoutError' || name === 'AbortError'
}

function providerFailure(link: IntegrationLink, reason: string): IntegrationError<'integration/provider-failed'> {
  return new IntegrationError('integration/provider-failed', {
    linkId: link.id,
    provider: link.provider,
    reason,
  })
}

const defaultFetch: IntegrationFetch = (url, init) => globalThis.fetch(url, init)

/**
 * Create the built-in `example` provider.
 * @param options - endpoint, timeout, and optional fetch implementation.
 * @returns a provider that GETs `<exampleEndpoint>?provider=...&externalId=...`.
 */
export function createExampleProvider(options: ExampleProviderOptions = {}): IntegrationProvider {
  const fetchImpl = options.fetch ?? defaultFetch
  const syncTimeoutMs = options.syncTimeoutMs ?? INTEGRATION_LIMITS.defaultSyncTimeoutMs
  return {
    id: EXAMPLE_PROVIDER_ID,
    async sync(input) {
      const link = input.link
      if (options.exampleEndpoint === undefined || options.exampleEndpoint.trim().length === 0) {
        throw providerFailure(link, 'example-endpoint-not-configured')
      }
      let url: URL
      try {
        url = new URL(options.exampleEndpoint)
      } catch {
        throw providerFailure(link, 'invalid-example-endpoint')
      }
      url.searchParams.set('provider', link.provider)
      url.searchParams.set('externalId', link.externalId)
      let response: IntegrationFetchResponse
      try {
        response = await fetchImpl(url.toString(), {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(syncTimeoutMs),
        })
      } catch (error) {
        throw providerFailure(link, isTimeoutError(error) ? 'timeout' : 'network-error')
      }
      if (response.status !== 200) {
        throw providerFailure(link, 'unexpected-status')
      }
      let payload: unknown
      try {
        payload = await response.json()
      } catch (error) {
        throw providerFailure(link, isTimeoutError(error) ? 'timeout' : 'invalid-json')
      }
      const checked = checkProviderResult(payload)
      if (!checked.ok) throw providerFailure(link, checked.reason)
      return checked.result
    },
  }
}

/** Registry of integration providers bound to the integration service lifetime. */
export class IntegrationProviderRegistry {
  private readonly providers = new Map<string, IntegrationProvider>()

  /**
   * Register a provider; duplicate or malformed providers are rejected.
   * @param provider - provider to register.
   * @returns an idempotent disposer removing this registration.
   */
  register(provider: IntegrationProvider): () => void {
    const id = providerIdOf(provider)
    if (this.providers.has(id)) {
      throw invalidProvider(`provider ${id} is already registered`)
    }
    this.providers.set(id, provider)
    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.providers.get(id) === provider) this.providers.delete(id)
    }
  }

  /**
   * Read one registered provider.
   * @param providerId - provider id.
   * @returns the provider, or `undefined` when absent.
   */
  get(providerId: string): IntegrationProvider | undefined {
    return this.providers.get(providerId)
  }

  /**
   * Snapshot registered providers in registration order.
   * @returns registered providers.
   */
  list(): IntegrationProvider[] {
    return [...this.providers.values()]
  }

  /** Remove every registered provider. */
  dispose(): void {
    this.providers.clear()
  }
}
