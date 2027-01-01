/**
 * Shared seven-state list fixtures: eight Items covering all statuses,
 * assignment, single/two-sided schedules, child progress, and sortable times.
 */
import type { CapabilityDescriptor, Item } from '../src/client/contract/index.ts'

const DAY = 24 * 60 * 60 * 1000
export const LIST_BASE = Date.UTC(2026, 11, 27, 12, 0, 0)

/** Capability descriptors used by the list interaction tests. */
export const LIST_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    id: 'children',
    label: 'Children',
    fields: {},
    version: 1,
  },
  {
    id: 'progress',
    label: 'Progress',
    fields: {},
    dependsOn: ['children'],
    version: 1,
  },
  {
    id: 'assignment',
    label: 'Assignment',
    fields: { assignee: { type: 'string' } },
    version: 1,
  },
  {
    id: 'schedule',
    label: 'Schedule',
    fields: { start: { type: 'date' }, end: { type: 'date' } },
    version: 1,
  },
  {
    id: 'priority',
    label: '优先级',
    description: '事项的优先级',
    fields: {
      level: { type: 'enum', enum: ['none', 'low', 'medium', 'high', 'urgent'], default: 'none' },
    },
    version: 1,
  },
]

function item(seed: {
  id: string
  title: string
  status: Item['status']
  createdAt: number
  updatedAt: number
  parentId?: string | null
  capabilities?: readonly string[]
  fields?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}): Item {
  return {
    id: seed.id,
    title: seed.title,
    status: seed.status,
    rev: 1,
    createdAt: seed.createdAt,
    updatedAt: seed.updatedAt,
    parentId: seed.parentId ?? null,
    capabilities: seed.capabilities ?? [],
    fields: seed.fields ?? {},
  }
}

/** Eight Items covering all seven statuses and every trailing list property. */
export const LIST_ITEMS: readonly Item[] = [
  item({
    id: 'ITM-1',
    title: '接入远程契约的 SSE 重放',
    status: 'in_progress',
    createdAt: LIST_BASE + 7 * DAY,
    updatedAt: LIST_BASE + 8 * DAY,
    capabilities: ['children', 'progress', 'assignment', 'schedule', 'priority'],
    fields: {
      assignment: { assignee: 'BOT-1' },
      schedule: { start: '2027-01-02', end: '2027-01-08' },
      priority: { level: 'urgent' },
    },
  }),
  item({
    id: 'ITM-2',
    title: 'Item 内核',
    status: 'done',
    parentId: 'ITM-1',
    createdAt: LIST_BASE + 1 * DAY,
    updatedAt: LIST_BASE + 2 * DAY,
  }),
  item({
    id: 'ITM-3',
    title: '客户端外壳',
    status: 'todo',
    parentId: 'ITM-1',
    createdAt: LIST_BASE + 2 * DAY,
    updatedAt: LIST_BASE + 3 * DAY,
    capabilities: ['assignment', 'schedule', 'priority'],
    fields: {
      assignment: { assignee: 'BOT-2' },
      schedule: { start: '2027-01-05' },
      priority: { level: 'high' },
    },
  }),
  item({
    id: 'ITM-4',
    title: '门店保洁外包',
    status: 'backlog',
    createdAt: LIST_BASE + 3 * DAY,
    updatedAt: LIST_BASE + 4 * DAY,
    capabilities: ['schedule'],
    fields: { schedule: { end: '2027-01-09' } },
  }),
  item({
    id: 'ITM-5',
    title: '招牌与菜单设计',
    status: 'in_review',
    createdAt: LIST_BASE + 4 * DAY,
    updatedAt: LIST_BASE + 5 * DAY,
    capabilities: ['assignment', 'priority'],
    fields: { assignment: { assignee: 'BOT-3' }, priority: { level: 'medium' } },
  }),
  item({
    id: 'ITM-6',
    title: '旧方案',
    status: 'canceled',
    createdAt: LIST_BASE + 5 * DAY,
    updatedAt: LIST_BASE + 6 * DAY,
  }),
  item({
    id: 'ITM-7',
    title: '重复条目',
    status: 'duplicate',
    createdAt: LIST_BASE + 6 * DAY,
    updatedAt: LIST_BASE + 7 * DAY,
  }),
  item({
    id: 'ITM-8',
    title: '第二待办',
    status: 'todo',
    createdAt: LIST_BASE,
    updatedAt: LIST_BASE + 9 * DAY,
    capabilities: ['priority'],
    fields: { priority: { level: 'low' } },
  }),
]
