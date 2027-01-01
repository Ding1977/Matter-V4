import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type ItemEventKind,
  type ItemEventPayloadMap,
} from '@matter/item'
import { BotService } from '../src/bot-service.ts'
import { MemoryBotStore, MemoryRunStore } from '../src/memory.ts'
import { RunService } from '../src/run-service.ts'
import type { BotWorker, WorkerOutcome, WorkerRequest } from '../src/runtime.ts'

export interface ItemEventRecord {
  readonly kind: ItemEventKind
  readonly payload: ItemEventPayloadMap[ItemEventKind]
}

export function createClock(start = 1000): { now: () => number; advance: (ms?: number) => void } {
  let current = start
  return {
    now: () => current,
    advance: (ms = 1) => {
      current += ms
    },
  }
}

export function createDomain(now: () => number = createClock().now) {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry({ attachedItemIds: id => store.attachedItemIds(id) })
  registerBuiltinCapabilities(registry)
  const bus = new EventBus()
  const itemEvents: ItemEventRecord[] = []
  bus.on('item/created', payload => itemEvents.push({ kind: 'item/created', payload }))
  bus.on('item/updated', payload => itemEvents.push({ kind: 'item/updated', payload }))
  bus.on('capability/attached', payload => itemEvents.push({ kind: 'capability/attached', payload }))
  bus.on('capability/detached', payload => itemEvents.push({ kind: 'capability/detached', payload }))
  const items = new ItemService({ store, registry, events: bus, now })
  const runs = new MemoryRunStore()
  const bots = new MemoryBotStore(runs)
  const botService = new BotService({ store: bots, now })
  const runService = new RunService({ items, bots, runs, now })
  return { store, registry, bus, itemEvents, items, runs, bots, botService, runService }
}

export function createBot(botService: BotService, name = 'Worker', actor = 'user:owner') {
  return botService.createBot({ name, actor })
}

export function scriptedWorker(outcomes: readonly WorkerOutcome[]): {
  worker: BotWorker
  calls: WorkerRequest[]
} {
  const calls: WorkerRequest[] = []
  let index = 0
  const worker: BotWorker = {
    run: (request: WorkerRequest): Promise<WorkerOutcome> => {
      calls.push(request)
      const outcome = outcomes[index]
      index += 1
      if (outcome === undefined) return Promise.reject(new Error('worker script exhausted'))
      return Promise.resolve(outcome)
    },
  }
  return { worker, calls }
}

export function deferredWorker(): {
  worker: BotWorker
  calls: WorkerRequest[]
  resolve: (outcome: WorkerOutcome) => void
  reject: (error: unknown) => void
} {
  const calls: WorkerRequest[] = []
  const resolvers: Array<{ resolve: (outcome: WorkerOutcome) => void; reject: (error: unknown) => void }> = []
  const worker: BotWorker = {
    run: (request: WorkerRequest): Promise<WorkerOutcome> => {
      calls.push(request)
      return new Promise<WorkerOutcome>((resolve, reject) => {
        resolvers.push({ resolve, reject })
      })
    },
  }
  return {
    worker,
    calls,
    resolve: outcome => resolvers[0]?.resolve(outcome),
    reject: error => resolvers[0]?.reject(error),
  }
}
