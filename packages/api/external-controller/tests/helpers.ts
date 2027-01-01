import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type Item,
} from '@matter/item'
import {
  ExecutorService,
  MemoryExternalStore,
  MemoryExternalTaskStore,
  ReceiptService,
  TaskService,
} from '@matter/external'

/** Mutable clock for deterministic domain tests. */
export interface TestClock {
  /** Current epoch milliseconds. */
  value: number
  /** Read the current time. */
  read: () => number
  /** Advance the clock and return the new time. */
  advance: (ms: number) => number
}

/** Create a mutable test clock starting at `start`. */
export function createClock(start = 1_000): TestClock {
  const clock: TestClock = {
    value: start,
    read: () => clock.value,
    advance: (ms: number) => {
      clock.value += ms
      return clock.value
    },
  }
  return clock
}

/** In-memory Item kernel with built-in capabilities and deterministic optional clock. */
export function createItemDomain(now?: () => number) {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  const events = new EventBus()
  const items = new ItemService({
    store,
    registry,
    events,
    ...(now === undefined ? {} : { now }),
  })
  return { store, registry, events, items }
}

/** In-memory external domain wired to an Item service. */
export function createExternalDomain(items: ItemService, now?: () => number) {
  const executorStore = new MemoryExternalStore()
  const taskStore = new MemoryExternalTaskStore()
  const executors = new ExecutorService({
    store: executorStore,
    ...(now === undefined ? {} : { now }),
  })
  const tasks = new TaskService({
    items,
    executors: executorStore,
    tasks: taskStore,
    ...(now === undefined ? {} : { now }),
  })
  const receipts = new ReceiptService({
    items,
    tasks: taskStore,
    ...(now === undefined ? {} : { now }),
  })
  return { executorStore, taskStore, executors, tasks, receipts }
}

/** Complete in-memory domain: Item kernel plus external executor services. */
export function createDomain(now?: () => number) {
  const itemDomain = createItemDomain(now)
  const external = createExternalDomain(itemDomain.items, now)
  return { ...itemDomain, ...external }
}

/** Create an open Item owned by the deployment owner. */
export function makeItem(items: ItemService, title = 'External Item'): Item {
  return items.create({ title, actor: 'user:owner' })
}
