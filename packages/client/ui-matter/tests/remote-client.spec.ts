import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapabilityDescriptor, Item, ItemView, RemoteEventFrame } from '../src/client/contract/index.ts'
import {
  createRemoteItemClient,
  createRemoteMatterBotsClient,
  createRemoteMatterExternalClient,
  RemoteClientError,
  type RemoteItemClient,
  type RemoteMatterBotsClient,
  type RemoteMatterExternalClient,
} from '../src/client/domain/index.ts'

interface RecordedRequest {
  readonly url: string
  readonly init: RequestInit
}

interface RpcRequest {
  readonly type: string
  readonly rpcId: string
  readonly method: string
  readonly payload: { readonly args: Record<string, unknown> }
}

type FetchHandler = (request: RecordedRequest) => Response | Promise<Response>

function recordingFetch(handler: FetchHandler): { requests: RecordedRequest[]; fetchImpl: typeof fetch } {
  const requests: RecordedRequest[] = []
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = { url: String(input), init: init ?? {} }
    requests.push(request)
    return Promise.resolve(handler(request))
  }
  return { requests, fetchImpl }
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  })
}

function serverResponse(rpcId: string, result: unknown): Response {
  return jsonResponse({ type: 'server-response', rpcId, result })
}

function rpcBody(request: RecordedRequest): RpcRequest {
  return JSON.parse(String(request.init.body)) as RpcRequest
}

