import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type Item,
} from '@matter/item'
import {
  BotService,
  MemoryBotStore,
  MemoryRunStore,
  RunService,
  type Bot,
  type Run,
  type WorkerRequest,
} from '@matter/bot'

export function createDomain(now?: () => number) {
  const store = new MemoryItemStore()
  const registry = new CapabilityRegistry()
  registerBuiltinCapabilities(registry)
  const events = new EventBus()
  const items = new ItemService({ store, registry, events, ...(now === undefined ? {} : { now }) })
  const runs = new MemoryRunStore()
  const bots = new MemoryBotStore(runs)
  const botService = new BotService({ store: bots, ...(now === undefined ? {} : { now }) })
  const runService = new RunService({ items, bots, runs, ...(now === undefined ? {} : { now }) })
  return { store, registry, events, items, runs, bots, botService, runService }
}

export function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'BOT-1',
    name: 'Worker',
    owner: 'user:owner',
    folder: 'worker',
    preset: 'default',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  }
}

export function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'ITM-1',
    title: 'Task',
    status: 'open',
    rev: 1,
    createdAt: 1000,
    updatedAt: 1000,
    parentId: null,
    capabilities: ['assignment'],
    fields: { assignment: { assignee: 'BOT-1' } },
    ...overrides,
  }
}

export function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'RUN-1',
    itemId: 'ITM-1',
    botId: 'BOT-1',
    status: 'running',
    attempts: 1,
    maxAttempts: 2,
    instructions: 'do it',
    evidence: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  }
}

export function makeRequest(overrides: Partial<WorkerRequest> = {}): WorkerRequest {
  return {
    run: makeRun(),
    item: makeItem(),
    bot: makeBot(),
    attempt: 1,
    sessionId: 'matter-RUN-1-1',
    signal: new AbortController().signal,
    ...overrides,
  }
}
