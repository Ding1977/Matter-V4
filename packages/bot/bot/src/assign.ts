/** Assignment of an Item to a Bot through the `assignment` capability. */
import { ItemError, type Item, type ItemService } from '@matter/item'
import { BotError } from './errors.ts'
import type { BotStore } from './stores.ts'

/** Input to `assignBot`. */
export interface AssignBotInput {
  /** Item to assign. */
  readonly itemId: string
  /** Bot id to store in `assignment.assignee`. */
  readonly botId: string
  /** Calling actor recorded on the Item event. */
  readonly actor: string
}

/**
 * Validate the Item and Bot exist, then attach `assignment` if missing or
 * update `assignment.assignee`; reassignment leaves active Runs untouched.
 */
export function assignBot(items: ItemService, bots: BotStore, input: AssignBotInput): Item {
  const item = items.get(input.itemId)
  if (item === undefined) throw new ItemError('item/not-found', { itemId: input.itemId })
  if (bots.getBot(input.botId) === undefined) {
    throw new BotError('bot/not-found', { botId: input.botId })
  }
  if (item.capabilities.includes('assignment')) {
    return items.setFields(item.id, 'assignment', {
      values: { assignee: input.botId },
      actor: input.actor,
    })
  }
  return items.attach(item.id, 'assignment', {
    values: { assignee: input.botId },
    actor: input.actor,
  })
}
