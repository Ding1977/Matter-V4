import { describe, expect, it } from 'vitest'
import type {
  IntegrationLink,
  IntegrationLinkPage,
  IntegrationLinkQuery,
  IntegrationProvider,
  IntegrationProviderResult,
  LinkItemRequest,
} from '../src/types.ts'
import { linkOf } from './helpers.ts'

type Assert<T extends true> = T
type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false
type _LinkKeys = Assert<
  keyof IntegrationLink extends
    'id' | 'itemId' | 'provider' | 'externalId' | 'url' | 'state' | 'summary' | 'lastSyncedAt' | 'createdAt' | 'updatedAt'
    ? true
    : false
>
type _RequestKeys = Assert<keyof LinkItemRequest extends 'provider' | 'externalId' | 'url' ? true : false>
type _RequestNoActor = Assert<HasKey<LinkItemRequest, 'actor'> extends false ? true : false>
type _QueryKeys = Assert<keyof IntegrationLinkQuery extends 'itemId' | 'provider' | 'limit' | 'cursor' ? true : false>
type _QueryNoActor = Assert<HasKey<IntegrationLinkQuery, 'actor'> extends false ? true : false>
type _ProviderKeys = Assert<keyof IntegrationProvider extends 'id' | 'sync' ? true : false>
type _ResultKeys = Assert<keyof IntegrationProviderResult extends 'state' | 'summary' ? true : false>

function isJsonSafe(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return false
  if (ancestors.has(value)) return false
  ancestors.add(value)
  const ok = Object.values(value as Record<string, unknown>).every(item => isJsonSafe(item, ancestors))
  ancestors.delete(value)
  return ok
}

describe('Integration wire DTOs', () => {
  it('round-trips links, pages, requests, and provider results through JSON', () => {
    const bare = linkOf()
    const full: IntegrationLink = linkOf({
      id: 'LNK-2',
      url: 'https://example.test/issue/2',
      state: 'in-progress',
      summary: 'Working on it',
      lastSyncedAt: 2_000,
      updatedAt: 2_000,
    })
    const page: IntegrationLinkPage = { links: [bare, full], next: 'cursor-1' }
    const barePage: IntegrationLinkPage = { links: [] }
    const request: LinkItemRequest = { provider: 'example', externalId: 'EXT-1', url: 'https://example.test/1' }
    const query: IntegrationLinkQuery = { itemId: 'ITM-1', provider: 'example', limit: 10, cursor: 'next-cursor' }
    const result: IntegrationProviderResult = { state: 'done', summary: 'Complete' }
    const payload = { bare, full, page, barePage, request, query, result }
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload)
    expect(isJsonSafe(payload)).toBe(true)
    expect(query).not.toHaveProperty('actor')
    expect(query).not.toHaveProperty('owner')
    expect(request).not.toHaveProperty('actor')
    expect(request).not.toHaveProperty('owner')
  })
})
