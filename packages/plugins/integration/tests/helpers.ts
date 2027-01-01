import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type {
  IntegrationFetch,
  IntegrationFetchInit,
  IntegrationFetchResponse,
} from '../src/providers.ts'
import type { IntegrationLink } from '../src/types.ts'

/** Mutable test clock. */
export interface TestClock {
  value: number
  readonly read: () => number
}

/** Create a deterministic clock starting at `start`. */
export function createClock(start = 1_000): TestClock {
  const clock: TestClock = {
    value: start,
    read: () => clock.value,
  }
  return clock
}

/** Build an IntegrationLink record with sensible defaults. */
export function linkOf(overrides: Partial<IntegrationLink> = {}): IntegrationLink {
  return {
    id: 'LNK-1',
    itemId: 'ITM-1',
    provider: 'example',
    externalId: 'EXT-1',
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  }
}

/** In-memory Item lookup for service and host tests. */
export class FakeItemSource {
  readonly items = new Set<string>()
  readonly getCalls: string[] = []

  /** Add an existing Item id. */
  put(id: string): void {
    this.items.add(id)
  }

  /** Read one Item presence. */
  get(id: string): unknown {
    this.getCalls.push(id)
    return this.items.has(id) ? { id } : undefined
  }
}

/** Build a minimal RemoteInvocation with the given principal. */
export function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
  const controller = new AbortController()
  const peer = {
    id: 'peer-1',
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none',
    dispose: () => Promise.resolve(),
  }
  return {
    request: { namespace: 'matterIntegrations', method: 'listLinks', args: {} },
    service: 'matterIntegrationsRemote',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

/** Build a minimal fetch response from a JSON payload. */
export function jsonResponse(payload: unknown, status = 200): IntegrationFetchResponse {
  return {
    status,
    json: () => Promise.resolve(payload),
  }
}

/** Build a recording fetch that delegates to a handler. */
export function recordingFetch(
  handler: (url: string, init: IntegrationFetchInit) => Promise<IntegrationFetchResponse> = () =>
    Promise.resolve(jsonResponse({ state: 'open', summary: 'synced' })),
): {
  readonly fetch: IntegrationFetch
  readonly calls: { readonly url: string; readonly init: IntegrationFetchInit }[]
} {
  const calls: { readonly url: string; readonly init: IntegrationFetchInit }[] = []
  const fetch: IntegrationFetch = (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  }
  return { fetch, calls }
}
