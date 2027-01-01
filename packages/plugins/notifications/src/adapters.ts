/**
 * Notification adapter registry, built-in `memory` adapter, and delivery
 * failure isolation.
 *
 * The built-in `memory` adapter is a recording adapter that always succeeds;
 * the record written by the store is its evidence. Custom adapters register by
 * unique channel and receive one delivery attempt per decision; a thrown error
 * becomes a `failed` notification record without retry or propagation.
 *
 * @module @matter/plugin-notifications/adapters
 */
import { NotificationError } from './errors.ts'
import type { AdapterSendInput, NotificationAdapter } from './types.ts'

/** Channel name of the built-in recording adapter. */
export const MEMORY_CHANNEL = 'memory'

/** Built-in recording adapter: accepts every delivery and records nothing itself. */
export const memoryAdapter: NotificationAdapter = {
  channel: MEMORY_CHANNEL,
  send: () => undefined,
}

/** Outcome of one adapter delivery attempt before the record is stored. */
export type AdapterOutcome =
  | { readonly status: 'delivered' }
  | { readonly status: 'failed'; readonly error: string }

function errorTextOf(error: unknown): string {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  return String(error)
}

/**
 * Invoke one adapter and isolate any thrown failure into a `failed` outcome.
 * @param adapter - target channel adapter.
 * @param input - notification record and decision Item metadata.
 * @returns the delivery outcome; never throws for adapter failures.
 */
export async function deliverViaAdapter(
  adapter: NotificationAdapter,
  input: AdapterSendInput,
): Promise<AdapterOutcome> {
  try {
    await adapter.send(input)
    return { status: 'delivered' }
  } catch (error) {
    return { status: 'failed', error: errorTextOf(error) }
  }
}

/** Registry of channel adapters bound to the notification service lifetime. */
export class NotificationAdapterRegistry {
  private readonly adapters = new Map<string, NotificationAdapter>()

  /**
   * Register a channel adapter; duplicate channels and empty channels are rejected.
   * @param adapter - adapter to register.
   * @returns an idempotent disposer removing this registration.
   */
  register(adapter: NotificationAdapter): () => void {
    const channel = adapter.channel
    if (typeof channel !== 'string' || channel.trim().length === 0) {
      throw new NotificationError('notification/invalid', {
        field: 'channel',
        reason: 'channel must be a non-empty string',
      })
    }
    if (this.adapters.has(channel)) {
      throw new NotificationError('notification/invalid', {
        field: 'channel',
        reason: `channel ${channel} is already registered`,
      })
    }
    this.adapters.set(channel, adapter)
    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.adapters.get(channel) === adapter) this.adapters.delete(channel)
    }
  }

  /**
   * Snapshot registered adapters in registration order.
   * @returns registered adapters.
   */
  list(): NotificationAdapter[] {
    return [...this.adapters.values()]
  }

  /** Remove every registered adapter. */
  dispose(): void {
    this.adapters.clear()
  }
}