function sseResponse(chunks: readonly string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

const ITEM: Item = {
  id: 'ITM-1',
  title: 'Parent',
  status: 'todo',
  rev: 1,
  createdAt: 1,
  updatedAt: 1,
  parentId: null,
  capabilities: ['progress'],
  fields: { progress: {} },
}

const ITEM_VIEW: ItemView = { ...ITEM, derived: { progress: { done: 0, total: 0, ratio: 0 } } }

const DESCRIPTOR: CapabilityDescriptor = {
  id: 'progress',
  label: 'Progress',
  description: 'Derived progress.',
  fields: {},
  version: 1,
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createRemoteItemClient RPC requests', () => {
  it('sends the client-request envelope for all nine methods and parses results', async () => {
    const { requests, fetchImpl } = recordingFetch((request) => {
      const body = rpcBody(request)
      switch (body.method) {
        case 'matterItems/capabilities':
          return serverResponse(body.rpcId, { ok: true, value: [DESCRIPTOR] })
        case 'matterItems/get':
          return serverResponse(body.rpcId, {
            ok: true,
            value: body.payload.args.id === 'missing' ? null : ITEM_VIEW,
          })
        case 'matterItems/list':
          return serverResponse(body.rpcId, { ok: true, value: { items: [ITEM_VIEW] } })
        case 'matterItems/derive':
          return serverResponse(body.rpcId, { ok: true, value: { done: 1, total: 2, ratio: 0.5 } })
        default:
          return serverResponse(body.rpcId, { ok: true, value: ITEM })
      }
    })
    const client = createRemoteItemClient({
      baseUrl: 'http://127.0.0.1:4321/',
      cookie: 'sid=abc',
      fetch: fetchImpl,
    })

    expect(await client.capabilities()).toEqual([DESCRIPTOR])
    expect(await client.get('ITM-1', { include: ['progress'] })).toEqual(ITEM_VIEW)
    expect(await client.get('missing')).toBeUndefined()
    expect(await client.list()).toEqual({ items: [ITEM_VIEW] })
    expect(await client.list({ parentId: 'ITM-1', include: ['progress'] }))
      .toEqual({ items: [ITEM_VIEW] })
    expect(await client.create({
      title: 'New',
      status: 'todo',
      capabilities: ['progress'],
      fields: { progress: {} },
      actor: 'user:owner',
      requestId: 'req-1',
    })).toEqual(ITEM)
    expect(await client.update('ITM-1', {
      title: 'Renamed',
      expectedRev: 3,
      actor: 'user:owner',
    })).toEqual(ITEM)
    expect(await client.attach('ITM-1', 'progress', {
      values: { done: 1 },
      actor: 'user:owner',
    })).toEqual(ITEM)
    expect(await client.detach('ITM-1', 'progress', { actor: 'user:owner' })).toEqual(ITEM)
    expect(await client.setFields('ITM-1', 'progress', {
      values: { note: 'x' },
      actor: 'user:owner',
    })).toEqual(ITEM)
    expect(await client.derive('ITM-1', 'progress')).toEqual({ done: 1, total: 2, ratio: 0.5 })

    expect(requests).toHaveLength(11)
    for (const request of requests) {
      expect(request.url.startsWith('http://127.0.0.1:4321/api/matterItems/')).toBe(true)
      expect(request.init.method).toBe('POST')
      expect(request.init.headers).toMatchObject({
        'content-type': 'application/json',
        origin: 'http://127.0.0.1:4321',
        cookie: 'sid=abc',
      })
      expect(rpcBody(request).type).toBe('client-request')
    }
    expect(requests.map(request => rpcBody(request).rpcId)).toEqual([
      'client-1', 'client-2', 'client-3', 'client-4', 'client-5',
      'client-6', 'client-7', 'client-8', 'client-9', 'client-10', 'client-11',
    ])
    expect(requests[0]?.url).toBe('http://127.0.0.1:4321/api/matterItems/capabilities')
    expect(rpcBody(requests[0] as RecordedRequest)).toEqual({
      type: 'client-request',
      rpcId: 'client-1',
      method: 'matterItems/capabilities',
      payload: { args: {} },
    })
    expect(rpcBody(requests[1] as RecordedRequest).payload.args).toEqual({
      id: 'ITM-1',
      options: { include: ['progress'] },
    })
    expect(rpcBody(requests[2] as RecordedRequest).payload.args).toEqual({ id: 'missing' })
    expect(rpcBody(requests[3] as RecordedRequest).payload.args).toEqual({})
    expect(rpcBody(requests[4] as RecordedRequest).payload.args).toEqual({
      query: { parentId: 'ITM-1', include: ['progress'] },
    })
    expect(rpcBody(requests[5] as RecordedRequest).payload.args).toEqual({
      request: {
        title: 'New',
        status: 'todo',
        capabilities: ['progress'],
        fields: { progress: {} },
        requestId: 'req-1',
      },
    })
    expect(rpcBody(requests[6] as RecordedRequest).payload.args).toEqual({
      id: 'ITM-1',
      request: { title: 'Renamed', expectedRev: 3 },
    })
    expect(rpcBody(requests[7] as RecordedRequest).payload.args).toEqual({
      id: 'ITM-1',
      capabilityId: 'progress',
      request: { values: { done: 1 } },
    })
    expect(rpcBody(requests[8] as RecordedRequest).payload.args).toEqual({
      id: 'ITM-1',
      capabilityId: 'progress',
      request: {},
    })
    expect(rpcBody(requests[9] as RecordedRequest).payload.args).toEqual({
      id: 'ITM-1',
      capabilityId: 'progress',
      request: { values: { note: 'x' } },
    })
    expect(rpcBody(requests[10] as RecordedRequest).payload.args).toEqual({
      id: 'ITM-1',
      capabilityId: 'progress',
    })
  })

  it('calls answer and events with the M2b envelope and strips forged actor', async () => {
    const event = {
      seq: 1,
      kind: 'item/created',
      itemId: 'ITM-1',
      payload: { item: ITEM, actor: 'user:owner', at: 1 },
    }
    const { requests, fetchImpl } = recordingFetch((request) => {
      const body = rpcBody(request)
      if (body.method === 'matterItems/events') {
        return serverResponse(body.rpcId, { ok: true, value: { events: [event], next: 1 } })
      }
      return serverResponse(body.rpcId, { ok: true, value: ITEM })
    })
    const client = createRemoteItemClient({
      baseUrl: 'http://127.0.0.1:4321',
      cookie: 'sid=abc',
      fetch: fetchImpl,
    })
    const forged = { answer: 'A', actor: 'user:fake' }

    expect(await client.answer('ITM-1', forged)).toEqual(ITEM)
    expect(await client.events()).toEqual({ events: [event], next: 1 })
    expect(await client.events({ itemId: 'ITM-1', since: 3, limit: 10 }))
      .toEqual({ events: [event], next: 1 })

    expect(requests.map(request => rpcBody(request).method)).toEqual([
      'matterItems/answer',
      'matterItems/events',
      'matterItems/events',
    ])
    expect(rpcBody(requests[0] as RecordedRequest).payload.args).toEqual({
      itemId: 'ITM-1',
      request: { answer: 'A' },
    })
    expect(rpcBody(requests[1] as RecordedRequest).payload.args).toEqual({ request: {} })
    expect(rpcBody(requests[2] as RecordedRequest).payload.args).toEqual({
      request: { itemId: 'ITM-1', since: 3, limit: 10 },
    })
  })

  it('uses a custom rpcId prefix and omits the cookie header when none is configured', async () => {
    const { requests, fetchImpl } = recordingFetch((request) => {
      const body = rpcBody(request)
      return serverResponse(body.rpcId, { ok: true, value: [] })
    })
    const client = createRemoteItemClient({
      baseUrl: 'http://127.0.0.1:5000',
      fetch: fetchImpl,
      rpcIdPrefix: 'm2a',
    })
    await client.capabilities()
    await client.capabilities()
    expect(requests.map(request => rpcBody(request).rpcId)).toEqual(['m2a-1', 'm2a-2'])
    expect((requests[0]?.init.headers as Record<string, string>).cookie).toBeUndefined()
  })

  it('falls back to the global fetch when none is injected', async () => {
    const { requests, fetchImpl } = recordingFetch((request) => {
      const body = rpcBody(request)
      return serverResponse(body.rpcId, { ok: true, value: [DESCRIPTOR] })
    })
    vi.stubGlobal('fetch', fetchImpl)
    const client = createRemoteItemClient({ baseUrl: 'http://127.0.0.1:6000' })
    expect(await client.capabilities()).toEqual([DESCRIPTOR])
    expect(requests).toHaveLength(1)
  })
})

