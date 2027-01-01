/**
 * Shared Item and capability fixtures for the Matter main-panel component tests.
 */
import type { CapabilityDescriptor, Item, ItemStatus } from '../src/client/contract/index.ts'

/** Capability descriptors covering attached and un-attached test cases. */
export const TEST_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    id: 'acceptance',
    label: 'Acceptance',
    fields: { criteria: { type: 'string[]' } },
    version: 1,
  },
  {
    id: 'milestone',
    label: 'Milestone',
    fields: {
      title: { type: 'string' },
      targetDate: { type: 'date' },
    },
    version: 1,
  },
  {
    id: 'decision',
    label: 'Decision',
    fields: {
      kind: { type: 'enum', enum: ['decision', 'question', 'approval'] },
    },
    version: 1,
  },
  {
    id: 'phase',
    label: 'Phase',
    fields: { name: { type: 'string' } },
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

interface ItemSeed {
  readonly id: string
  readonly title: string
  readonly status: ItemStatus
  readonly createdAt: number
  readonly updatedAt: number
  readonly parentId?: string | null
  readonly capabilities?: readonly string[]
  readonly fields?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

function seedItem(seed: ItemSeed): Item {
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

const DAY = 24 * 60 * 60 * 1000
const BASE = Date.UTC(2026, 11, 27, 12, 0, 0)

/** Four Items spanning all lifecycle statuses and attached capabilities. */
export const TEST_ITEMS: readonly Item[] = [
  seedItem({
    id: 'ITM-12',
    title: '接入远程契约的 SSE 重放',
    status: 'in_progress',
    createdAt: BASE + 3 * DAY,
    updatedAt: BASE + 4 * DAY,
    capabilities: ['acceptance', 'milestone', 'priority'],
    fields: {
      acceptance: { criteria: ['三条准则', '全链路可重放'] },
      milestone: { title: 'M3a', targetDate: '2027-01-15' },
      priority: { level: 'urgent' },
    },
  }),
  seedItem({
    id: 'ITM-11',
    title: '补齐决策队列回答规则',
    status: 'in_progress',
    createdAt: BASE + 2 * DAY,
    updatedAt: BASE + 3 * DAY,
    capabilities: ['decision', 'priority'],
    fields: {
      decision: { kind: 'decision' },
      priority: { level: 'high' },
    },
  }),
  seedItem({
    id: 'ITM-10',
    title: '设计列表 / 表格 / 看板切换',
    status: 'todo',
    createdAt: BASE + 1 * DAY,
    updatedAt: BASE + 2 * DAY,
    capabilities: ['priority'],
    fields: { priority: { level: 'low' } },
  }),
  seedItem({
    id: 'ITM-08',
    title: 'M1 内核演示脚本',
    status: 'done',
    createdAt: BASE,
    updatedAt: BASE + DAY,
  }),
]

/** Capability descriptors for the M3b progress, calendar, card, and map views. */
export const TEST_M3B_CAPABILITIES: readonly CapabilityDescriptor[] = [
  ...TEST_CAPABILITIES,
  {
    id: 'schedule',
    label: 'Schedule',
    fields: { start: { type: 'date' }, end: { type: 'date' } },
    version: 1,
  },
  {
    id: 'dependency',
    label: 'Dependency',
    fields: { blockedBy: { type: 'string[]' } },
    version: 1,
  },
  {
    id: 'geo',
    label: 'Location',
    fields: {
      lat: { type: 'number' },
      lng: { type: 'number' },
      label: { type: 'string' },
    },
    version: 1,
  },
]

/** M3b fixture Items covering schedules, dependencies, milestones, geo, and undated rows. */
export const TEST_M3B_ITEMS: readonly Item[] = [
  seedItem({
    id: 'ITM-12',
    title: '接入远程契约的 SSE 重放',
    status: 'in_progress',
    createdAt: BASE + 3 * DAY,
    updatedAt: BASE + 4 * DAY,
    capabilities: ['acceptance', 'milestone', 'schedule', 'dependency'],
    fields: {
      acceptance: { criteria: ['三条准则', '全链路可重放'] },
      milestone: { title: 'M3a', targetDate: '2027-01-15' },
      schedule: { start: '2027-01-05', end: '2027-01-20' },
      dependency: { blockedBy: ['ITM-10'] },
    },
  }),
  seedItem({
    id: 'ITM-11',
    title: '补齐决策队列回答规则',
    status: 'in_progress',
    createdAt: BASE + 2 * DAY,
    updatedAt: BASE + 3 * DAY,
    capabilities: ['decision', 'schedule', 'dependency'],
    fields: {
      decision: { kind: 'decision' },
      schedule: { start: '2027-01-08', end: '2027-01-18' },
      dependency: { blockedBy: ['ITM-12', 'GHOST-1'] },
    },
  }),
  seedItem({
    id: 'ITM-10',
    title: '设计三视图',
    status: 'todo',
    createdAt: BASE + 1 * DAY,
    updatedAt: BASE + 2 * DAY,
    capabilities: ['schedule', 'dependency'],
    fields: {
      schedule: { start: '2027-01-03', end: '2027-01-09' },
      dependency: { blockedBy: ['ITM-12'] },
    },
  }),
  seedItem({
    id: 'ITM-10-C',
    title: '子任务：校验依赖环',
    status: 'todo',
    parentId: 'ITM-10',
    createdAt: BASE + DAY,
    updatedAt: BASE + 2 * DAY,
    capabilities: ['schedule'],
    fields: {
      schedule: { start: '2027-01-04', end: '2027-01-06' },
    },
  }),
  seedItem({
    id: 'ITM-08',
    title: 'M1 内核演示脚本',
    status: 'done',
    createdAt: BASE,
    updatedAt: BASE + DAY,
    capabilities: ['milestone'],
    fields: {
      milestone: { title: 'M1', targetDate: '2027-01-01' },
    },
  }),
  seedItem({
    id: 'ITM-15',
    title: '地图选点',
    status: 'todo',
    createdAt: BASE + 5 * DAY,
    updatedAt: BASE + 5 * DAY,
    capabilities: ['geo'],
    fields: {
      geo: { lat: 39.9, lng: 116.4, label: '北京' },
    },
  }),
  seedItem({
    id: 'ITM-16',
    title: '上海接入点',
    status: 'in_progress',
    createdAt: BASE + 6 * DAY,
    updatedAt: BASE + 6 * DAY,
    capabilities: ['geo', 'schedule'],
    fields: {
      geo: { lat: 31.23, lng: 121.47, label: '上海' },
      schedule: { start: '2027-01-12', end: '2027-01-12' },
    },
  }),
  seedItem({
    id: 'ITM-17',
    title: '上海备用点',
    status: 'done',
    createdAt: BASE + 7 * DAY,
    updatedAt: BASE + 7 * DAY,
    capabilities: ['geo', 'schedule'],
    fields: {
      geo: { lat: 31.24, lng: 121.48, label: '上海备用' },
      schedule: { start: '2027-01-12', end: '2027-01-12' },
    },
  }),
  seedItem({
    id: 'ITM-18',
    title: '缺经纬度的条目',
    status: 'todo',
    createdAt: BASE + 8 * DAY,
    updatedAt: BASE + 8 * DAY,
    capabilities: ['geo'],
    fields: {
      geo: { lat: 10 },
    },
  }),
  seedItem({
    id: 'ITM-21',
    title: '同日溢出条目 A',
    status: 'todo',
    createdAt: BASE + 9 * DAY,
    updatedAt: BASE + 9 * DAY,
    capabilities: ['schedule'],
    fields: {
      schedule: { start: '2027-01-12', end: '2027-01-12' },
    },
  }),
  seedItem({
    id: 'ITM-22',
    title: '同日溢出条目 B',
    status: 'canceled',
    createdAt: BASE + 10 * DAY,
    updatedAt: BASE + 10 * DAY,
    capabilities: ['schedule'],
    fields: {
      schedule: { start: '2027-01-12', end: '2027-01-12' },
    },
  }),
  seedItem({
    id: 'ITM-23',
    title: '日期倒置条目',
    status: 'todo',
    createdAt: BASE + 11 * DAY,
    updatedAt: BASE + 11 * DAY,
    capabilities: ['schedule'],
    fields: {
      schedule: { start: '2027-01-14', end: '2027-01-10' },
    },
  }),
  seedItem({
    id: 'ITM-14',
    title: '补齐文档',
    status: 'todo',
    createdAt: BASE + 12 * DAY,
    updatedAt: BASE + 12 * DAY,
  }),
]

/** All M3b Items without any date fields, for dedicated empty-state tests. */
export const TEST_M3B_UNDATED_ITEMS: readonly Item[] = TEST_M3B_ITEMS.filter(item => item.id === 'ITM-14' || item.id === 'ITM-15')

/** All M3b Items without coordinates, for the map empty-state test. */
export const TEST_M3B_UNLOCATED_ITEMS: readonly Item[] = TEST_M3B_ITEMS.filter(item =>
  item.id === 'ITM-14' || item.id === 'ITM-18')
