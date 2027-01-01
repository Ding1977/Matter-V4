/**
 * M6 local loopback fake external integration system.
 *
 * Serves `GET /issue?provider=<provider>&externalId=<externalId>` with a
 * deterministic 200 JSON body `{ state, summary }`. Failure branches keyed by
 * the externalId prefix let verification exercise every provider failure
 * mapping without a network or credentials:
 *
 * - `fail-json-*`: 200 with an invalid JSON body.
 * - `fail-state-*`: 200 with an oversized state field.
 * - `fail-*`: 500 error status.
 *
 * The server only accepts GET on `/issue` (no write endpoints exist), binds
 * 127.0.0.1 on an ephemeral port by default, and can be started as a child
 * process that prints one JSON line with its endpoint for runners.
 *
 * Usage: node fake-integration-system.mjs [--host 127.0.0.1] [--port 0]
 */
import http from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 0
const ISSUE_PATH = '/issue'
const MAX_STATE_LENGTH = 100
const OVERSIZED_STATE = 'x'.repeat(MAX_STATE_LENGTH + 1)

/**
 * Build the JSON response description for one issue query.
 * @param {{ provider: string, externalId: string }} query - parsed query values.
 * @returns {{ status: number, body: string, contentType: string }} response description.
 */
export function issueResponseOf(query) {
  const { provider, externalId } = query
  if (externalId.startsWith('fail-json-')) {
    return { status: 200, body: '{"state": "open", ', contentType: 'application/json' }
  }
  if (externalId.startsWith('fail-state-')) {
    return {
      status: 200,
      body: JSON.stringify({ state: OVERSIZED_STATE }),
      contentType: 'application/json',
    }
  }
  if (externalId.startsWith('fail-')) {
    return {
      status: 500,
      body: JSON.stringify({ error: 'simulated failure', provider, externalId }),
      contentType: 'application/json',
    }
  }
  return {
    status: 200,
    body: JSON.stringify({
      state: 'in-progress',
      summary: `Fake status for ${provider}/${externalId}`,
    }),
    contentType: 'application/json',
  }
}

function sendJson(response, status, body, contentType = 'application/json') {
  response.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  response.end(body)
}

/**
 * Create the request handler; requests are appended to `requests`.
 * @param {Array<{ method: string, path: string, provider: string, externalId: string }>} requests - request log.
 * @returns {(request: http.IncomingMessage, response: http.ServerResponse) => void} HTTP handler.
 */
export function createHandler(requests) {
  return (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const method = request.method ?? 'GET'
    const provider = url.searchParams.get('provider') ?? ''
    const externalId = url.searchParams.get('externalId') ?? ''
    requests.push({ method, path: url.pathname, provider, externalId })

    if (url.pathname !== ISSUE_PATH) {
      sendJson(response, 404, JSON.stringify({ error: 'not found' }))
      return
    }
    if (method !== 'GET') {
      sendJson(response, 405, JSON.stringify({ error: 'method not allowed' }))
      return
    }
    if (provider === '' || externalId === '') {
      sendJson(response, 400, JSON.stringify({ error: 'provider and externalId are required' }))
      return
    }
    const result = issueResponseOf({ provider, externalId })
    sendJson(response, result.status, result.body, result.contentType)
  }
}

/**
 * Start a loopback fake integration system.
 * @param {{ host?: string, port?: number }} [options] - bind host and port; port 0 chooses an ephemeral port.
 * @returns {Promise<{ host: string, port: number, endpoint: string, requests: Array<{ method: string, path: string, provider: string, externalId: string }>, close: () => Promise<void> }>} running server handle.
 */
export async function startFakeIntegrationSystem(options = {}) {
  const host = options.host ?? DEFAULT_HOST
  const port = options.port ?? DEFAULT_PORT
  const requests = []
  const server = http.createServer(createHandler(requests))
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, host, () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })
  const address = server.address()
  const actualPort = typeof address === 'object' && address !== null ? address.port : port
  let closed = false
  return {
    host,
    port: actualPort,
    endpoint: `http://${host}:${String(actualPort)}${ISSUE_PATH}`,
    requests,
    close() {
      if (closed) return Promise.resolve()
      closed = true
      return new Promise((resolveClose) => {
        server.close(() => resolveClose())
        server.closeAllConnections?.()
      })
    },
  }
}

function parseArgs(argv) {
  const options = { host: DEFAULT_HOST, port: DEFAULT_PORT }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--host' && argv[i + 1] !== undefined) options.host = argv[++i]
    else if (arg === '--port' && argv[i + 1] !== undefined) options.port = Number(argv[++i])
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const fake = await startFakeIntegrationSystem(options)
  process.stdout.write(`${JSON.stringify({ port: fake.port, endpoint: fake.endpoint })}\n`)
  const shutdown = () => {
    void fake.close().finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`fake-integration-system fatal: ${String(error?.stack ?? error)}\n`)
    process.exitCode = 1
  })
}
