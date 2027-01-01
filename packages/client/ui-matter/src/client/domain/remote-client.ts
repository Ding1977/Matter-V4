/**
 * Remote `ItemClient` adapter over the DSH Web host HTTP endpoints.
 *
 * Calls `POST /api/matterItems/<method>` with the `client-request` envelope
 * used by the `matterItems` Remote service and reads `GET /api/v1/events` as
 * an SSE stream. Uses only `fetch`, `Response`, `ReadableStream`, and
 * `TextDecoder`, so the same code runs in browsers and Node without React or
 * Node-only imports. Failures are raised as {@link RemoteClientError} carrying
 * `code` and `details` so callers route by code and never parse messages.
 */
import type {
  AnswerRequest,
  AssignRequest,
  AttachInput,
  Bot,
  CapabilityDescriptor,
  CreateInput,
  DetachInput,
  DispatchRequest,
  EventPage,
  EventQuery,
  ExternalEventPage,
  ExternalEventQuery,
  ExternalExecutor,
  ExternalTask,
  ExternalTaskPage,
  ExternalTaskQuery,
  GetOptions,
  Item,
  ItemClient,
  ItemQuery,
  ItemView,
  MatterBotsClient,
  QueryResult,
  RemoteEventFrame,
  Run,
  RunEventPage,
  RunEventQuery,
  RunPage,
  RunQuery,
  SetFieldsInput,
  UpdatePatch,
} from '../contract/index.ts'

/** Context attached to a {@link RemoteClientError}. */
export interface RemoteClientErrorContext {
  /** Server-provided `details` for kernel and gateway failures. */
  readonly details?: unknown
  /** RPC id of the request that failed. */
  readonly rpcId?: string
  /** HTTP status when the failure came from a response. */
  readonly httpStatus?: number
}

/**
 * Failure raised by the remote client. Kernel and gateway failures keep their
 * wire `code` and `details`; transport and protocol failures use `client/*`
 * codes. Callers route on `code` and read `details`, never `message`.
 */
export class RemoteClientError extends Error {
  /** Routing code, either a server code such as `item/conflict` or a `client/*` code. */
  readonly code: string
  /** Server-provided details, or local context for client-side failures. */
  readonly details: unknown
  /** RPC id sent with the failing request, when one was issued. */
  readonly rpcId: string | undefined
  /** HTTP status of the response, when a response was received. */
  readonly httpStatus: number | undefined

  /**
   * @param code - routing code.
   * @param message - human-readable description; not for routing.
   * @param context - optional details, RPC id, and HTTP status.
   */
  constructor(code: string, message: string, context: RemoteClientErrorContext = {}) {
    super(message)
    this.name = 'RemoteClientError'
    this.code = code
    this.details = context.details
    this.rpcId = context.rpcId
    this.httpStatus = context.httpStatus
  }
}

/** Options for `createRemoteItemClient`. */
export interface RemoteItemClientOptions {
  /** Base URL of the DSH Web host, for example `http://127.0.0.1:61787`. */
  readonly baseUrl: string
  /** Fetch implementation; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch
  /** Cookie header sent on every request, for example the `/connect` API cookie. */
  readonly cookie?: string
  /** Prefix for generated RPC ids; defaults to `client`. */
  readonly rpcIdPrefix?: string
}

/** Options for `subscribeEvents`. */
export interface SubscribeEventsOptions {
  /** Last seen event sequence; only events with `seq > since` are delivered. Defaults to 0. */
  readonly since?: number
  /** Signal that ends the subscription when aborted. */
  readonly signal?: AbortSignal
  /** Called for each parsed event frame in arrival order; may be async. */
  readonly onEvent: (frame: RemoteEventFrame) => void | Promise<void>
}

/** `MatterBotsClient` backed by the remote host over `POST /api/matterBots/<method>`. */
export interface RemoteMatterBotsClient extends MatterBotsClient {}

