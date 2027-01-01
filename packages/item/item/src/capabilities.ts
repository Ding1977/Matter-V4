/** Built-in capabilities for the Item kernel. */
import type { CapabilityRegistry } from './registry.ts'
import type { Capability } from './types.ts'

/** Declares that an Item may have child Items. */
export const childrenCapability: Capability = {
  id: 'children',
  label: 'Children',
  description: 'Marks this Item as a container for child Items.',
  fields: {},
  version: 1,
  derive: (item, ctx) => ctx.list({ parentId: item.id }).items,
}

/** Time-boxed cycle with start and end dates. */
export const cycleCapability: Capability = {
  id: 'cycle',
  label: 'Cycle',
  description: 'A time-boxed cycle with start and end dates.',
  fields: {
    start: { type: 'date' },
    end: { type: 'date' },
  },
  version: 1,
}

/** A named phase within a time range. */
export const phaseCapability: Capability = {
  id: 'phase',
  label: 'Phase',
  description: 'A named phase with start and end dates.',
  fields: {
    name: { type: 'string' },
    start: { type: 'date' },
    end: { type: 'date' },
  },
  version: 1,
}

/** A milestone with a title and target date. */
export const milestoneCapability: Capability = {
  id: 'milestone',
  label: 'Milestone',
  description: 'A milestone with a title and target date.',
  fields: {
    title: { type: 'string' },
    targetDate: { type: 'date' },
  },
  version: 1,
}

/** Acceptance criteria for an Item. */
export const acceptanceCapability: Capability = {
  id: 'acceptance',
  label: 'Acceptance',
  description: 'A list of acceptance criteria for this Item.',
  fields: {
    criteria: { type: 'string[]' },
  },
  version: 1,
}

/** Derived completion ratio: only `done` children count as done; every child status counts in `total`. */
export const progressCapability: Capability = {
  id: 'progress',
  label: 'Progress',
  description: 'Derived progress computed from child Item statuses.',
  fields: {},
  dependsOn: ['children'],
  version: 1,
  derive: (item, ctx) => {
    const children = ctx.list({ parentId: item.id }).items
    const total = children.length
    const done = children.filter(child => child.status === 'done').length
    const ratio = total === 0 ? 0 : done / total
    return { done, total, ratio }
  },
}

/** A matter that needs a human to decide, answer, or approve; `open -> answered` via controller answer. */
export const decisionCapability: Capability = {
  id: 'decision',
  label: '决策',
  description: '需要人拍板、回答或批准的事项',
  fields: {
    kind: { type: 'enum', enum: ['decision', 'question', 'approval'], default: 'decision' },
    state: { type: 'enum', enum: ['open', 'answered'], default: 'open' },
    prompt: { type: 'string' },
    options: { type: 'string[]' },
    recommended: { type: 'string' },
    answer: { type: 'string' },
    sessionId: { type: 'string' },
  },
  version: 1,
}

/** Document body stored as a serialized BlockNote block-tree JSON string. */
export const documentCapability: Capability = {
  id: 'document',
  label: '文档',
  description: '以序列化块树存储的文档正文',
  fields: {
    blocks: { type: 'string' },
  },
  version: 1,
}

/** Item ids that block this Item; single direction. */
export const dependencyCapability: Capability = {
  id: 'dependency',
  label: '依赖关系',
  description: '该 Item 被哪些 Item 阻塞；元素为 Item id，单方向',
  fields: {
    blockedBy: { type: 'string[]' },
  },
  version: 1,
}

/** Geographic coordinates and optional display label. */
export const geoCapability: Capability = {
  id: 'geo',
  label: '位置',
  description: '经纬度坐标与可选展示名',
  fields: {
    lat: { type: 'number', min: -90, max: 90 },
    lng: { type: 'number', min: -180, max: 180 },
    label: { type: 'string' },
  },
  version: 1,
}

/** Planned start and end dates for an Item. */
export const scheduleCapability: Capability = {
  id: 'schedule',
  label: '排期',
  description: 'Item 自身的计划起止',
  fields: {
    start: { type: 'date' },
    end: { type: 'date' },
  },
  version: 1,
}

/** The Bot currently responsible for this Item. */
export const assignmentCapability: Capability = {
  id: 'assignment',
  label: '指派',
  description: '该 Item 当前归哪个 Bot 负责',
  fields: {
    assignee: { type: 'string' },
  },
  version: 1,
}

/** Priority level of an Item. */
export const priorityCapability: Capability = {
  id: 'priority',
  label: '优先级',
  description: '事项的优先级',
  fields: {
    level: { type: 'enum', enum: ['none', 'low', 'medium', 'high', 'urgent'], default: 'none' },
  },
  version: 1,
}

/** All built-in capabilities in registration order. */
export const BUILTIN_CAPABILITIES: readonly Capability[] = [
  childrenCapability,
  cycleCapability,
  phaseCapability,
  milestoneCapability,
  acceptanceCapability,
  progressCapability,
  decisionCapability,
  documentCapability,
  dependencyCapability,
  geoCapability,
  scheduleCapability,
  assignmentCapability,
  priorityCapability,
]

/** Register every built-in capability into the given registry. */
export function registerBuiltinCapabilities(registry: CapabilityRegistry): void {
  for (const capability of BUILTIN_CAPABILITIES) registry.register(capability)
}
