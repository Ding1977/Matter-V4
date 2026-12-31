import { EventEmitter } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  CapabilityRegistry,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
} from '@matter/item'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrincipalView } from '../src/actor.ts'
import type { ItemEventFrame } from '../src/dto.ts'
import {
  SSE_HEARTBEAT_MS,
  SSE_PATH,
  createSseHandler,
  parseSince,
  registerSseRoute,
  sseFrame,
  type SseHandlerDeps,
  type SsePeer,
} from '../src/sse.ts'

const servers: Server[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const server of servers.splice(0)) server.close()
})

/** One parsed SSE event block. */
interface SseEvent {
  readonly id: string
  readonly event: string
  readonly data: ItemEventFrame
}

/**
 * Parse the data-bearing SSE blocks in one stream text, skipping comments.
 * @param text - accumulated response text.
 * @returns parsed event blocks.
 */
function parseEvents(text: string): SseEvent[] {
  return text.split('\n\n').flatMap((block) => {
    const lines = block.split('\n').filter(line => line !== '')
    const id = lines.find(line => line.startsWith('id: '))?.slice(4)
    const eventName = lines.find(line => line.startsWith('event: '))?.slice(7)
    const data = lines.find(line => line.startsWith('data: '))?.slice(6)
    if (id === undefined || eventName === undefined || data === undefined) return []
    return [{ id, event: eventName, data: JSON.parse(data) as ItemEventFrame }]
  })
}

/** Minimal in-memory kernel with deterministic timestamps. */
function createKernel(): { readonly store: MemoryItemStore; readonly service: ItemService } {
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  const store = new MemoryItemStore()
  const service = new ItemService({ store, registry, now: () => 1_000 })
  return { store, service }
}

/** Minimal response double for single-connection handler tests. */
class FakeResponse extends EventEmitter {
  writableEnded = false
  headersSent = false
  status = 0
  headers: Record<string, string> = {}
  readonly chunks: string[] = []

  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.status = status
    this.headers = headers
    this.headersSent = true
    return this
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return true
  }

  end(chunk?: string): this {
    if (chunk !== undefined) this.chunks.push(chunk)
    this.writableEnded = true
    return this
  }

  get text(): string {
    return this.chunks.join('')
  }
}

/** Response double that reports backpressure for its first N writes. */
class BlockingResponse extends FakeResponse {
  constructor(private blockedWrites: number) {
    super()
  }

  override write(chunk: string): boolean {
    super.write(chunk)
    if (this.blockedWrites > 0) {
      this.blockedWrites -= 1
      return false
    }
    return true
  }
}

function asResponse(res: FakeResponse): ServerResponse {
  return res as unknown as ServerResponse
}

function fakeRequest(url: string = SSE_PATH): IncomingMessage {
  return { method: 'GET', url } as IncomingMessage
}

/** Let pending promise callbacks and writes settle. */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
}

/** Route shape captured by the fake webserver. */
interface TestRoute {
  readonly kind: string
  readonly path: string
  readonly auth?: string
  readonly handler: (req: IncomingMessage, res: ServerResponse, peer?: SsePeer) => void | Promise<void>
}

/** One live HTTP SSE stream. */
interface SseStream {
  readonly response: Response
  readonly text: () => string
  readonly waitFor: (wanted: (text: string) => boolean, timeoutMs?: number) => Promise<void>
  readonly cancel: () => Promise<void>
}

/**
 * Open one SSE connection and expose incremental reads.
 * @param base - test server origin.
 * @param query - query string including the leading `?`, or empty.
 * @returns stream helpers.
 */
async function openStream(base: string, query: string): Promise<SseStream> {
  const controller = new AbortController()
  const response = await fetch(`${base}${SSE_PATH}${query}`, { signal: controller.signal })
  const body = response.body
  if (body === null) {
    return {
      response,
      text: () => '',
      waitFor: async () => undefined,
      cancel: async () => undefined,
    }
  }
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const waitFor = async (wanted: (current: string) => boolean, timeoutMs = 2_000): Promise<void> => {
    const deadline = Date.now() + timeoutMs
    while (!wanted(text)) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error(`timed out waiting for SSE text: ${text}`)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => { resolve('timeout') }, remaining)
      })
      const next = await Promise.race([reader.read(), timeout])
      if (timer !== undefined) clearTimeout(timer)
      if (next === 'timeout') throw new Error(`timed out waiting for SSE text: ${text}`)
      if (next.done) break
      text += decoder.decode(next.value, { stream: true })
    }
  }
  return {
    response,
    text: () => text,
    waitFor,
    cancel: async () => {
      await reader.cancel().catch(() => undefined)
      controller.abort()
    },
  }
}