describe('createRemoteItemClient error mapping', () => {
  function errorClient(respond: () => Response | Promise<Response>): RemoteItemClient {
    const { fetchImpl } = recordingFetch(() => respond())
    return createRemoteItemClient({ baseUrl: 'http://127.0.0.1:7000', fetch: fetchImpl })
  }

  it('restores a server kernel error as RemoteClientError with code and details', async () => {
    const client = errorClient(() => serverResponse('rpc', {
      ok: false,
      error: { code: 'item/conflict', message: 'item/conflict', details: { itemId: 'ITM-1', rev: 3 } },
    }))
    const failure = await client.update('ITM-1', { title: 'stale', actor: 'user:owner' }).catch(error => error)
    expect(failure).toBeInstanceOf(RemoteClientError)
    expect(failure).toMatchObject({
      name: 'RemoteClientError',
      code: 'item/conflict',
      message: 'item/conflict',
      details: { itemId: 'ITM-1', rev: 3 },
      rpcId: 'client-1',
      httpStatus: 200,
    })
  })

  it('falls back to the error code when the server message is absent', async () => {
    const client = errorClient(() => serverResponse('rpc', {
      ok: false,
      error: { code: 'item/not-found' },
    }))
    const failure = await client.get('missing').catch(error => error)
    expect(failure).toMatchObject({ code: 'item/not-found', message: 'item/not-found', details: undefined })
  })

  it('maps malformed error envelopes to client/invalid-response', async () => {
    for (const body of [
      { result: { ok: false, error: 'text' } },
      { result: { ok: false, error: { code: 5 } } },
      { result: 5 },
      {},
      5,
    ]) {
      const client = errorClient(() => jsonResponse(body))
      const failure = await client.capabilities().catch(error => error)
      expect(failure).toBeInstanceOf(RemoteClientError)
      expect(failure).toMatchObject({ code: 'client/invalid-response', httpStatus: 200, details: body })
    }
  })

  it('maps non-JSON success responses to client/invalid-response', async () => {
    const client = errorClient(() => new Response('not-json', { status: 200 }))
    const failure = await client.capabilities().catch(error => error)
    expect(failure).toMatchObject({
      code: 'client/invalid-response',
      httpStatus: 200,
      details: 'not-json',
      rpcId: 'client-1',
    })
  })

  it('maps non-OK responses without an error envelope to client/http-error', async () => {
    const jsonClient = errorClient(() => jsonResponse({ error: 'boom' }, { status: 500 }))
    const jsonFailure = await jsonClient.capabilities().catch(error => error)
    expect(jsonFailure).toMatchObject({
      code: 'client/http-error',
      httpStatus: 500,
      details: { error: 'boom' },
    })

    const textClient = errorClient(() => new Response('unauthorized', { status: 401 }))
    const textFailure = await textClient.capabilities().catch(error => error)
    expect(textFailure).toMatchObject({
      code: 'client/http-error',
      message: 'request failed with HTTP 401',
      httpStatus: 401,
      details: 'unauthorized',
    })
  })

  it('maps fetch failures to client/transport-error', async () => {
    const { fetchImpl } = recordingFetch(() => Promise.reject(new Error('offline')))
    const client = createRemoteItemClient({ baseUrl: 'http://127.0.0.1:7000', fetch: fetchImpl })
    const failure = await client.capabilities().catch(error => error)
    expect(failure).toBeInstanceOf(RemoteClientError)
    expect(failure).toMatchObject({
      code: 'client/transport-error',
      message: 'offline',
      rpcId: 'client-1',
    })
    expect((failure as RemoteClientError).details).toBeInstanceOf(Error)

    const stringFetch = recordingFetch(() => Promise.reject('down')).fetchImpl
    const stringClient = createRemoteItemClient({ baseUrl: 'http://127.0.0.1:7000', fetch: stringFetch })
    const stringFailure = await stringClient.capabilities().catch(error => error)
    expect(stringFailure).toMatchObject({
      code: 'client/transport-error',
      message: 'down',
      details: 'down',
    })
  })
})