/** Client port for external executor, task, and event reads shared by remote and mock clients. */
export interface MatterExternalClient {
  /** List external executors ordered by creation time then id. */
  listExecutors(): Promise<readonly ExternalExecutor[]>
  /** Read one external task; `null` when it does not exist. */
  getTask(taskId: string): Promise<ExternalTask | null>
  /** List external tasks filtered and paged by the query, newest first. */
  listTasks(request?: ExternalTaskQuery): Promise<ExternalTaskPage>
  /** Read the shared external event stream in ascending sequence order. */
  events(request?: ExternalEventQuery): Promise<ExternalEventPage>
}

/** `MatterExternalClient` backed by the remote host over `POST /api/matterExternal/<method>`. */
export interface RemoteMatterExternalClient extends MatterExternalClient {}

/** `ItemClient` backed by the remote host, plus SSE subscription and M2b methods. */
export interface RemoteItemClient extends ItemClient {
  /**
   * Answer an open decision Item via `matterItems/answer`.
   * @param itemId - Item id carrying the `decision` capability.
   * @param request - answer text validated against the decision kind and options.
   * @returns the updated Item with `state = 'answered'` and `rev + 1`.
   */
  answer(itemId: string, request: AnswerRequest): Promise<Item>
  /**
   * Read stored Item events via `matterItems/events`.
   * @param request - optional Item filter, `since`, and `limit` selection.
   * @returns one page of events in ascending `seq` order.
   */
  events(request?: EventQuery): Promise<EventPage>
  /**
   * Read the SSE event stream until the stream ends or `signal` aborts.
   * @param options - replay position, abort signal, and frame callback.
   * @returns a promise that resolves on stream end or abort.
   */
  subscribeEvents(options: SubscribeEventsOptions): Promise<void>
}

/** Readable response projection used for envelope parsing. */
interface RpcResult {
  readonly ok?: unknown
  readonly value?: unknown
  readonly error?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === 'AbortError'
}

/** Copy a kernel input without the caller `actor`, which is derived server-side. */
function withoutActor(input: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'actor'))
}

function normalizeSince(since: number | undefined): number {
  return since === undefined || !Number.isFinite(since) || since <= 0 ? 0 : Math.floor(since)
}

/** Parse one `\n\n`-delimited SSE block; returns `null` for comment-only or heartbeat blocks. */
function parseSseBlock(block: string): RemoteEventFrame | null {
  let id: string | undefined
  let event: string | undefined
  let data: string | undefined
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const field = line.slice(0, colon)
    const value = line.slice(colon + 1).replace(/^ /, '')
    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') data = value
  }
  if (data === undefined) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    throw new RemoteClientError('client/invalid-event', 'event frame data is not JSON')
  }
  if (!isRecord(parsed)
    || typeof parsed.seq !== 'number'
    || typeof parsed.type !== 'string'
    || typeof parsed.itemId !== 'string'
    || (id !== undefined && id !== String(parsed.seq))
    || (event !== undefined && event !== parsed.type)) {
    throw new RemoteClientError('client/invalid-event', 'event frame does not match its data', { details: parsed })
  }
  return { seq: parsed.seq, type: parsed.type, itemId: parsed.itemId, payload: parsed.payload }
}

/** Shared RPC transport for the Item and Bot namespaces. */
interface RpcTransport {
  readonly base: string
  readonly fetchImpl: typeof fetch
  call<T>(namespace: string, method: string, args: Record<string, unknown>): Promise<T>
  headersWithCookie(extra: Record<string, string>): Record<string, string>
}