/**
 * Fetch one SSE response until the predicate holds, then disconnect.
 * @param base - test server origin.
 * @param query - query string including the leading `?`, or empty.
 * @param wanted - condition satisfied by the accumulated stream text.
 * @param timeoutMs - wait limit.
 * @returns the response metadata and accumulated text.
 */
async function fetchStream(
  base: string,
  query: string,
  wanted: (text: string) => boolean,
  timeoutMs = 2_000,
): Promise<{ readonly response: Response; readonly text: string }> {
  const stream = await openStream(base, query)
  try {
    await stream.waitFor(wanted, timeoutMs)
    return { response: stream.response, text: stream.text() }
  } finally {
    await stream.cancel()
  }
}

/** Started test server with a registered SSE route. */
interface Started {
  readonly base: string
  readonly store: MemoryItemStore
  readonly service: ItemService
  readonly route: () => TestRoute | undefined
  readonly disposeRoute: () => void
}

/**
 * Start a real HTTP server dispatching the registered SSE route.
 * @param options - handler dependencies and admitted peer.
 * @returns server handle and captured route.
 */
async function start(options: {
  readonly deps?: Omit<SseHandlerDeps, 'store'>
  readonly peer?: SsePeer
} = {}): Promise<Started> {
  const { store, service } = createKernel()
  let route: TestRoute | undefined
  const disposeRoute = registerSseRoute(
    { store, ...options.deps },
    {
      register(registered) {
        route = registered
        return () => { route = undefined }
      },
    },
  )
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://x').pathname
    if (pathname !== SSE_PATH || route === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    void route.handler(req, res, options.peer)
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return {
    base: `http://127.0.0.1:${String(address.port)}`,
    store,
    service,
    route: () => route,
    disposeRoute,
  }
}

describe('SSE event route', () => {
  it('formats one frame as an SSE block', () => {
    const frame: ItemEventFrame = {
      seq: 7,
      type: 'capability/attached',
      itemId: 'ITM-1',
      payload: { itemId: 'ITM-1', capabilityId: 'children', actor: 'user:owner', at: 10 },
    }
    expect(sseFrame(frame)).toBe(
      'id: 7\nevent: capability/attached\ndata: {"seq":7,"type":"capability/attached","itemId":"ITM-1","payload":{"itemId":"ITM-1","capabilityId":"children","actor":"user:owner","at":10}}\n\n',
    )
  })

  it('parses since as a non-negative integer cursor', () => {
    expect(parseSince(null)).toBe(0)
    expect(parseSince('')).toBe(0)
    expect(parseSince('abc')).toBe(0)
    expect(parseSince('-3')).toBe(0)
    expect(parseSince('Infinity')).toBe(0)
    expect(parseSince('2.9')).toBe(2)
    expect(parseSince('5')).toBe(5)
  })

  it('registers an exact authenticated route and delivers every event by default', async () => {
    const started = await start()
    started.service.create({ title: 'First', actor: 'user:owner' })
    started.service.update('ITM-1', { title: 'Renamed', actor: 'user:owner' })

    const route = started.route()
    expect(route).toMatchObject({ kind: 'exact', path: SSE_PATH, auth: 'required' })

    const result = await fetchStream(started.base, '', text => parseEvents(text).length >= 2)
    expect(result.response.status).toBe(200)
    expect(result.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(result.response.headers.get('cache-control')).toBe('no-cache')
    expect(result.response.headers.get('connection')).toBe('keep-alive')
    expect(result.response.headers.get('x-accel-buffering')).toBe('no')

    const events = parseEvents(result.text)
    expect(events.map(entry => entry.id)).toEqual(['1', '2'])
    expect(events.map(entry => entry.event)).toEqual(['item/created', 'item/updated'])
    expect(Object.keys(events[0]?.data ?? {}).sort()).toEqual(['itemId', 'payload', 'seq', 'type'])
    expect(events[0]?.data).toMatchObject({
      seq: 1,
      type: 'item/created',
      itemId: 'ITM-1',
      payload: { actor: 'user:owner', at: 1_000, item: { id: 'ITM-1', title: 'First' } },
    })
    expect(events[1]?.data.payload).toMatchObject({ actor: 'user:owner', at: 1_000, changed: ['title'] })

    started.disposeRoute()
    expect(started.route()).toBeUndefined()
  })

  it('replays only events after since and treats invalid since as zero', async () => {
    const started = await start()
    started.service.create({ title: 'First', actor: 'user:owner' })
    started.service.create({ title: 'Second', actor: 'user:owner' })

    const resumed = await fetchStream(started.base, '?since=1', text => parseEvents(text).length >= 1)
    expect(parseEvents(resumed.text).map(entry => entry.id)).toEqual(['2'])

    const fractional = await fetchStream(started.base, '?since=1.9', text => parseEvents(text).length >= 1)
    expect(parseEvents(fractional.text).map(entry => entry.id)).toEqual(['2'])

    const invalid = await fetchStream(started.base, '?since=abc', text => parseEvents(text).length >= 2)
    expect(parseEvents(invalid.text).map(entry => entry.id)).toEqual(['1', '2'])
  })

  it('polls for new events on the same connection', async () => {
    const started = await start({ deps: { pollMs: 5 } })
    started.service.create({ title: 'First', actor: 'user:owner' })
    const stream = await openStream(started.base, '?since=0')
    try {
      await stream.waitFor(text => parseEvents(text).length >= 1)
      started.service.create({ title: 'Second', actor: 'user:owner' })
      await stream.waitFor(text => parseEvents(text).length >= 2)
      expect(parseEvents(stream.text()).map(entry => entry.id)).toEqual(['1', '2'])
    } finally {
      await stream.cancel()
    }
  })

  it('streams more than one page without gaps or duplicates', async () => {
    const started = await start({ deps: { pollMs: 5 } })
    for (let index = 1; index <= 101; index += 1) {
      started.service.create({ title: `Item ${String(index)}`, actor: 'user:owner' })
    }
    const result = await fetchStream(started.base, '?since=0', text => parseEvents(text).length >= 101)
    expect(parseEvents(result.text).map(entry => entry.id)).toEqual(
      Array.from({ length: 101 }, (_, index) => String(index + 1)),
    )
  })

  it('consults the visibility hook once per event with the admitted principal', async () => {
    const calls: Array<{ readonly seq: number; readonly caller: PrincipalView }> = []
    const started = await start({
      deps: {
        pollMs: 5,
        visible: (frame, caller) => {
          calls.push({ seq: frame.seq, caller })
          return frame.seq === 2
        },
      },
      peer: { principal: { kind: 'member', id: 'USR-9' } },
    })
    started.service.create({ title: 'First', actor: 'user:owner' })
    started.service.create({ title: 'Second', actor: 'user:owner' })

    const result = await fetchStream(started.base, '?since=0', text => parseEvents(text).length >= 1)
    expect(parseEvents(result.text).map(entry => entry.id)).toEqual(['2'])
    expect(calls.map(call => call.seq)).toEqual([1, 2])
    expect(calls[0]?.caller).toEqual({ kind: 'member', id: 'USR-9' })
  })

  it('rejects non-GET methods and answers HEAD without a body', async () => {
    const started = await start()
    const post = await fetch(`${started.base}${SSE_PATH}`, { method: 'POST' })
    expect(post.status).toBe(405)
    expect(post.headers.get('content-type')).toContain('application/json')
    expect(post.headers.get('cache-control')).toBe('no-store')
    expect(await post.json()).toEqual({ error: 'method-not-allowed' })

    const head = await fetch(`${started.base}${SSE_PATH}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(head.headers.get('cache-control')).toBe('no-cache')
    expect(await head.text()).toBe('')
  })

  it('sends heartbeat comments on the configured interval', async () => {
    const started = await start({ deps: { pollMs: 5, heartbeatMs: 5 } })
    started.service.create({ title: 'First', actor: 'user:owner' })
    const stream = await openStream(started.base, '?since=0')
    try {
      await stream.waitFor(text => parseEvents(text).length >= 1 && text.includes(': ping\n\n'))
      expect(stream.text()).toContain(': ping\n\n')
    } finally {
      await stream.cancel()
    }
  })

  it('writes 15s heartbeat comments and releases its timer on close', async () => {
    vi.useFakeTimers()
    const { store, service } = createKernel()
    service.create({ title: 'First', actor: 'user:owner' })
    const handler = createSseHandler({ store, pollMs: SSE_HEARTBEAT_MS })
    const res = new FakeResponse()
    const req = { method: 'GET' } as IncomingMessage
    const running = handler(req, asResponse(res))

    await vi.advanceTimersByTimeAsync(0)
    expect(parseEvents(res.text).map(entry => entry.id)).toEqual(['1'])
    expect(res.text).not.toContain(': ping')

    await vi.advanceTimersByTimeAsync(SSE_HEARTBEAT_MS)
    expect(res.text).toContain(': ping\n\n')

    res.emit('close')
    await running
    expect(res.writableEnded).toBe(true)
    const writes = res.chunks.length
    await vi.advanceTimersByTimeAsync(SSE_HEARTBEAT_MS)
    expect(res.chunks.length).toBe(writes)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for drain before writing the next frame', async () => {
    const { store, service } = createKernel()
    service.create({ title: 'First', actor: 'user:owner' })
    service.create({ title: 'Second', actor: 'user:owner' })
    const handler = createSseHandler({ store, pollMs: 60_000 })
    const res = new BlockingResponse(1)
    const running = handler(fakeRequest(`${SSE_PATH}?since=0`), asResponse(res))

    await flush()
    expect(parseEvents(res.text).map(entry => entry.id)).toEqual(['1'])
    res.emit('drain')
    await flush()
    expect(parseEvents(res.text).map(entry => entry.id)).toEqual(['1', '2'])
    res.emit('close')
    await running
    expect(res.writableEnded).toBe(true)
  })

  it('stops waiting for drain when the connection closes', async () => {
    const { store, service } = createKernel()
    service.create({ title: 'First', actor: 'user:owner' })
    service.create({ title: 'Second', actor: 'user:owner' })
    const handler = createSseHandler({ store, pollMs: 60_000 })
    const res = new BlockingResponse(2)
    const running = handler(fakeRequest(`${SSE_PATH}?since=0`), asResponse(res))

    await flush()
    expect(parseEvents(res.text).map(entry => entry.id)).toEqual(['1'])
    res.emit('close')
    await running
    expect(res.writableEnded).toBe(true)
    expect(parseEvents(res.text).map(entry => entry.id)).toEqual(['1'])
  })

  it('ends the stream when reading events fails', async () => {
    const handler = createSseHandler({
      store: {
        readEvents() {
          throw new Error('store unavailable')
        },
      },
    })
    const res = new FakeResponse()
    await handler(fakeRequest(), asResponse(res))
    expect(res.writableEnded).toBe(true)
    expect(parseEvents(res.text)).toEqual([])
  })

  it('breaks out when the response ends during the stream', async () => {
    const { store, service } = createKernel()
    service.create({ title: 'First', actor: 'user:owner' })
    service.create({ title: 'Second', actor: 'user:owner' })
    const handler = createSseHandler({ store, pollMs: 60_000 })
    const res = new BlockingResponse(1)
    const running = handler(fakeRequest(`${SSE_PATH}?since=0`), asResponse(res))

    await flush()
    res.writableEnded = true
    res.emit('drain')
    await running
    expect(parseEvents(res.text).map(entry => entry.id)).toEqual(['1'])
  })

  it('answers 500 when a registered handler fails before sending headers', async () => {
    const { store } = createKernel()
    let captured: TestRoute | undefined
    registerSseRoute({ store }, {
      register(route) {
        captured = route
        return () => undefined
      },
    })
    const badReq = {} as IncomingMessage
    Object.defineProperty(badReq, 'method', { get() { throw new Error('boom') } })
    const res = new FakeResponse()
    captured?.handler(badReq, asResponse(res))
    await flush()
    expect(res.status).toBe(500)
    expect(res.text).toBe(JSON.stringify({ error: 'internal' }))
  })

  it('ends the response when a registered handler fails after headers were sent', async () => {
    const { store } = createKernel()
    let captured: TestRoute | undefined
    registerSseRoute({ store }, {
      register(route) {
        captured = route
        return () => undefined
      },
    })
    const res = new FakeResponse()
    res.writeHead = (): FakeResponse => {
      res.headersSent = true
      throw new Error('boom')
    }
    captured?.handler(fakeRequest(), asResponse(res))
    await flush()
    expect(res.writableEnded).toBe(true)
    expect(res.status).toBe(0)
  })
})