describe('createRemoteItemClient subscribeEvents', () => {
  function sseClient(respond: FetchHandler): {
    client: RemoteItemClient
    requests: RecordedRequest[]
  } {
    const { requests, fetchImpl } = recordingFetch(respond)
    return {
      client: createRemoteItemClient({
        baseUrl: 'http://127.0.0.1:8000/',
        cookie: 'sid=abc',
        fetch: fetchImpl,
      }),
      requests,
    }
  }

  it('parses SSE frames across chunks, CRLF boundaries, comments, and trailing buffers', async () => {
    const { client, requests } = sseClient(() => sseResponse([
      ': ping\n\n',
      'id: 1\nevent: item/created\ndata: {"seq":1,"type":"item/created","itemId":"ITM-1","payload":{"actor":"user:owner"}}\n\n',
      'id: 2\nevent: item/updated\nda',
      'ta: {"seq":2,"type":"item/updated","itemId":"ITM-1","payload":{}}\r\n\r',
      '\nretry: 1000\nignored line\nid: 3\nevent: item/updated\ndata: {"seq":3,"type":"item/updated","itemId":"ITM-2","payload":null}\n\n\n',
      'id: 4\ndata: {"seq":4,"type":"capability/attached","itemId":"ITM-2","payload":{"capabilityId":"progress"}}\n\n',
      'id: 5\ndata: {"seq":5,"type":"item/updated","itemId":"ITM-3","payload":{}}',
    ]))
    const frames: RemoteEventFrame[] = []
    await client.subscribeEvents({
      since: 0,
      onEvent: async (frame) => {
        await Promise.resolve()
        frames.push(frame)
      },
    })
    expect(frames).toEqual([
      { seq: 1, type: 'item/created', itemId: 'ITM-1', payload: { actor: 'user:owner' } },
      { seq: 2, type: 'item/updated', itemId: 'ITM-1', payload: {} },
      { seq: 3, type: 'item/updated', itemId: 'ITM-2', payload: null },
      { seq: 4, type: 'capability/attached', itemId: 'ITM-2', payload: { capabilityId: 'progress' } },
      { seq: 5, type: 'item/updated', itemId: 'ITM-3', payload: {} },
    ])
    expect(requests[0]?.url).toBe('http://127.0.0.1:8000/api/v1/events?since=0')
    expect(requests[0]?.init.headers).toEqual({
      accept: 'text/event-stream',
      origin: 'http://127.0.0.1:8000',
      cookie: 'sid=abc',
    })
    expect(requests[0]?.init.signal).toBeUndefined()
  })

  it('normalizes since values before calling the event route', async () => {
    const cases: readonly (readonly [number | undefined, string])[] = [
      [undefined, '0'],
      [Number.NaN, '0'],
      [-5, '0'],
      [3.7, '3'],
    ]
    for (const [since, expected] of cases) {
      const { client, requests } = sseClient(() => sseResponse([]))
      const onEvent = vi.fn()
      await client.subscribeEvents(since === undefined ? { onEvent } : { since, onEvent })
      expect(requests[0]?.url).toBe(`http://127.0.0.1:8000/api/v1/events?since=${expected}`)
      expect(onEvent).not.toHaveBeenCalled()
    }
  })

  it('forwards the abort signal and resolves when aborted during the stream', async () => {
    const controller = new AbortController()
    const encoder = new TextEncoder()
    const seen: RemoteEventFrame[] = []
    const { client, requests } = sseClient(() => new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(encoder.encode(
            'id: 1\nevent: item/created\ndata: {"seq":1,"type":"item/created","itemId":"ITM-1","payload":{}}\n\n',
          ))
          controller.signal.addEventListener('abort', () => {
            stream.error(new DOMException('aborted', 'AbortError'))
          })
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ))
    await client.subscribeEvents({
      since: 0,
      signal: controller.signal,
      onEvent: (frame) => {
        seen.push(frame)
        controller.abort()
      },
    })
    expect(seen).toHaveLength(1)
    expect(requests[0]?.init.signal).toBe(controller.signal)
  })

  it('resolves when the fetch phase is aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const { client } = sseClient(() => Promise.reject(new DOMException('aborted', 'AbortError')))
    await expect(client.subscribeEvents({
      signal: controller.signal,
      onEvent: () => undefined,
    })).resolves.toBeUndefined()
  })

  it('maps fetch-phase failures to client/transport-error', async () => {
    const nonAborted = new AbortController()
    const cases: readonly (() => Promise<never>)[] = [
      () => Promise.reject(new DOMException('aborted', 'AbortError')),
      () => Promise.reject(new Error('offline')),
      () => Promise.reject('down'),
    ]
    for (const reject of cases) {
      const { client } = sseClient(() => reject())
      const failure = await client.subscribeEvents({
        signal: nonAborted.signal,
        onEvent: () => undefined,
      }).catch(error => error)
      expect(failure).toBeInstanceOf(RemoteClientError)
      expect(failure).toMatchObject({ code: 'client/transport-error' })
    }
  })

  it('maps non-OK and bodyless responses to client/http-error', async () => {
    const unauthorized = sseClient(() => new Response('denied', { status: 401 })).client
    const unauthorizedFailure = await unauthorized.subscribeEvents({ onEvent: () => undefined })
      .catch(error => error)
    expect(unauthorizedFailure).toMatchObject({
      code: 'client/http-error',
      httpStatus: 401,
      details: { status: 401 },
    })

    const bodyless = sseClient(() => new Response(null, { status: 200 })).client
    const bodylessFailure = await bodyless.subscribeEvents({ onEvent: () => undefined })
      .catch(error => error)
    expect(bodylessFailure).toMatchObject({
      code: 'client/http-error',
      httpStatus: 200,
      details: { status: 200 },
    })
  })

  it('rethrows stream failures after the response is established', async () => {
    const boom = new Error('boom')
    const errored = sseClient(() => new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          stream.error(boom)
        },
      }),
      { status: 200 },
    )).client
    await expect(errored.subscribeEvents({ onEvent: () => undefined })).rejects.toBe(boom)

    const abortedStream = sseClient(() => new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          stream.error(new DOMException('aborted', 'AbortError'))
        },
      }),
      { status: 200 },
    )).client
    const abortFailure = await abortedStream.subscribeEvents({ onEvent: () => undefined })
      .catch(error => error)
    expect(abortFailure).toMatchObject({ name: 'AbortError' })

    const handlerError = new Error('bad handler')
    const valid = sseClient(() => sseResponse([
      'id: 1\nevent: item/created\ndata: {"seq":1,"type":"item/created","itemId":"ITM-1","payload":{}}\n\n',
    ])).client
    await expect(valid.subscribeEvents({
      onEvent: () => {
        throw handlerError
      },
    })).rejects.toBe(handlerError)
  })

  it('rejects malformed event frames as client/invalid-event', async () => {
    const frames: readonly string[] = [
      'id: 1\ndata: nope\n\n',
      'id: 1\ndata: 5\n\n',
      'data: {"seq":"1","type":"item/created","itemId":"ITM-1"}\n\n',
      'data: {"seq":1,"type":5,"itemId":"ITM-1"}\n\n',
      'data: {"seq":1,"type":"item/created","itemId":5}\n\n',
      'id: 9\nevent: item/created\ndata: {"seq":1,"type":"item/created","itemId":"ITM-1"}\n\n',
      'id: 1\nevent: item/updated\ndata: {"seq":1,"type":"item/created","itemId":"ITM-1"}\n\n',
    ]
    for (const frame of frames) {
      const { client } = sseClient(() => sseResponse([frame]))
      const failure = await client.subscribeEvents({ onEvent: () => undefined }).catch(error => error)
      expect(failure).toBeInstanceOf(RemoteClientError)
      expect(failure).toMatchObject({ code: 'client/invalid-event' })
    }
  })
})

