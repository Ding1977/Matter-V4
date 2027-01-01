#!/usr/bin/env node
/**
 * M5 verification stand-in for an external system.
 *
 * An independent Node process that talks to the isolated DSH host over real
 * loopback HTTP. It never sends a DSH cookie and authenticates only with the
 * per-task `receiptToken` passed by the verification runner. Commands arrive
 * as newline-delimited JSON on stdin and answers leave as newline-delimited
 * JSON on stdout:
 *
 *   { id, method?, path?, token?, headers?, body?, rawBody?, padToBytes?, base? }
 *     -> { id, status, headers: { allow, cache-control, content-type }, body }
 *   { id, action: 'sequence', base, token, taskId, steps: [{ seq, status, summary?, evidence? }] }
 *     -> { id, results: [<single response>, ...] }
 *
 * A request with `token` sends `Authorization: Bearer <token>`; omitting it
 * sends no Authorization header. `sequence` drives a multi-step receipt flow
 * (accepted → in_progress → completed, or rejected / failed) itself.
 *
 * Usage: node fake-external-system.mjs --base http://127.0.0.1:<port>
 */
import http from 'node:http'
import readline from 'node:readline'

function parseArgs(argv) {
  let base = null
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--base' && argv[i + 1] !== undefined) base = argv[++i]
    else throw new Error(`unknown argument: ${argv[i]}`)
  }
  return { base }
}

function parseBody(text) {
  try {
    return JSON.parse(text)
  } catch (_error) {
    return text
  }
}

function sendOnce(defaultBase, command) {
  const base = command.base ?? defaultBase
  if (typeof base !== 'string' || base.length === 0) {
    return Promise.reject(new Error('missing base URL'))
  }
  const url = new URL(command.path ?? '/api/matterExternal/callback', base)
  const method = command.method ?? 'POST'
  const headers = { ...(command.headers ?? {}) }
  if (command.token !== undefined && command.token !== null) {
    headers.authorization = `Bearer ${command.token}`
  }
  let payload = null
  if (command.rawBody !== undefined) {
    payload = Buffer.from(String(command.rawBody), 'utf8')
  } else if (command.body !== undefined) {
    payload = Buffer.from(JSON.stringify(command.body), 'utf8')
  }
  if (payload !== null && typeof command.padToBytes === 'number' && command.padToBytes > payload.length) {
    payload = Buffer.concat([payload, Buffer.alloc(command.padToBytes - payload.length, 0x20)])
  }
  if (payload !== null) {
    if (headers['content-type'] === undefined) headers['content-type'] = 'application/json'
    headers['content-length'] = String(payload.length)
  }
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port === '' ? 80 : Number(url.port),
      path: `${url.pathname}${url.search}`,
      method,
      headers,
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({
          status: res.statusCode ?? 0,
          headers: {
            allow: res.headers.allow ?? null,
            'cache-control': res.headers['cache-control'] ?? null,
            'content-type': res.headers['content-type'] ?? null,
          },
          body: parseBody(text),
        })
      })
    })
    req.on('error', reject)
    if (payload !== null) req.write(payload)
    req.end()
  })
}

async function handleCommand(defaultBase, command) {
  if (command.action === 'sequence') {
    const results = []
    for (const step of command.steps ?? []) {
      const body = {
        taskId: command.taskId,
        seq: step.seq,
        status: step.status,
        ...(step.summary !== undefined ? { summary: step.summary } : {}),
        ...(step.evidence !== undefined ? { evidence: step.evidence } : {}),
      }
      const response = await sendOnce(defaultBase, {
        base: command.base,
        path: command.path,
        token: command.token,
        headers: command.headers,
        body,
      })
      results.push(response)
      if (response.status < 200 || response.status >= 300) break
    }
    return { results }
  }
  return sendOnce(defaultBase, command)
}

function writeLine(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

const options = parseArgs(process.argv.slice(2))
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (trimmed.length === 0) return
  let command
  try {
    command = JSON.parse(trimmed)
  } catch (_error) {
    writeLine({ id: null, error: 'invalid command JSON' })
    return
  }
  const id = command.id ?? null
  void handleCommand(options.base, command)
    .then((result) => {
      writeLine({ id, ...result })
    })
    .catch((error) => {
      writeLine({ id, error: String(error?.message ?? error) })
    })
})
rl.on('close', () => {
  process.exit(0)
})
writeLine({ ready: true, pid: process.pid })
