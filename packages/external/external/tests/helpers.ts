import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type Item,
  type ItemEventKind,
  type ItemEventPayloadMap,
} from '@matter/item'
import { ExecutorService } from '../src/executor-service.ts'
import { MemoryExternalStore, MemoryExternalTaskStore } from '../src/memory.ts'
import { ReceiptService } from '../src/receipt.ts'
import { TaskService } from '../src/task-service.ts'
import type { ExternalTask } from '../src/types.ts'
import { isExternalError } from '../src/errors.ts'
import { isItemError } from '@matter/item'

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
  const executors = new MemoryExternalStore()
  const tasks = new MemoryExternalTaskStore()
  const executorService = new ExecutorService({ store: executors, now })
  const taskService = new TaskService({ items, executors, tasks, now })
  const receiptService = new ReceiptService({ items, tasks, now })
  return { store, registry, bus, itemEvents, items, executors, tasks, executorService, taskService, receiptService }
}

export function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isExternalError(error) || isItemError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

export function createExecutor(
  domain: ReturnType<typeof createDomain>,
  overrides: Partial<{ name: string; type: 'human' | 'robot' | 'system' }> = {},
) {
  return domain.executorService.createExecutor({
    name: overrides.name ?? 'External',
    type: overrides.type ?? 'system',
  })
}

export function createItem(
  domain: ReturnType<typeof createDomain>,
  title = 'Task',
  extra: Partial<Parameters<ItemService['create']>[0]> = {},
): Item {
  return domain.items.create({ title, actor: 'user:owner', ...extra })
}

export function sampleTask(overrides: Partial<ExternalTask> & Pick<ExternalTask, 'id'>): ExternalTask {
  return {
    itemId: 'ITM-1',
    executorId: 'EXT-1',
    status: 'dispatched',
    deadlineAt: 10000,
    lastReceiptSeq: 0,
    evidence: [],
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  }
}