/** Pure retry and escalation rules for failed Run attempts. */
import { ITEM_LIMITS, type Item } from '@matter/item'
import type { Run, RunError } from './types.ts'

/** Whether another attempt is allowed after `attempts` begun attempts. */
export function willRetry(attempts: number, maxAttempts: number): boolean {
  return attempts < maxAttempts
}

/** Truncate text to at most `maxChars` UTF-16 code units. */
export function truncateChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return text.slice(0, maxChars)
}

/** Truncate text to at most `maxBytes` UTF-8 bytes without splitting a code point. */
export function truncateUtf8Bytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text
  let bytes = 0
  let result = ''
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > maxBytes) break
    bytes += size
    result += char
  }
  return result
}

/** Input to the escalation decision builder. */
export interface EscalationDecisionInput {
  /** Failed Item. */
  readonly item: Item
  /** Exhausted Run. */
  readonly run: Run
  /** Failure of the final attempt. */
  readonly error: RunError
  /** Session id of the final failed attempt. */
  readonly sessionId: string
}

/** Decision field values for an escalation Item. */
export interface EscalationDecisionFields {
  readonly kind: 'decision'
  readonly prompt: string
  readonly options: readonly ['retry', 'cancel']
  readonly recommended: 'retry'
  readonly sessionId: string
}

/** Create input pieces for the escalation decision Item. */
export interface EscalationDecisionPlan {
  readonly title: string
  readonly capabilities: readonly ['decision']
  readonly fields: EscalationDecisionFields
  readonly actor: string
}

/**
 * Build the decision Item created when a Run exhausts its attempts. The
 * decision has no parent and its actor is derived from the persisted `Run.botId`.
 */
export function buildEscalationDecision(input: EscalationDecisionInput): EscalationDecisionPlan {
  const actor = `bot:${input.run.botId}`
  const title = truncateChars(`升级：${input.item.title}`, ITEM_LIMITS.titleMaxLength)
  const prompt = `${input.item.id} 的执行失败：${input.error.code} ${input.error.message}（run: ${input.run.id}, session: ${input.sessionId}）`
  return {
    title,
    capabilities: ['decision'],
    fields: {
      kind: 'decision',
      prompt,
      options: ['retry', 'cancel'],
      recommended: 'retry',
      sessionId: input.sessionId,
    },
    actor,
  }
}