function createRpcTransport(options: RemoteItemClientOptions): RpcTransport {
  const base = options.baseUrl.replace(/\/+$/, '')
  const fetchImpl = options.fetch ?? fetch
  const prefix = options.rpcIdPrefix ?? 'client'
  let counter = 0

  const headersWithCookie = (extra: Record<string, string>): Record<string, string> =>
    options.cookie === undefined ? extra : { ...extra, cookie: options.cookie }

  const rpcResultOf = (payload: unknown): RpcResult | undefined => {
    if (!isRecord(payload)) return undefined
    const result = payload.result
    return isRecord(result) ? result : undefined
  }

  async function call<T>(namespace: string, method: string, args: Record<string, unknown>): Promise<T> {
    counter += 1
    const rpcId = `${prefix}-${String(counter)}`
    const body = {
      type: 'client-request',
      rpcId,
      method: `${namespace}/${method}`,
      payload: { args },
    }
    const headers = headersWithCookie({
      'content-type': 'application/json',
      origin: base,
    })
    let response: Response
    try {
      response = await fetchImpl(`${base}/api/${namespace}/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
    } catch (error) {
      throw new RemoteClientError('client/transport-error', messageOf(error), { details: error, rpcId })
    }
    const text = await response.text()
    let payload: unknown
    try {
      payload = JSON.parse(text)
    } catch (error) {
      throw new RemoteClientError(
        response.ok ? 'client/invalid-response' : 'client/http-error',
        response.ok ? `response is not JSON: ${messageOf(error)}` : `request failed with HTTP ${String(response.status)}`,
        { details: text, rpcId, httpStatus: response.status },
      )
    }
    const result = rpcResultOf(payload)
    if (result?.ok === true) return result.value as T
    if (result?.ok === false && isRecord(result.error)) {
      const error = result.error
      const code = error.code
      if (typeof code === 'string') {
        throw new RemoteClientError(
          code,
          typeof error.message === 'string' ? error.message : code,
          { details: error.details, rpcId, httpStatus: response.status },
        )
      }
    }
    if (!response.ok) {
      throw new RemoteClientError('client/http-error', `request failed with HTTP ${String(response.status)}`, {
        details: payload,
        rpcId,
        httpStatus: response.status,
      })
    }
    throw new RemoteClientError('client/invalid-response', 'response is missing a result', {
      details: payload,
      rpcId,
      httpStatus: response.status,
    })
  }

  return { base, fetchImpl, call, headersWithCookie }
}

/**
 * Create a `MatterBotsClient` that talks to a DSH Web host over HTTP.
 * @param options - host base URL, optional fetch override, cookie, and RPC id prefix.
 * @returns a remote client implementing `MatterBotsClient`.
 */
export function createRemoteMatterBotsClient(options: RemoteItemClientOptions): RemoteMatterBotsClient {
  const transport = createRpcTransport(options)
  return {
    listBots(): Promise<readonly Bot[]> {
      return transport.call<readonly Bot[]>('matterBots', 'listBots', {})
    },
    assign(itemId: string, request: AssignRequest): Promise<Item> {
      return transport.call<Item>('matterBots', 'assign', { itemId, request: withoutActor(request) })
    },
    dispatch(itemId: string, request?: DispatchRequest): Promise<Run> {
      const args: Record<string, unknown> = { itemId }
      if (request !== undefined) args.request = withoutActor(request)
      return transport.call<Run>('matterBots', 'dispatch', args)
    },
    getRun(runId: string): Promise<Run | null> {
      return transport.call<Run | null>('matterBots', 'getRun', { runId })
    },
    listRuns(request?: RunQuery): Promise<RunPage> {
      return transport.call<RunPage>('matterBots', 'listRuns', request === undefined ? {} : { request })
    },
    events(request: RunEventQuery = {}): Promise<RunEventPage> {
      return transport.call<RunEventPage>('matterBots', 'events', { request })
    },
  }
}

/**
 * Create a `MatterExternalClient` that talks to a DSH Web host over HTTP.
 * @param options - host base URL, optional fetch override, cookie, and RPC id prefix.
 * @returns a remote client implementing `MatterExternalClient`.
 */
export function createRemoteMatterExternalClient(options: RemoteItemClientOptions): RemoteMatterExternalClient {
  const transport = createRpcTransport(options)
  return {
    listExecutors(): Promise<readonly ExternalExecutor[]> {
      return transport.call<readonly ExternalExecutor[]>('matterExternal', 'listExecutors', {})
    },
    getTask(taskId: string): Promise<ExternalTask | null> {
      return transport.call<ExternalTask | null>('matterExternal', 'getTask', { taskId })
    },
    listTasks(request?: ExternalTaskQuery): Promise<ExternalTaskPage> {
      return transport.call<ExternalTaskPage>('matterExternal', 'listTasks', request === undefined ? {} : { request })
    },
    events(request: ExternalEventQuery = {}): Promise<ExternalEventPage> {
      return transport.call<ExternalEventPage>('matterExternal', 'events', { request })
    },
  }
}

/**
 * Create an `ItemClient` that talks to a DSH Web host over HTTP and SSE.
 * @param options - host base URL, optional fetch override, cookie, and RPC id prefix.
 * @returns a remote client implementing `ItemClient` and `subscribeEvents`.
 */
export function createRemoteItemClient(options: RemoteItemClientOptions): RemoteItemClient {
  const { base, fetchImpl, call, headersWithCookie } = createRpcTransport(options)

  const subscribeEvents = async (subscribe: SubscribeEventsOptions): Promise<void> => {
    const since = normalizeSince(subscribe.since)
    const init: RequestInit = {
      headers: headersWithCookie({ accept: 'text/event-stream', origin: base }),
    }
    if (subscribe.signal !== undefined) init.signal = subscribe.signal
    let response: Response
    try {
      response = await fetchImpl(`${base}/api/v1/events?since=${String(since)}`, init)
    } catch (error) {
      if (isAbortError(error) && subscribe.signal?.aborted === true) return
      throw new RemoteClientError('client/transport-error', messageOf(error), { details: error })
    }
    if (!response.ok || response.body === null) {
      throw new RemoteClientError(
        'client/http-error',
        `event stream request failed with HTTP ${String(response.status)}`,
        { details: { status: response.status }, httpStatus: response.status },
      )
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const deliver = async (block: string): Promise<void> => {
      const frame = parseSseBlock(block)
      if (frame !== null) await subscribe.onEvent(frame)
    }
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n')
        while (true) {
          const boundary = buffer.indexOf('\n\n')
          if (boundary === -1) break
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          await deliver(block)
        }
      }
      buffer = (buffer + decoder.decode()).replace(/\r\n/g, '\n')
      if (buffer.trim() !== '') await deliver(buffer.trim())
    } catch (error) {
      if (isAbortError(error) && subscribe.signal?.aborted === true) return
      throw error
    }
  }

  return {
    async get(id: string, getOptions?: GetOptions): Promise<ItemView | undefined> {
      const args: Record<string, unknown> = { id }
      if (getOptions !== undefined) args.options = getOptions
      const value = await call<ItemView | null>('matterItems', 'get', args)
      return value === null ? undefined : value
    },
    list(query?: ItemQuery): Promise<QueryResult> {
      return call<QueryResult>('matterItems', 'list', query === undefined ? {} : { query })
    },
    create(input: CreateInput): Promise<Item> {
      return call<Item>('matterItems', 'create', { request: withoutActor(input) })
    },
    update(id: string, patch: UpdatePatch): Promise<Item> {
      return call<Item>('matterItems', 'update', { id, request: withoutActor(patch) })
    },
    attach(id: string, capabilityId: string, input: AttachInput): Promise<Item> {
      return call<Item>('matterItems', 'attach', { id, capabilityId, request: withoutActor(input) })
    },
    detach(id: string, capabilityId: string, input: DetachInput): Promise<Item> {
      return call<Item>('matterItems', 'detach', { id, capabilityId, request: withoutActor(input) })
    },
    setFields(id: string, capabilityId: string, input: SetFieldsInput): Promise<Item> {
      return call<Item>('matterItems', 'setFields', { id, capabilityId, request: withoutActor(input) })
    },
    derive(id: string, capabilityId: string): Promise<unknown> {
      return call<unknown>('matterItems', 'derive', { id, capabilityId })
    },
    capabilities(): Promise<readonly CapabilityDescriptor[]> {
      return call<readonly CapabilityDescriptor[]>('matterItems', 'capabilities', {})
    },
    answer(itemId: string, request: AnswerRequest): Promise<Item> {
      return call<Item>('matterItems', 'answer', { itemId, request: withoutActor(request) })
    },
    events(request: EventQuery = {}): Promise<EventPage> {
      return call<EventPage>('matterItems', 'events', { request })
    },
    subscribeEvents,
  }
}
