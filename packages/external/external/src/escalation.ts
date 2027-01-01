/** Pure escalation decision builder for rejected, failed, and overdue external tasks. */
import { ITEM_LIMITS, type Item } from '@matter/item'
import { truncateChars } from '@matter/bot'
import { EXTERNAL_SYSTEM_ACTOR, type EscalationReason, type ExternalTask } from './types.ts'

/** Decision field values for an external task escalation Item. */
export interface ExternalEscalationDecisionFields {
  readonly kind: 'decision'
  readonly prompt: string
  readonly options: readonly ['retry', 'cancel']
  readonly recommended: 'retry'
}

/** Create input pieces for an external task escalation decision Item. */
export interface ExternalEscalationDecisionPlan {
  readonly title: string
  readonly capabilities: readonly ['decision']
  readonly fields: ExternalEscalationDecisionFields
  readonly actor: 'system'
}

const REASON_LABELS: Readonly<Record<EscalationReason, string>> = {
  rejected: '拒绝',
  failed: '失败',
  overdue: '逾期',
}

/**
 * Build the decision Item created when an external task is rejected, failed,
 * or overdue. The decision has no session or parent, and its actor is `system`.
 */
export function buildExternalEscalationDecision(
  item: Item,
  task: ExternalTask,
  reason: EscalationReason,
): ExternalEscalationDecisionPlan {
  const title = truncateChars(`升级：${item.title}`, ITEM_LIMITS.titleMaxLength)
  const summary = task.summary !== undefined ? `，摘要：${task.summary}` : ''
  const prompt = `${item.id} 的外部任务${REASON_LABELS[reason]}（task: ${task.id}, executor: ${task.executorId}${summary}）`
  return {
    title,
    capabilities: ['decision'],
    fields: {
      kind: 'decision',
      prompt,
      options: ['retry', 'cancel'],
      recommended: 'retry',
    },
    actor: EXTERNAL_SYSTEM_ACTOR,
  }
}