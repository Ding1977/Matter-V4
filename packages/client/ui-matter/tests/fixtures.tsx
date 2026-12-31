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
]

interface ItemSeed {
  readonly id: string
  readonly title: string
  readonly status: ItemStatus
  readonly createdAt: number
  readonly updatedAt: number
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
    parentId: null,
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
    capabilities: ['acceptance', 'milestone'],
    fields: {
      acceptance: { criteria: ['三条准则', '全链路可重放'] },
      milestone: { title: 'M3a', targetDate: '2027-01-15' },
    },
  }),
  seedItem({
    id: 'ITM-11',
    title: '补齐决策队列回答规则',
    status: 'in_progress',
    createdAt: BASE + 2 * DAY,
    updatedAt: BASE + 3 * DAY,
    capabilities: ['decision'],
    fields: {
      decision: { kind: 'decision' },
    },
  }),
  seedItem({
    id: 'ITM-10',
    title: '设计列表 / 表格 / 看板切换',
    status: 'open',
    createdAt: BASE + 1 * DAY,
    updatedAt: BASE + 2 * DAY,
  }),
  seedItem({
    id: 'ITM-08',
    title: 'M1 内核演示脚本',
    status: 'done',
    createdAt: BASE,
    updatedAt: BASE + DAY,
  }),
]