describe('createRemoteMatterBotsClient', () => {
  const BOT = {
    id: 'BOT-1',
    name: '店员 Bot',
    owner: 'user:owner',
    folder: 'clerk',
    preset: 'default',
    createdAt: 1,
    updatedAt: 1,
  }
  const RUN = {
    id: 'RUN-1',
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'queued',
    attempts: 0,
    maxAttempts: 2,
    evidence: [],
    createdAt: 1,
    updatedAt: 1,
  }

  it('calls all six matterBots methods with the client-request envelope', async () => {
    const { requests, fetchImpl } = recordingFetch((request) => {
      const body = rpcBody(request)
      switch (body.method) {
        case 'matterBots/listBots':
          return serverResponse(body.rpcId, { ok: true, value: [BOT] })
        case 'matterBots/assign':
          return serverResponse(body.rpcId, { ok: true, value: { ...ITEM, fields: { assignment: { assignee: 'BOT-1' } } } })
        case 'matterBots/dispatch':
          return serverResponse(body.rpcId, { ok: true, value: RUN })
        case 'matterBots/getRun':
          return serverResponse(body.rpcId, {
            ok: true,
            value: body.payload.args.runId === 'RUN-404' ? null : RUN,
          })
        case 'matterBots/listRuns':
          return serverResponse(body.rpcId, { ok: true, value: { runs: [RUN] } })
        case 'matterBots/events':
          return serverResponse(body.rpcId, { ok: true, value: { events: [], next: 3 } })
        default:
          return serverResponse(body.rpcId, { ok: true, value: null })
      }
    })
    const client: RemoteMatterBotsClient = createRemoteMatterBotsClient({
      baseUrl: 'http://127.0.0.1:4321/',
      cookie: 'sid=abc',
      fetch: fetchImpl,
      rpcIdPrefix: 'bots',
    })

    expect(await client.listBots()).toEqual([BOT])
    expect(await client.assign('ITM-1', { botId: 'BOT-1', actor: 'user:owner' } as never))
      .toMatchObject({ fields: { assignment: { assignee: 'BOT-1' } } })
    expect(await client.dispatch('ITM-1')).toEqual(RUN)
    expect(await client.dispatch('ITM-1', { instructions: 'go', maxAttempts: 3 })).toEqual(RUN)
    expect(await client.getRun('RUN-1')).toEqual(RUN)
    expect(await client.getRun('RUN-404')).toBeNull()
    expect(await client.listRuns()).toEqual({ runs: [RUN] })
    expect(await client.listRuns({ itemId: 'ITM-1', limit: 5 })).toEqual({ runs: [RUN] })
    expect(await client.events()).toEqual({ events: [], next: 3 })
    expect(await client.events({ itemId: 'ITM-1', since: 2 })).toEqual({ events: [], next: 3 })

    expect(requests.map(request => request.url.replace('http://127.0.0.1:4321', ''))).toEqual([
      '/api/matterBots/listBots',
      '/api/matterBots/assign',
      '/api/matterBots/dispatch',
      '/api/matterBots/dispatch',
      '/api/matterBots/getRun',
      '/api/matterBots/getRun',
      '/api/matterBots/listRuns',
      '/api/matterBots/listRuns',
      '/api/matterBots/events',
      '/api/matterBots/events',
    ])
    expect(requests.every(request => request.init.method === 'POST')).toBe(true)
    expect(requests[1] && (rpcBody(requests[1]).payload.args.request as Record<string, unknown>))
      .toEqual({ botId: 'BOT-1' })
    expect(rpcBody(requests[2] ?? requests[0]).payload.args).toEqual({ itemId: 'ITM-1' })
    expect(rpcBody(requests[3] ?? requests[0]).payload.args.request)
      .toEqual({ instructions: 'go', maxAttempts: 3 })
    expect(rpcBody(requests[7] ?? requests[0]).payload.args.request).toEqual({ itemId: 'ITM-1', limit: 5 })
    expect(rpcBody(requests[8] ?? requests[0]).payload.args.request).toEqual({})
    expect(rpcBody(requests[9] ?? requests[0]).payload.args.request).toEqual({ itemId: 'ITM-1', since: 2 })
  })

  it('passes matterBots error codes and details through RemoteClientError', async () => {
    const captureBodies: RpcRequest[] = []
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as RpcRequest
      captureBodies.push(body)
      return Promise.resolve(jsonResponse({
        type: 'server-response',
        rpcId: body.rpcId,
        result: {
          ok: false,
          error: {
            code: 'bot/run-active',
            message: 'run active',
            details: { itemId: 'ITM-1', runId: 'RUN-1' },
          },
        },
      }))
    }) as typeof fetch
    const client = createRemoteMatterBotsClient({
      baseUrl: 'http://127.0.0.1:4321',
      fetch: fetchImpl,
    })
    const failure = await client.dispatch('ITM-1').catch(error => error)
    expect(failure).toBeInstanceOf(RemoteClientError)
    expect(failure).toMatchObject({
      code: 'bot/run-active',
      message: 'run active',
      details: { itemId: 'ITM-1', runId: 'RUN-1' },
      rpcId: 'client-1',
      httpStatus: 200,
    })
    expect(String(captureBodies[0]?.method)).toBe('matterBots/dispatch')
  })

  it('rejects when the transport fails', async () => {
    const client = createRemoteMatterBotsClient({
      baseUrl: 'http://127.0.0.1:4321',
      fetch: (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch,
    })
    const failure = await client.listBots().catch(error => error)
    expect(failure).toBeInstanceOf(RemoteClientError)
    expect(failure).toMatchObject({ code: 'client/transport-error' })
  })
})

