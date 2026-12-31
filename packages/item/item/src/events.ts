/** Event kinds and payload types emitted by the kernel. */
import type { Item } from './types.ts'

/** Event kinds emitted by the kernel. */
export const ITEM_EVENT_KINDS = [
  'item/created',
  'item/updated',
  'capability/attached',
  'capability/detached',
] as const

/** One event kind name. */
export type ItemEventKind = (typeof ITEM_EVENT_KINDS)[number]

/** Payload of `item/created`. */
export interface ItemCreatedPayload {
  readonly item: Item
  readonly actor: string
  readonly at: number
  readonly requestId?: string
}

/** Payload of `item/updated`. */
export interface ItemUpdatedPayload {
  readonly item: Item
  readonly changed: readonly string[]
  readonly actor: string
  readonly at: number
  readonly requestId?: string
}

/** Payload of `capability/attached` and `capability/detached`. */
export interface CapabilityEventPayload {
  readonly itemId: string
  readonly capabilityId: string
  readonly actor: string
  readonly at: number
  readonly requestId?: string
}

/** Payload type per event kind. */
export interface ItemEventPayloadMap {
  'item/created': ItemCreatedPayload
  'item/updated': ItemUpdatedPayload
  'capability/attached': CapabilityEventPayload
  'capability/detached': CapabilityEventPayload
}

/** Handler for one event kind. */
export type ItemEventHandler<K extends ItemEventKind> = (payload: ItemEventPayloadMap[K]) => void

/** Receives subscriber failures without failing the write. */
export type ItemEventHandlerError = (error: unknown) => void

/** Receives kernel events. */
export interface EventSink {
  emit<K extends ItemEventKind>(kind: K, payload: ItemEventPayloadMap[K]): void
}

interface Subscription {
  readonly handler: (payload: unknown) => void
  readonly onError?: ItemEventHandlerError
}

/** Synchronous event bus: delivers in order and isolates subscriber failures. */
export class EventBus implements EventSink {
  private readonly subscriptions = new Map<ItemEventKind, Subscription[]>()

  /**
   * Register a handler for one event kind and return an idempotent unsubscribe
   * function. Handlers for an event run in registration order on `emit`.
   */
  on<K extends ItemEventKind>(
    kind: K,
    handler: ItemEventHandler<K>,
    onError?: ItemEventHandlerError,
  ): () => void {
    const list = this.subscriptions.get(kind) ?? []
    const subscription: Subscription = {
      handler: handler as (payload: unknown) => void,
      ...(onError !== undefined ? { onError } : {}),
    }
    list.push(subscription)
    this.subscriptions.set(kind, list)
    return () => {
      const current = this.subscriptions.get(kind)
      if (current === undefined) return
      const index = current.indexOf(subscription)
      if (index === -1) return
      current.splice(index, 1)
      if (current.length === 0) this.subscriptions.delete(kind)
    }
  }

  /**
   * Deliver one event synchronously to a snapshot of the subscribers registered
   * for `kind`. A throwing handler is reported to its own `onError` handler and
   * never interrupts other subscribers or propagates to the caller.
   */
  emit<K extends ItemEventKind>(kind: K, payload: ItemEventPayloadMap[K]): void {
    const list = this.subscriptions.get(kind)
    if (list === undefined || list.length === 0) return
    for (const subscription of [...list]) {
      try {
        subscription.handler(payload)
      } catch (error) {
        try {
          subscription.onError?.(error)
        } catch {
          // An error handler failure is dropped so it cannot interrupt later subscribers.
        }
      }
    }
  }
}
