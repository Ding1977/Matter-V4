/**
 * External receipt callback route (`POST /api/matterExternal/callback`).
 *
 * The route is registered on the DSH webserver as an exact path with
 * `auth: 'anonymous'`: it bypasses the Gateway and `resolveCaller`, and the
 * handler authenticates each request with the per-task `Authorization: Bearer
 * <receiptToken>` header. The flow is: method check (405 + `allow: POST`),
 * token presence/format/lookup (401), body size and JSON parsing (413/400),
 * then `ReceiptService.applyReceipt` for strict field validation, token/task
 * binding (403), idempotency, state machine, overdue checks, and escalation.
 * Success and idempotent no-ops answer 200 `{ task }`; errors answer
 * `{ code, message, details }` with the mapped HTTP status. Tokens never
 * appear in responses or logs.
 *
 * @module @matter/external-controller/callback
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  ExternalError,
  externalErrorHttpStatus,
  hashReceiptToken,
  isExternalError,
  type ExternalTaskStore,
  type ReceiptService,
} from '@matter/external'

/** Path the callback route is registered under. */
export const CALLBACK_PATH = '/api/matterExternal/callback'

/** Maximum accepted receipt body size in bytes. */
export const CALLBACK_MAX_BODY_BYTES = 65536

/** Structural slice of DSH's `webServer` used to register the callback route. */
export interface CallbackWebServer {
  register(route: {
    readonly kind: 'exact'
    readonly path: string
    readonly auth?: 'anonymous' | 'required' | 'deny'
    readonly handler: CallbackHandler
  }): () => void
}

/** Dependencies for the callback handler. */
export interface CallbackHandlerDeps {
  /** Receipt application service. */
  readonly receipts: Pick<ReceiptService, 'applyReceipt'>
  /** Task store used for token hash lookup before reading the body. */
  readonly tasks: Pick<ExternalTaskStore, 'getTaskIdByTokenHash' | 'getTask'>
}

/** Handler answering one callback HTTP request. */
export type CallbackHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

interface FailureShape {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(JSON.stringify(body))
}

function bearerTokenOf(header: string | undefined): string {
  if (header === undefined || header.trim() === '') {
    throw new ExternalError('external/unauthorized', { reason: 'missing-token' })
  }
  const match = /^Bearer +(\S+)$/.exec(header.trim())
  if (match === null) {
    throw new ExternalError('external/unauthorized', { reason: 'invalid-token' })
  }
  return match[1]
}

function verifyToken(tasks: CallbackHandlerDeps['tasks'], token: string): void {
  const taskId = tasks.getTaskIdByTokenHash(hashReceiptToken(token))
  if (taskId === undefined) {
    throw new ExternalError('external/unauthorized', { reason: 'invalid-token' })
  }
  if (tasks.getTask(taskId) === undefined) {
    throw new ExternalError('external/task-not-found', { taskId })
  }
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let total = 0
  let tooLarge = false
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk as Uint8Array)
    total += buffer.length
    if (total > limit) {
      tooLarge = true
      continue
    }
    chunks.push(buffer)
  }
  if (tooLarge) return null
  return Buffer.concat(chunks, total)
}

function parseJsonBody(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'))
  } catch (_error) {
    // Malformed JSON is reported as external/invalid without echoing the body.
    throw new ExternalError('external/invalid', { field: 'body', reason: 'body must be valid JSON' })
  }
}

function internalFailure(error: unknown): FailureShape {
  const reason = error instanceof Error ? error.message : String(error)
  return { code: 'external/internal', message: 'callback failed', details: { reason } }
}

async function serveCallback(
  deps: CallbackHandlerDeps,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    const failure = new ExternalError('external/invalid', {
      field: 'method',
      reason: 'only POST is allowed',
    })
    sendJson(res, 405, failure.toJSON(), { allow: 'POST' })
    return
  }
  const token = bearerTokenOf(req.headers.authorization)
  verifyToken(deps.tasks, token)
  const body = await readBody(req, CALLBACK_MAX_BODY_BYTES)
  if (body === null) {
    const failure = new ExternalError('external/invalid', {
      field: 'body',
      reason: `body must be at most ${String(CALLBACK_MAX_BODY_BYTES)} bytes`,
    })
    sendJson(res, 413, failure.toJSON())
    return
  }
  const parsed = parseJsonBody(body)
  const task = deps.receipts.applyReceipt(token, parsed)
  sendJson(res, 200, { task })
}

/**
 * Build the callback handler with token verification and receipt application.
 * @param deps - receipt service and task store.
 * @returns handler answering one HTTP request.
 */
export function createCallbackHandler(deps: CallbackHandlerDeps): CallbackHandler {
  return async (req, res) => {
    try {
      await serveCallback(deps, req, res)
    } catch (error) {
      if (isExternalError(error)) {
        sendJson(res, error.httpStatus, error.toJSON())
        return
      }
      sendJson(res, externalErrorHttpStatus('external/internal'), internalFailure(error))
    }
  }
}

/**
 * Register the callback route on a webserver-like service.
 * @param deps - receipt service and task store.
 * @param webServer - the DSH webserver (`ctx.webServer`), typed structurally.
 * @returns disposer removing the route.
 */
export function registerCallbackRoute(deps: CallbackHandlerDeps, webServer: CallbackWebServer): () => void {
  return webServer.register({
    kind: 'exact',
    path: CALLBACK_PATH,
    auth: 'anonymous',
    handler: createCallbackHandler(deps),
  })
}
