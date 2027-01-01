import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashReceiptToken } from '@matter/external'
import {
  CALLBACK_MAX_BODY_BYTES,
  CALLBACK_PATH,
  createCallbackHandler,
  registerCallbackRoute,
  type CallbackHandler,
} from '../src/callback.ts'
import { createClock, createDomain, makeItem, type TestClock } from './helpers.ts'

const servers: Server[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => { resolve() })
  })))
})

interface TestRoute {
  readonly kind: string
  readonly path: string
  readonly auth?: string
  readonly handler: CallbackHandler
}

interface Started {
  readonly base: string
  readonly domain: ReturnType<typeof createDomain>
  readonly clock: TestClock
  readonly route: () => TestRoute | undefined
  readonly disposeRoute: () => void
}

async function start(): Promise<Started> {
  const clock = createClock()
  const domain = createDomain(clock.read)
  const routes = new Map<string, TestRoute>()
  const disposeRoute = registerCallbackRoute(
    { receipts: domain.receipts, tasks: domain.taskStore },
    {
      register(route) {
        routes.set(route.path, route as TestRoute)
        return () => { routes.delete(route.path) }
      },
    },
  )
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://x').pathname
    const route = routes.get(pathname)
    if (route === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    void route.handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return {
    base: `http://127.0.0.1:${String(address.port)}`,
    domain,
    clock,
    route: () => routes.get(CALLBACK_PATH),
    disposeRoute,
  }
}

interface CallOptions {
  readonly method?: string
  readonly token?: string
  readonly authorization?: string
  readonly body?: unknown
  readonly rawBody?: string
}

interface CallResult {
  readonly status: number
  readonly headers: Headers
  readonly json: unknown
  readonly text: string
}

async function call(base: string, options: CallOptions = {}): Promise<CallResult> {
  const headers: Record<string, string> = {}
  if (options.authorization !== undefined) headers.authorization = options.authorization
  else if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`
  if (options.body !== undefined || options.rawBody !== undefined) headers['content-type'] = 'application/json'
  const raw = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body))
  const response = await fetch(`${base}${CALLBACK_PATH}`, {
    method: options.method ?? 'POST',
    headers,
    ...(raw === undefined ? {} : { body: raw }),
  })
  const text = await response.text()
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (_error) {
    // Non-JSON responses keep json undefined for shape assertions.
    json = undefined
  }
  return { status: response.status, headers: response.headers, json, text }
}

function dispatchTask(
  started: Started,
  options: { readonly executorId?: string; readonly itemTitle?: string; readonly deadlineAt?: number } = {},
): { readonly taskId: string; readonly itemId: string; readonly token: string } {
  const item = makeItem(started.domain.items, options.itemTitle ?? 'Callback Item')
  const result = started.domain.tasks.dispatch(
    item.id,
    {
      executorId: options.executorId ?? 'EXT-1',
      ...(options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }),
    },
    'user:owner',
  )
  return { taskId: result.task.id, itemId: item.id, token: result.receiptToken }
}

function prepareExecutor(started: Started): void {
  started.domain.executors.createExecutor({ name: 'Worker', type: 'robot' })
}

class FakeResponse {
  status = 0
  headers: Record<string, string> = {}
  body = ''

  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.status = status
    this.headers = headers
    return this
  }

  end(chunk?: string): this {
    if (chunk !== undefined) this.body += chunk
    return this
  }

  json(): unknown {
    return JSON.parse(this.body)
  }
}

function fakeRequest(options: {
  readonly method?: string
  readonly authorization?: string
  readonly body?: string
  readonly fail?: Error
}): IncomingMessage {
  const req = {
    method: options.method ?? 'POST',
    headers: options.authorization === undefined ? {} : { authorization: options.authorization },
    async *[Symbol.asyncIterator]() {
      if (options.fail !== undefined) throw options.fail
      yield Buffer.from(options.body ?? '{}')
    },
  }
  return req as unknown as IncomingMessage
}

function asResponse(res: FakeResponse): ServerResponse {
  return res as unknown as ServerResponse
}

describe('matterExternal callback route', () => {
  it('registers an exact anonymous route and removes it on disposal', async () => {
    const started = await start()
    const route = started.route()
    expect(route).toMatchObject({ kind: 'exact', path: CALLBACK_PATH, auth: 'anonymous' })
    expect(typeof route?.handler).toBe('function')
    started.disposeRoute()
    expect(started.route()).toBeUndefined()
    const missing = await call(started.base, { body: {} })
    expect(missing.status).toBe(404)
  })

  it('applies accepted, in_progress, and completed receipts and advances the Item', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started)

    const accepted = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 1, status: 'accepted', summary: 'taken' },
    })
    expect(accepted.status).toBe(200)
    expect(accepted.headers.get('content-type')).toContain('application/json')
    expect(accepted.headers.get('cache-control')).toBe('no-store')
    expect(accepted.json).toMatchObject({
      task: { id: task.taskId, status: 'accepted', lastReceiptSeq: 1, summary: 'taken' },
    })
    expect(JSON.stringify(accepted.json)).not.toContain(task.token)
    expect(accepted.text).not.toContain(task.token)
    expect((accepted.json as { task: Record<string, unknown> }).task).not.toHaveProperty('receiptToken')

    const progress = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 2, status: 'in_progress', summary: 'working' },
    })
    expect(progress.status).toBe(200)
    expect(progress.json).toMatchObject({ task: { status: 'in_progress', lastReceiptSeq: 2 } })

    const evidence = [
      { kind: 'deliverable', label: 'Contract', value: 'https://external.example/contract-42.pdf' },
      { kind: 'text', label: 'Report', value: 'accepted' },
    ]
    const completed = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 3, status: 'completed', summary: 'ready', evidence },
    })
    expect(completed.status).toBe(200)
    expect(completed.headers.get('cache-control')).toBe('no-store')
    expect(completed.json).toMatchObject({
      task: { status: 'completed', lastReceiptSeq: 3, summary: 'ready', evidence },
    })
    expect(JSON.stringify(completed.json)).not.toContain(task.token)

    expect(started.domain.items.get(task.itemId)?.status).toBe('done')
    const itemEvents = started.domain.store.readEvents({ since: 0, limit: 500 }).events
    const itemUpdates = itemEvents.filter(event => event.kind === 'item/updated')
    expect(itemUpdates.map(event => event.payload.actor)).toEqual(['user:owner', 'external:EXT-1'])
    expect(itemUpdates[1]?.payload).toMatchObject({
      item: { status: 'done' },
      changed: ['status'],
    })

    const events = started.domain.taskStore.readEvents({ since: 0, limit: 500 }).events
    expect(events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/accepted',
      'external/progress',
      'external/completed',
    ])
    expect(events[1]?.payload).toMatchObject({ actor: 'external:EXT-1', receiptSeq: 1 })
    expect(events[2]?.payload).toMatchObject({ actor: 'external:EXT-1', receiptSeq: 2, summary: 'working' })
    expect(events[3]?.payload).toMatchObject({
      actor: 'external:EXT-1',
      receiptSeq: 3,
      summary: 'ready',
      evidence,
    })
  })

  it('treats duplicate and out-of-order receipts as idempotent no-ops', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started)

    const accepted = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 2, status: 'accepted' },
    })
    expect(accepted.status).toBe(200)
    const eventsAfterAccepted = started.domain.taskStore.readEvents({ since: 0 }).events.length

    const duplicate = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 2, status: 'completed', summary: 'dup' },
    })
    expect(duplicate.status).toBe(200)
    expect(duplicate.json).toMatchObject({
      task: { status: 'accepted', lastReceiptSeq: 2 },
    })
    expect(started.domain.taskStore.readEvents({ since: 0 }).events.length).toBe(eventsAfterAccepted)

    const old = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 1, status: 'completed', summary: 'stale' },
    })
    expect(old.status).toBe(200)
    expect(old.json).toMatchObject({ task: { status: 'accepted', lastReceiptSeq: 2 } })
    expect(started.domain.taskStore.readEvents({ since: 0 }).events.length).toBe(eventsAfterAccepted)
  })

  it('rejects active state regressions with transition-invalid and terminal receipts with task-closed', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started)

    await call(started.base, { token: task.token, body: { taskId: task.taskId, seq: 1, status: 'accepted' } })
    await call(started.base, { token: task.token, body: { taskId: task.taskId, seq: 2, status: 'in_progress' } })
    const regression = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 3, status: 'accepted' },
    })
    expect(regression.status).toBe(409)
    expect(regression.json).toMatchObject({
      code: 'external/transition-invalid',
      details: { taskId: task.taskId, from: 'in_progress', to: 'accepted' },
    })
    expect(started.domain.tasks.getTask(task.taskId)).toMatchObject({
      status: 'in_progress',
      lastReceiptSeq: 2,
    })
    expect(started.domain.taskStore.readEvents({ since: 0 }).events).toHaveLength(3)

    const completed = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 4, status: 'completed', summary: 'done' },
    })
    expect(completed.status).toBe(200)
    const closed = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 5, status: 'completed', summary: 'again' },
    })
    expect(closed.status).toBe(409)
    expect(closed.json).toMatchObject({
      code: 'external/task-closed',
      details: { taskId: task.taskId, status: 'completed' },
    })
    expect(started.domain.taskStore.readEvents({ since: 0 }).events).toHaveLength(4)
  })

  it('enforces token presence, format, lookup, binding, and task existence', async () => {
    const started = await start()
    prepareExecutor(started)
    const first = dispatchTask(started, { itemTitle: 'First' })
    const second = dispatchTask(started, { itemTitle: 'Second' })

    const missing = await call(started.base, {
      body: { taskId: first.taskId, seq: 1, status: 'accepted' },
    })
    expect(missing.status).toBe(401)
    expect(missing.headers.get('cache-control')).toBe('no-store')
    expect(missing.json).toMatchObject({
      code: 'external/unauthorized',
      details: { reason: 'missing-token' },
    })
    expect(missing.text).not.toContain(first.token)

    for (const authorization of ['Token abc', 'Bearer', 'Bearer a b']) {
      const malformed = await call(started.base, {
        authorization,
        body: { taskId: first.taskId, seq: 1, status: 'accepted' },
      })
      expect(malformed.status).toBe(401)
      expect(malformed.json).toMatchObject({
        code: 'external/unauthorized',
        details: { reason: 'invalid-token' },
      })
    }

    const unknown = await call(started.base, {
      token: 'unknown-token',
      body: { taskId: first.taskId, seq: 1, status: 'accepted' },
    })
    expect(unknown.status).toBe(401)
    expect(unknown.json).toMatchObject({
      code: 'external/unauthorized',
      details: { reason: 'invalid-token' },
    })
    expect(unknown.text).not.toContain('unknown-token')

    const mismatch = await call(started.base, {
      token: first.token,
      body: { taskId: second.taskId, seq: 1, status: 'accepted' },
    })
    expect(mismatch.status).toBe(403)
    expect(mismatch.json).toMatchObject({
      code: 'external/token-mismatch',
      details: { taskId: second.taskId },
    })

    started.domain.taskStore.putTokenHash(hashReceiptToken('orphan-token'), 'TASK-404')
    const orphan = await call(started.base, {
      token: 'orphan-token',
      body: { taskId: 'TASK-404', seq: 1, status: 'accepted' },
    })
    expect(orphan.status).toBe(404)
    expect(orphan.json).toMatchObject({
      code: 'external/task-not-found',
      details: { taskId: 'TASK-404' },
    })
  })

  it('answers 405 for non-POST methods with allow: POST', async () => {
    const started = await start()
    const get = await call(started.base, { method: 'GET' })
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    expect(get.headers.get('cache-control')).toBe('no-store')
    expect(get.json).toMatchObject({
      code: 'external/invalid',
      details: { field: 'method' },
    })
  })

  it('enforces the body size limit and strict JSON validation', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started)

    const oversizedBody = JSON.stringify({
      taskId: task.taskId,
      seq: 1,
      status: 'accepted',
      summary: 'x'.repeat(CALLBACK_MAX_BODY_BYTES),
    })
    expect(Buffer.byteLength(oversizedBody)).toBeGreaterThan(CALLBACK_MAX_BODY_BYTES)
    const oversized = await call(started.base, { token: task.token, rawBody: oversizedBody })
    expect(oversized.status).toBe(413)
    expect(oversized.json).toMatchObject({
      code: 'external/invalid',
      details: { field: 'body' },
    })
    expect(oversized.text).not.toContain(task.token)

    const invalidJson = await call(started.base, { token: task.token, rawBody: '{' })
    expect(invalidJson.status).toBe(400)
    expect(invalidJson.json).toMatchObject({
      code: 'external/invalid',
      details: { field: 'body' },
    })

    const unknownField = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 1, status: 'accepted', actor: 'user:owner' },
    })
    expect(unknownField.status).toBe(400)
    expect(unknownField.json).toMatchObject({
      code: 'external/invalid',
      details: { field: 'actor' },
    })

    const badSeq = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 0, status: 'accepted' },
    })
    expect(badSeq.status).toBe(400)
    expect(badSeq.json).toMatchObject({
      code: 'external/invalid',
      details: { field: 'seq' },
    })

    const unexpectedEvidence = await call(started.base, {
      token: task.token,
      body: {
        taskId: task.taskId,
        seq: 1,
        status: 'accepted',
        evidence: [{ kind: 'text', label: 'x', value: 'y' }],
      },
    })
    expect(unexpectedEvidence.status).toBe(400)
    expect(unexpectedEvidence.json).toMatchObject({
      code: 'external/invalid',
      details: { field: 'evidence' },
    })

    const baseBody = JSON.stringify({ taskId: task.taskId, seq: 1, status: 'accepted' })
    const padded = baseBody + ' '.repeat(CALLBACK_MAX_BODY_BYTES - Buffer.byteLength(baseBody))
    expect(Buffer.byteLength(padded)).toBe(CALLBACK_MAX_BODY_BYTES)
    const boundary = await call(started.base, { token: task.token, rawBody: padded })
    expect(boundary.status).toBe(200)
    expect(boundary.json).toMatchObject({ task: { status: 'accepted', lastReceiptSeq: 1 } })
  })

  it('marks overdue tasks and escalates before rejecting the late receipt', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started, { deadlineAt: 2_000 })
    started.clock.value = 2_000

    const late = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 1, status: 'completed', summary: 'late' },
    })
    expect(late.status).toBe(409)
    expect(late.json).toMatchObject({
      code: 'external/task-closed',
      details: { taskId: task.taskId, status: 'overdue' },
    })
    const stored = started.domain.tasks.getTask(task.taskId)
    expect(stored).toMatchObject({ status: 'overdue' })
    expect(stored?.escalationItemId).toBeDefined()
    const decision = started.domain.items.get(stored?.escalationItemId ?? '')
    expect(decision?.capabilities).toEqual(['decision'])
    const events = started.domain.taskStore.readEvents({ since: 0 }).events
    expect(events.map(event => event.kind)).toEqual([
      'external/dispatched',
      'external/overdue',
      'external/escalated',
    ])
    expect(events[1]?.payload).toMatchObject({ actor: 'system' })
    const created = started.domain.store.readEvents({ since: 0 }).events
      .filter(event => event.kind === 'item/created' && event.payload.actor === 'system')
    expect(created).toHaveLength(1)
    expect(started.domain.items.get(task.itemId)?.status).toBe('in_progress')
  })

  it('records escalationError when the decision Item cannot be created', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started)
    vi.spyOn(started.domain.items, 'create').mockImplementation(() => {
      throw new Error('decision failed')
    })

    const rejected = await call(started.base, {
      token: task.token,
      body: { taskId: task.taskId, seq: 1, status: 'rejected', summary: 'cannot' },
    })
    expect(rejected.status).toBe(200)
    expect(rejected.json).toMatchObject({ task: { status: 'rejected' } })
    expect((rejected.json as { task: Record<string, unknown> }).task).not.toHaveProperty('escalationItemId')
    const events = started.domain.taskStore.readEvents({ since: 0 }).events
    expect(events.map(event => event.kind)).toEqual(['external/dispatched', 'external/rejected'])
    expect(events[1]?.payload).toMatchObject({ actor: 'external:EXT-1', escalationError: 'decision failed' })
  })

  it('handles empty and missing Authorization headers directly', async () => {
    const started = await start()
    const handler = createCallbackHandler({
      receipts: started.domain.receipts,
      tasks: started.domain.taskStore,
    })

    for (const authorization of [undefined, '', '   ']) {
      const res = new FakeResponse()
      await handler(fakeRequest({ authorization }), asResponse(res))
      expect(res.status).toBe(401)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.json()).toMatchObject({
        code: 'external/unauthorized',
        details: { reason: 'missing-token' },
      })
    }
  })

  it('maps unexpected handler failures to external/internal 500 responses', async () => {
    const started = await start()
    prepareExecutor(started)
    const task = dispatchTask(started)

    const failingError = createCallbackHandler({
      receipts: {
        applyReceipt: () => {
          throw new Error('boom')
        },
      },
      tasks: started.domain.taskStore,
    })
    const errorRes = new FakeResponse()
    await failingError(fakeRequest({
      authorization: `Bearer ${task.token}`,
      body: JSON.stringify({ taskId: task.taskId, seq: 1, status: 'accepted' }),
    }), asResponse(errorRes))
    expect(errorRes.status).toBe(500)
    expect(errorRes.json()).toMatchObject({
      code: 'external/internal',
      details: { reason: 'boom' },
    })

    const failingValue = createCallbackHandler({
      receipts: {
        applyReceipt: () => {
          throw 'kaboom'
        },
      },
      tasks: started.domain.taskStore,
    })
    const valueRes = new FakeResponse()
    await failingValue(fakeRequest({
      authorization: `Bearer ${task.token}`,
      body: JSON.stringify({ taskId: task.taskId, seq: 1, status: 'accepted' }),
    }), asResponse(valueRes))
    expect(valueRes.status).toBe(500)
    expect(valueRes.json()).toMatchObject({
      code: 'external/internal',
      details: { reason: 'kaboom' },
    })

    const handler = createCallbackHandler({
      receipts: started.domain.receipts,
      tasks: started.domain.taskStore,
    })
    const streamRes = new FakeResponse()
    await handler(fakeRequest({
      authorization: `Bearer ${task.token}`,
      fail: new Error('stream broke'),
    }), asResponse(streamRes))
    expect(streamRes.status).toBe(500)
    expect(streamRes.json()).toMatchObject({
      code: 'external/internal',
      details: { reason: 'stream broke' },
    })
    expect(streamRes.body).not.toContain(task.token)
  })
})
