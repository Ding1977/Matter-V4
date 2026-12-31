/**
 * Server-Sent Events transport for the Item event log (`GET /api/v1/events`).
 *
 * The route is registered on the DSH webserver as an exact path with
 * `auth: 'required'`: the connection layer authenticates Host/Origin and the
 * Cookie or API token, then passes the admitted Peer to the handler. Each
 * connection polls `ItemStore.readEvents` from its own cursor and writes one
 * SSE event per frame:
 *
 * ```text
 * id: 12
 * event: item/created
 * data: {"seq":12,"type":"item/created","itemId":"ITM-1","payload":{...}}
 * ```
 *
 * A dropped connection aborts the poll loop and clears the heartbeat. Nothing
 * is retained between connections beyond the store's event log.
 *
 * @module @matter/item-controller/sse
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ItemStore, StoredEvent } from '@matter/item'
import type { PrincipalView } from './actor.ts'
import type { ItemEventFrame } from './dto.ts'

/** Path the SSE route is registered under. */
export const SSE_PATH = '/api/v1/events'

/** Heartbeat comment interval, in milliseconds. */
export const SSE_HEARTBEAT_MS = 15_000

/** Default sleep between empty polls, in milliseconds. */
export const SSE_POLL_MS = 500

/** Maximum events read from the store per poll. */
const PAGE_LIMIT = 100

/** Minimal admitted Peer shape passed by the DSH webserver handler. */
export interface SsePeer {
  /** Caller identity fixed by the connection layer. */
  readonly principal: PrincipalView
}

/** Structural slice of DSH's `webServer` used to register the route. */
export interface SseWebServer {
  register(route: {
    readonly kind: 'exact'
    readonly path: string
    readonly auth?: 'anonymous' | 'required' | 'deny'
    readonly handler: (req: IncomingMessage, res: ServerResponse, peer?: SsePeer) => void | Promise<void>
  }): () => void
}

/**
 * Decide whether one frame may be delivered to one caller. The hook runs once
 * per read event; M2a defaults to delivering everything for the single owner.
 */
export type EventVisibility = (frame: ItemEventFrame, caller: PrincipalView) => boolean

/** Dependencies for the SSE handler. */
export interface SseHandlerDeps {
  /** Event source; the kernel store exposes `readEvents`. */
  readonly store: Pick<ItemStore, 'readEvents'>
  /** Sleep between empty polls, in milliseconds; defaults to {@link SSE_POLL_MS}. */
  readonly pollMs?: number
  /** Heartbeat interval, in milliseconds; defaults to {@link SSE_HEARTBEAT_MS}. */
  readonly heartbeatMs?: number
  /** Per-frame visibility hook; defaults to delivering every frame. */
  readonly visible?: EventVisibility
}

/** Handler serving one SSE connection. */
export type SseHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  peer?: SsePeer,
) => Promise<void>

/**
 * Parse the `since` cursor: missing, non-finite, or non-positive values map to
 * 0; positive values floor to an integer.
 * @param raw - raw `since` query value.
 * @returns the first sequence number to replay after.
 */
export function parseSince(raw: string | null): number {
  const value = Number(raw ?? '0')
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/**
 * Project one stored kernel event onto a wire frame.
 * @param event - stored kernel event.
 * @returns the frame with the event kind carried as `type`.
 */
function frameOf(event: StoredEvent): ItemEventFrame {
  return {
    seq: event.seq,
    type: event.kind,
    itemId: event.itemId,
    payload: event.payload,
  } as unknown as ItemEventFrame
}

/**
 * Serialize one frame as an SSE event.
 * @param frame - wire frame.
 * @returns event block including its terminating blank line.
 */
export function sseFrame(frame: ItemEventFrame): string {
  return `id: ${String(frame.seq)}\nevent: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`
}

/**
 * Send one JSON error response.
 * @param res - response.
 * @param status - HTTP status.
 * @param error - error code.
 */
function sendError(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify({ error }))
}

/** Options for one follow stream. */
interface FollowOptions {
  readonly store: SseHandlerDeps['store']
  readonly since: number
  readonly signal: AbortSignal
  readonly pollMs: number
  readonly visible: EventVisibility
  readonly caller: PrincipalView
}

/**
 * Poll the event log from a cursor until the signal aborts.
 * @param options - cursor, store, cancellation, visibility and timing.
 * @returns frames in ascending sequence order; filtered frames still advance the cursor.
 */
async function* follow(options: FollowOptions): AsyncIterable<ItemEventFrame> {
  let since = options.since
  while (!options.signal.aborted) {
    const page = options.store.readEvents({ since, limit: PAGE_LIMIT })
    for (const event of page.events) {
      since = event.seq
      const frame = frameOf(event)
      if (options.visible(frame, options.caller)) yield frame
    }
    if (page.events.length === 0) await sleep(options.pollMs, options.signal)
  }
}

/**
 * Sleep until the next poll or cancellation, whichever comes first.
 * @param ms - delay.
 * @param signal - cancellation.
 * @returns settles when the timer elapses or the signal aborts.
 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolveSleep) => {
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolveSleep()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * Wait until the response drains or the stream aborts.
 * @param res - response whose buffer is full.
 * @param signal - cancellation.
 * @returns settles on `drain` or abort.
 */
function drain(res: ServerResponse, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      res.off('drain', done)
      signal.removeEventListener('abort', done)
      resolve()
    }
    res.once('drain', done)
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * Build the SSE handler.
 * @param deps - event source, visibility hook and timing.
 * @returns handler answering one HTTP request.
 */
export function createSseHandler(deps: SseHandlerDeps): SseHandler {
  const pollMs = deps.pollMs ?? SSE_POLL_MS
  const heartbeatMs = deps.heartbeatMs ?? SSE_HEARTBEAT_MS
  const visible = deps.visible ?? (() => true)

  return async (req, res, peer) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'method-not-allowed')
      return
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
      })
      res.end()
      return
    }

    const url = new URL(req.url ?? SSE_PATH, 'http://matter.invalid')
    const since = parseSince(url.searchParams.get('since'))
    const caller: PrincipalView = peer?.principal ?? { kind: 'owner' }

    const abort = new AbortController()
    const onClose = (): void => { abort.abort() }
    res.on('close', onClose)
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n')
    }, heartbeatMs)
    heartbeat.unref()

    try {
      for await (const frame of follow({
        store: deps.store,
        since,
        signal: abort.signal,
        pollMs,
        visible,
        caller,
      })) {
        if (abort.signal.aborted || res.writableEnded) break
        if (!res.write(sseFrame(frame))) await drain(res, abort.signal)
      }
    } catch {
      // A failed write or store read ends this stream; the finally block releases resources.
    } finally {
      clearInterval(heartbeat)
      res.off('close', onClose)
      if (!res.writableEnded) res.end()
    }
  }
}

/**
 * Register the SSE route on a webserver-like service.
 * @param deps - event source, visibility hook and timing.
 * @param webServer - the DSH webserver (`ctx.webServer`), typed structurally.
 * @returns disposer removing the route.
 */
export function registerSseRoute(deps: SseHandlerDeps, webServer: SseWebServer): () => void {
  const handler = createSseHandler(deps)
  return webServer.register({
    kind: 'exact',
    path: SSE_PATH,
    auth: 'required',
    handler: (req, res, peer) => {
      void handler(req, res, peer).catch(() => {
        if (!res.headersSent) sendError(res, 500, 'internal')
        else res.end()
      })
    },
  })
}
