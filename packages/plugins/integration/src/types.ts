/**
 * Integration domain types and wire request DTOs.
 *
 * Every public shape is JSON-safe: plain objects, arrays, strings, numbers,
 * booleans, and null only. Request DTOs carry only link input and list filters;
 * link ids, state, summary, and timestamps are derived server-side.
 *
 * @module @matter/plugin-integration/types
 */

/** Integration limits shared by validation, pagination defaults, and the wire contract. */
export const INTEGRATION_LIMITS = {
  /** Default page size for link listings. */
  listDefaultLimit: 50,
  /** Maximum page size for link listings. */
  maxLimit: 200,
  /** Maximum provider id length allowed by {@link INTEGRATION_PROVIDER_ID_PATTERN}. */
  providerIdMaxLength: 32,
  /** Minimum external id length in characters. */
  externalIdMinLength: 1,
  /** Maximum external id length in characters. */
  externalIdMaxLength: 200,
  /** Maximum optional link URL length in characters. */
  urlMaxLength: 1000,
  /** Maximum synchronized provider state length in characters. */
  stateMaxLength: 100,
  /** Maximum synchronized provider summary length in characters. */
  summaryMaxLength: 1000,
  /** Default timeout in milliseconds for the built-in example provider sync request. */
  defaultSyncTimeoutMs: 5000,
} as const

/** Valid integration link id format. */
export const INTEGRATION_ID_PATTERN = /^LNK-[1-9]\d*$/

/** Valid provider id format: lowercase letters, digits, and hyphens, starting with a letter. */
export const INTEGRATION_PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

/** Integration link between one Item and one external system record. */
export interface IntegrationLink {
  /** Identifier assigned by the store, `LNK-<n>`. */
  readonly id: string
  /** Item this link belongs to. */
  readonly itemId: string
  /** Registered provider id that owns synchronization for this link. */
  readonly provider: string
  /** External system record identifier, 1–200 characters. */
  readonly externalId: string
  /** Optional external record URL, at most 1000 characters. */
  readonly url?: string
  /** Last synchronized state reported by the provider, at most 100 characters. */
  readonly state?: string
  /** Last synchronized summary reported by the provider, at most 1000 characters. */
  readonly summary?: string
  /** Last successful sync time, epoch milliseconds. */
  readonly lastSyncedAt?: number
  /** Creation time, epoch milliseconds. */
  readonly createdAt: number
  /** Last update time, epoch milliseconds. */
  readonly updatedAt: number
}

/** Result returned by one provider sync attempt. */
export interface IntegrationProviderResult {
  /** Synchronized provider state, at most 100 characters. */
  readonly state: string
  /** Optional synchronized summary, at most 1000 characters. */
  readonly summary?: string
}

/** Provider registered with the integration service for one provider id. */
export interface IntegrationProvider {
  /** Unique provider id matching `^[a-z][a-z0-9-]{0,31}$`. */
  readonly id: string
  /**
   * Fetch current state and optional summary for one link.
   * @param input - link being synchronized.
   * @returns new state and optional summary.
   */
  sync(input: { readonly link: IntegrationLink }): Promise<IntegrationProviderResult> | IntegrationProviderResult
}

/** Request body for `matterIntegrations/linkItem`. */
export interface LinkItemRequest {
  /** Registered provider id. */
  readonly provider: string
  /** External system record identifier, 1–200 characters. */
  readonly externalId: string
  /** Optional external record URL, at most 1000 characters. */
  readonly url?: string
}

/** Request for `matterIntegrations/listLinks`. */
export interface IntegrationLinkQuery {
  /** Restrict to links of one Item. */
  readonly itemId?: string
  /** Restrict to links of one provider. */
  readonly provider?: string
  /** Page size, 1–200, default 50. */
  readonly limit?: number
  /** Opaque base64url cursor from the previous page. */
  readonly cursor?: string
}

/** One page of integration links, ascending by `createdAt` then `id`. */
export interface IntegrationLinkPage {
  /** Links in the requested page. */
  readonly links: readonly IntegrationLink[]
  /** Cursor for the next page when more links exist. */
  readonly next?: string
}