describe('createRemoteMatterExternalClient', () => {
  const EXECUTOR = {
    id: 'EXT-1',
    name: '外部系统',
    type: 'system',
    owner: 'user:owner',
    createdAt: 1,
    updatedAt: 1,
  }
  const TASK = {
    id: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    status: 'in_progress',
    deadlineAt: 1000,
    lastReceiptSeq: 1,
    evidence: [],
    createdAt: 1,
    updatedAt: 2,
  }
  const EVENT = {
    seq: 1,
    kind: 'external/dispatched',
    taskId: 'TASK-1',
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    payload: { actor: 'user:owner', at: 1, executorId: 'EXT-1', deadlineAt: 1000 },
  }

  it('calls all four matterExternal methods with the client-request envelope', async () => {
    const { requests, fetchImpl } = recordingFetch((request) => {
      const body = rpcBody(request)
      switch (body.method) {
        case 'matterExternal/listExecutors':
          return serverResponse(body.rpcId, { ok: true, value: [EXECUTOR] })
        case 'matterExternal/getTask':
          return serverResponse(body.rpcId, {
            ok: true,
            value: body.payload.args.taskId === 'TASK-404' ? null : TASK,
          })
        case 'matterExternal/listTasks':
          return serverResponse(body.rpcId, { ok: true, value: { tasks: [TASK] } })
        case 'matterExternal/events':
          return serverResponse(body.rpcId, { ok: true, value: { events: [EVENT], next: 7 } })
        default:
          return serverResponse(body.rpcId, { ok: true, value: null })
      }
    })
    const client: RemoteMatterExternalClient = createRemoteMatterExternalClient({
      baseUrl: 'http://127.0.0.1:4321/',
      cookie: 'sid=abc',
      fetch: fetchImpl,
      rpcIdPrefix: 'ext',
    })

    expect(await client.listExecutors()).toEqual([EXECUTOR])
    expect(await client.getTask('TASK-1')).toEqual(TASK)
    expect(await client.getTask('TASK-404')).toBeNull()
    expect(await client.listTasks()).toEqual({ tasks: [TASK] })
    expect(await client.listTasks({ itemId: 'ITM-1', limit: 5 })).toEqual({ tasks: [TASK] })
    expect(await client.events()).toEqual({ events: [EVENT], next: 7 })
    expect(await client.events({ itemId: 'ITM-1', since: 2 })).toEqual({ events: [EVENT], next: 7 })

    expect(requests.map(request => request.url.replace('http://127.0.0.1:4321', ''))).toEqual([
      '/api/matterExternal/listExecutors',
      '/api/matterExternal/getTask',
      '/api/matterExternal/getTask',
      '/api/matterExternal/listTasks',
      '/api/matterExternal/listTasks',
      '/api/matterExternal/events',
      '/api/matterExternal/events',
    ])
    expect(requests.every(request => request.init.method === 'POST')).toBe(true)
    expect(requests[0]?.init.headers).toMatchObject({
      'content-type': 'application/json',
      origin: 'http://127.0.0.1:4321',
      cookie: 'sid=abc',
    })
    expect(rpcBody(requests[1] ?? requests[0]).payload.args).toEqual({ taskId: 'TASK-1' })
    expect(rpcBody(requests[3] ?? requests[0]).payload.args).toEqual({})
    expect(rpcBody(requests[4] ?? requests[0]).payload.args.request).toEqual({ itemId: 'ITM-1', limit: 5 })
    expect(rpcBody(requests[5] ?? requests[0]).payload.args.request).toEqual({})
    expect(rpcBody(requests[6] ?? requests[0]).payload.args.request).toEqual({ itemId: 'ITM-1', since: 2 })
    expect(requests.map(request => rpcBody(request).rpcId)).toEqual([
      'ext-1', 'ext-2', 'ext-3', 'ext-4', 'ext-5', 'ext-6', 'ext-7',
    ])
  })

  it('passes matterExternal error codes and details through RemoteClientError', async () => {
    const captureBodies: RpcRequest[] = []
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as RpcRequest
      captureBodies.push(body)
      return Promise.resolve(jsonResponse({
        type: 'server-response',
        rpcId: body.rpcId,
        result: {
          ok: false,
          error: {
            code: 'external/task-not-found',
            message: 'task missing',
            details: { taskId: 'TASK-404' },
          },
        },
      }))
    }) as typeof fetch
    const client = createRemoteMatterExternalClient({
      baseUrl: 'http://127.0.0.1:4321',
      fetch: fetchImpl,
    })
    const failure = await client.listTasks({ itemId: 'ITM-1' }).catch(error => error)
    expect(failure).toBeInstanceOf(RemoteClientError)
    expect(failure).toMatchObject({
      code: 'external/task-not-found',
      message: 'task missing',
      details: { taskId: 'TASK-404' },
      rpcId: 'client-1',
      httpStatus: 200,
    })
    expect(String(captureBodies[0]?.method)).toBe('matterExternal/listTasks')
  })
})
