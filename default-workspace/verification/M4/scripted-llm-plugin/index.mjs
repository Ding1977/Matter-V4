/**
 * Verification-only scripted LLM adapter for the isolated M4 DSH host.
 *
 * Registers the `matter-scripted` provider with `ctx.llm.registerAdapter`.
 * The adapter inspects the conversation's user messages for scripted markers:
 * `[m4:fail-once]` fails the first model call of a Run and succeeds on later
 * calls, `[m4:fail-always]` fails every call, `[m4:delay:<ms>]` delays the
 * successful reply so browser polling can observe the running state, and any
 * other prompt produces a fixed assistant text reply. It performs no network
 * or credential access and is mounted only by the M4 verification profile.
 */
export const name = 'matter-scripted-llm'

export const inject = ['llm']

const PROVIDER = 'matter-scripted'
const SUCCESS_TEXT = 'M4 scripted run complete: the bot finished the assigned Item and wrote back its verification summary.'
const FAILURE = {
  message: 'matter-scripted: simulated model failure',
  code: 'SCRIPTED_FAILURE',
}

function textOfMessage(message) {
  if (!message || !Array.isArray(message.content)) return ''
  let text = ''
  for (const block of message.content) {
    if (block && block.type === 'text' && typeof block.text === 'string') text += block.text
  }
  return text
}

function latestUserText(options) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message && message.role === 'user') return textOfMessage(message)
  }
  return ''
}

function findMarker(options) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || message.role !== 'user') continue
    const text = textOfMessage(message)
    if (text.includes('[m4:fail-once]')) return 'fail-once'
    if (text.includes('[m4:fail-always]')) return 'fail-always'
  }
  return 'none'
}

const DEFAULT_SUCCESS_DELAY_MS = 1500

function delayMsOf(options) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || message.role !== 'user') continue
    const match = /\[m4:delay:(\d+)\]/.exec(textOfMessage(message))
    if (match !== null) return Math.min(30_000, Number(match[1]))
  }
  return null
}

class ScriptedAdapter {
  providerInfo(provider) {
    return { id: provider, name: 'Matter scripted (verification only)' }
  }

  providerRetryPolicy() {
    return {
      mode: 'normal',
      maxRetries: 0,
      retryableCodes: [],
      initialDelayMs: 0,
      maxDelayMs: 0,
      jitterRatio: 0,
    }
  }

  async resolveModel(provider, model) {
    return { provider, id: model, name: model }
  }

  async prepareCall(provider, model, signal) {
    return {
      model: await this.resolveModel(provider, model, signal),
      stream: (options) => this.stream(options),
    }
  }

  async * stream(options) {
    const signal = options.signal
    if (signal?.aborted) {
      yield {
        type: 'finish',
        reason: { kind: 'aborted', failure: { message: 'matter-scripted: aborted', code: 'ABORTED' } },
      }
      return
    }
    const marker = findMarker(options)
    const sessionKey = typeof options.sessionId === 'string'
      ? options.sessionId.replace(/-\d+$/, '')
      : (latestUserText(options).slice(0, 128) || 'anonymous')
    if (marker === 'fail-always') {
      yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 0 } }
      yield { type: 'finish', reason: { kind: 'error', failure: FAILURE } }
      return
    }
    if (marker === 'fail-once') {
      const count = (ScriptedAdapter.calls.get(sessionKey) ?? 0) + 1
      ScriptedAdapter.calls.set(sessionKey, count)
      if (count === 1) {
        yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 0 } }
        yield { type: 'finish', reason: { kind: 'error', failure: FAILURE } }
        return
      }
    }
    const delayMs = delayMsOf(options) ?? DEFAULT_SUCCESS_DELAY_MS
    if (delayMs > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
    if (signal?.aborted) {
      yield {
        type: 'finish',
        reason: { kind: 'aborted', failure: { message: 'matter-scripted: aborted', code: 'ABORTED' } },
      }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: SUCCESS_TEXT }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: SUCCESS_TEXT } }
    yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 18 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

ScriptedAdapter.calls = new Map()

export function apply(ctx) {
  ctx.llm.registerAdapter([PROVIDER], new ScriptedAdapter())
}
