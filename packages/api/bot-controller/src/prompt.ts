/**
 * Pure dispatch prompt and session-result extraction rules.
 *
 * The worker sends one prompt per attempt and turns the final DSH session
 * record into a run summary and evidence references. Neither the prompt nor
 * the extracted evidence carries tokens, cookies, or host paths.
 *
 * @module @matter/bot-controller/prompt
 */
import {
  BOT_LIMITS,
  fail,
  succeed,
  truncateChars,
  truncateUtf8Bytes,
  type EvidenceRef,
  type WorkerOutcome,
} from '@matter/bot'
import type { JsonValue } from './dto.ts'

/** One DSH session event as read by the worker. */
export interface SessionEventRecord {
  /** DSH event type, for example `assistant/message`. */
  readonly type: string
  /** JSON-safe event payload. */
  readonly data?: JsonValue
}

/** Input to `buildDispatchPrompt`. */
export interface DispatchPromptInput {
  /** Target Item id. */
  readonly itemId: string
  /** Target Item title. */
  readonly title: string
  /** Assigned Bot id. */
  readonly botId: string
  /** Optional caller instructions from the Run. */
  readonly instructions?: string
}

/**
 * Build the fixed dispatch prompt for one attempt.
 * @param input - Item identity, title, Bot id, and optional instructions.
 * @returns the model-facing prompt text.
 */
export function buildDispatchPrompt(input: DispatchPromptInput): string {
  const lines = [
    '你被指派执行一个 Matter Item，请完成下面的工作。',
    '',
    `Item：${input.itemId}`,
    `标题：${input.title}`,
    `指派（assignment）：${input.botId}`,
  ]
  if (input.instructions !== undefined) lines.push('', '补充指示：', input.instructions)
  lines.push('', '完成后用一段文字总结结果与证据，并列出交付物路径。')
  return lines.join('\n')
}

/** Input to `runOutcomeOf`. */
export interface RunOutcomeInput {
  /** Session id of the completed attempt. */
  readonly sessionId: string
  /** Complete session event log for the attempt. */
  readonly events: readonly SessionEventRecord[]
}

/**
 * Turn a completed session log into a worker outcome.
 * @param input - session id and its event log.
 * @returns success with summary and evidence, or a failure outcome.
 */
export function runOutcomeOf(input: RunOutcomeInput): WorkerOutcome {
  const failedTurn = failedTurnOf(input.events)
  if (failedTurn !== undefined) return fail({ code: 'worker/failed', message: failedTurn })
  const message = finalAssistantMessage(input.events)
  if (message === undefined) {
    return fail({ code: 'worker/invalid-result', message: 'session has no final assistant message' })
  }
  return succeed({
    summary: truncateUtf8Bytes(assistantText(message), BOT_LIMITS.summaryMaxBytes),
    evidence: evidenceOf(input.events, input.sessionId),
  })
}

function recordOf(value: JsonValue | undefined): Readonly<Record<string, JsonValue>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Readonly<Record<string, JsonValue>>
    : undefined
}

function stringOf(value: JsonValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function failedTurnOf(events: readonly SessionEventRecord[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type !== 'turn/end') continue
    const reason = recordOf(recordOf(event.data)?.['reason'])
    const kind = stringOf(reason?.['kind'])
    if (kind === 'completed' || kind === 'max-tokens') return undefined
    if (kind === 'error') return `turn failed: ${failureText(reason?.['error'])}`
    if (kind === undefined) return undefined
    return `turn ended: ${kind}`
  }
  return undefined
}

function failureText(value: JsonValue | undefined): string {
  const record = recordOf(value)
  if (record === undefined) return 'unknown error'
  const message = stringOf(record['message'])
  if (message !== undefined) return message
  const code = stringOf(record['code'])
  return code ?? 'unknown error'
}

function finalAssistantMessage(events: readonly SessionEventRecord[]): Readonly<Record<string, JsonValue>> | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type !== 'assistant/message') continue
    const message = recordOf(recordOf(event.data)?.['message'])
    if (message !== undefined) return message
  }
  return undefined
}

function assistantText(message: Readonly<Record<string, JsonValue>>): string {
  const content = message['content']
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    const record = recordOf(block)
    if (record === undefined) continue
    if (record['type'] !== 'text') continue
    const value = stringOf(record['text'])
    if (value !== undefined) text += value
  }
  return text
}

function evidenceOf(events: readonly SessionEventRecord[], sessionId: string): EvidenceRef[] {
  const evidence: EvidenceRef[] = []
  const maxDeliverables = BOT_LIMITS.maxEvidence - 1
  for (const event of events) {
    if (event.type !== 'deliverables/presented') continue
    const files = recordOf(event.data)?.['files']
    if (!Array.isArray(files)) continue
    for (const file of files) {
      if (evidence.length >= maxDeliverables) break
      const record = recordOf(file)
      if (record === undefined) continue
      const path = stringOf(record['path'])
      if (path === undefined || path.length === 0) continue
      const description = stringOf(record['description'])
      const label = description !== undefined && description.length > 0 ? description : path
      evidence.push({
        kind: 'deliverable',
        label: truncateChars(label, BOT_LIMITS.evidenceFieldMaxLength),
        value: truncateChars(path, BOT_LIMITS.evidenceFieldMaxLength),
      })
    }
  }
  evidence.push({ kind: 'session', label: '会话记录', value: truncateChars(sessionId, BOT_LIMITS.evidenceFieldMaxLength) })
  return evidence
}
