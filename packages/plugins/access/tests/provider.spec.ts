import { describe, expect, it } from 'vitest'
import { hashMemberToken } from '../src/members.ts'
import { MATTER_RPC_PATH_PATTERN } from '../src/provider.ts'
import { MemoryMemberStore } from '../src/store.ts'
import {
  authRequest,
  createAccessService,
  createFakeConnection,
  createTestProvider,
} from './helpers.ts'
import { createMemberAuthenticationProvider } from '../src/provider.ts'

describe('member Bearer authentication provider', () => {
  it('claims POST Matter RPC paths with a valid member token and caches one Peer per member', () => {
    const { service } = createAccessService()
    const first = service.createMember({ name: 'Alice' })
    const second = service.createMember({ name: 'Bob' })
    const { provider, connection } = createTestProvider(service)

    expect(MATTER_RPC_PATH_PATTERN.test('/api/matterItems/list')).toBe(true)
    expect(MATTER_RPC_PATH_PATTERN.test('/api/matterAccess/whoami')).toBe(true)
    expect(MATTER_RPC_PATH_PATTERN.test('/api/v1/events')).toBe(false)

    const request = authRequest({
      headers: { authorization: `Bearer ${first.token}` },
      method: 'POST',
      url: '/api/matterItems/list',
    })
    const peer = provider.authenticate(request)
    expect(peer).toBeDefined()
    expect(peer?.principal).toEqual({ kind: 'member', id: 'MEM-1' })
    expect(provider.authenticate(request)).toBe(peer)
    expect(connection.created).toHaveLength(1)

    const other = provider.authenticate(authRequest({
      headers: new Headers({ Authorization: `Bearer ${second.token}` }),
      method: 'POST',
      url: `http://127.0.0.1:1234/api/matterAccess/whoami?x=1`,
    }))
    expect(other?.principal).toEqual({ kind: 'member', id: 'MEM-2' })
    expect(connection.created).toHaveLength(2)
    expect(other).not.toBe(peer)

    const arrayHeader = provider.authenticate(authRequest({
      headers: { AUTHORIZATION: [`Bearer ${first.token}`] },
      method: 'POST',
      url: '/api/matterItems/get',
    }))
    expect(arrayHeader).toBe(peer)
  })

  it('rejects non-POST methods, non-Matter or exact paths, malformed URLs, and bad headers', () => {
    const { service } = createAccessService()
    const created = service.createMember({ name: 'Alice' })
    const { provider, connection } = createTestProvider(service)
    const validHeaders = { authorization: `Bearer ${created.token}` }

    const rejections = [
      authRequest({ headers: validHeaders, method: 'GET', url: '/api/matterItems/list' }),
      authRequest({ headers: validHeaders, method: undefined, url: '/api/matterItems/list' }),
      authRequest({ headers: validHeaders, method: 'POST', url: undefined }),
      authRequest({ headers: validHeaders, method: 'POST', url: '' }),
      authRequest({ headers: validHeaders, method: 'POST', url: 'http://[' }),
      authRequest({ headers: validHeaders, method: 'POST', url: '/api/v1/events' }),
      authRequest({ headers: validHeaders, method: 'POST', url: '/api/session/list' }),
      authRequest({ headers: validHeaders, method: 'POST', url: '/api/plugin-manager/list' }),
      authRequest({ headers: validHeaders, method: 'POST', url: '/connect' }),
      authRequest({ headers: validHeaders, method: 'POST', url: '/api/remote.mux' }),
      authRequest({ headers: validHeaders, method: 'POST', url: '/api/matterItems/list/extra' }),
      authRequest({ headers: {}, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: '' }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: 'Basic abc' }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: `Bearer ${created.token} extra` }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: 'Bearer mat_short' }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: `Bearer mat_${'a'.repeat(43)}` }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: [`Bearer ${created.token}`, 'Bearer other'] }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { authorization: undefined }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: { 'x-other': 'value' }, method: 'POST', url: '/api/matterItems/list' }),
      authRequest({ headers: new Headers(), method: 'POST', url: '/api/matterItems/list' }),
    ]
    for (const request of rejections) {
      expect(provider.authenticate(request)).toBeUndefined()
    }
    expect(connection.created).toEqual([])
  })

  it('disposes and forgets a cached Peer when the member record disappears or is revoked', () => {
    const store = new MemoryMemberStore()
    const { service } = createAccessService({ store })
    const created = service.createMember({ name: 'Alice' })
    const { provider, connection } = createTestProvider(service)
    const headers = { authorization: `Bearer ${created.token}` }
    const peer = provider.authenticate(authRequest({ headers }))
    expect(peer).toBeDefined()
    expect(connection.created).toHaveLength(1)

    const stored = store.getMember('MEM-1')
    expect(stored).toBeDefined()
    store.putMember({ ...stored!, revokedAt: 2_000 })
    expect(provider.authenticate(authRequest({ headers }))).toBeUndefined()
    expect(connection.created[0].disposeCalls).toBe(1)
    expect(provider.authenticate(authRequest({ headers }))).toBeUndefined()
    expect(connection.created[0].disposeCalls).toBe(1)

    const staleToken = `mat_${'b'.repeat(43)}`
    store.putTokenHash(hashMemberToken(staleToken), 'MEM-404')
    expect(provider.authenticate(authRequest({
      headers: { authorization: `Bearer ${staleToken}` },
      method: 'POST',
      url: '/api/matterItems/list',
    }))).toBeUndefined()

    const missingRecordToken = `mat_${'c'.repeat(43)}`
    store.putTokenHash(hashMemberToken(missingRecordToken), 'MEM-1')
    // Remove the record behind the re-added index to model a missing member.
    expect(provider.authenticate(authRequest({
      headers: { authorization: `Bearer ${missingRecordToken}` },
      method: 'POST',
      url: '/api/matterItems/list',
    }))).toBeUndefined()
  })

  it('replaces an aborted cached Peer and disposes one or all cached Peers', async () => {
    const { service } = createAccessService()
    const first = service.createMember({ name: 'Alice' })
    const second = service.createMember({ name: 'Bob' })
    const { provider, connection } = createTestProvider(service)
    const firstRequest = authRequest({
      headers: { authorization: `Bearer ${first.token}` },
    })
    const peer = provider.authenticate(firstRequest)
    expect(peer).toBeDefined()
    await peer?.dispose()
    const replacement = provider.authenticate(firstRequest)
    expect(replacement).not.toBe(peer)
    expect(connection.created).toHaveLength(2)

    expect(provider.disposePeer('MEM-404')).toBeUndefined()
    await provider.disposePeer('MEM-1')
    expect(connection.created[1].disposeCalls).toBe(1)
    expect(provider.disposePeer('MEM-1')).toBeUndefined()

    provider.authenticate(authRequest({ headers: { authorization: `Bearer ${second.token}` } }))
    expect(connection.created).toHaveLength(3)
    await provider.dispose()
    expect(connection.created[2].disposeCalls).toBe(1)
    await provider.dispose()
  })

  it('creates a standalone provider with a minimal token lookup service', () => {
    const connection = createFakeConnection()
    const token = `mat_${'d'.repeat(43)}`
    const provider = createMemberAuthenticationProvider(
      {
        resolveToken: (candidate) => candidate === token
          ? { memberId: 'MEM-7', member: { id: 'MEM-7', name: 'Standalone', createdAt: 1 } }
          : undefined,
      },
      connection,
    )
    const peer = provider.authenticate(authRequest({
      headers: { authorization: `Bearer ${token}` },
      method: 'POST',
      url: '/api/matterComments/add',
    }))
    expect(peer?.principal).toEqual({ kind: 'member', id: 'MEM-7' })
  })
})
