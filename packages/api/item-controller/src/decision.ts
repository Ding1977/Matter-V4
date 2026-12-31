/**
 * Answer rules for the `decision` capability.
 *
 * Rule evaluation is a pure function over the Item snapshot; the write stays in
 * `ItemService.setFields`, so one accepted answer advances `rev` once and
 * appends one `item/updated` event. Failures reuse kernel error codes.
 *
 * @module @matter/item-controller/decision
 */
import { ItemError, type Item } from '@matter/item'

/** Capability id carrying the decision fields and state machine. */
export const DECISION_CAPABILITY = 'decision'

/** Values written by one accepted answer. */
export interface DecisionAnswer {
  /** Accepted answer text, unchanged. */
  readonly answer: string
  /** Terminal business state. */
  readonly state: 'answered'
}

/**
 * Validate one answer against the decision state machine and options.
 *
 * Rejects a missing Item (`item/not-found`), an Item without `decision`
 * (`capability/not-attached`), an already answered decision (`item/invalid`),
 * and an empty or non-string answer (`item/field-invalid`). A `decision` or
 * `approval` Item requires the answer to be a member of `options`; a
 * `question` Item accepts any non-empty string. Missing `kind` counts as the
 * default `decision`.
 * @param item - current Item snapshot, or `undefined` when not found.
 * @param itemId - requested Item id used in failure details.
 * @param answer - raw answer value from the request.
 * @returns the fields to write through `setFields`.
 */
export function planDecisionAnswer(item: Item | undefined, itemId: string, answer: unknown): DecisionAnswer {
  if (item === undefined) throw new ItemError('item/not-found', { itemId })
  if (!item.capabilities.includes(DECISION_CAPABILITY)) {
    throw new ItemError('capability/not-attached', { itemId, capabilityId: DECISION_CAPABILITY })
  }

  const fields: Readonly<Record<string, unknown>> = item.fields[DECISION_CAPABILITY] ?? {}
  if (fields.state === 'answered') throw new ItemError('item/invalid', { field: 'state' })
  if (typeof answer !== 'string' || answer.trim().length === 0) {
    throw new ItemError('item/field-invalid', {
      capabilityId: DECISION_CAPABILITY,
      field: 'answer',
      reason: 'answer must be a non-empty string',
    })
  }

  const kind = typeof fields.kind === 'string' ? fields.kind : 'decision'
  if (kind !== 'question') {
    const options: readonly unknown[] = Array.isArray(fields.options) ? fields.options : []
    if (!options.includes(answer)) {
      throw new ItemError('item/field-invalid', {
        capabilityId: DECISION_CAPABILITY,
        field: 'answer',
        reason: `answer must be one of the declared options for kind ${kind}`,
      })
    }
  }

  return { answer, state: 'answered' }
}
