/**
 * Pure progress (Gantt) and dependency projections. Builds the item
 * dependency graph with three-color DFS cycle detection, resolves each Item's
 * display dates, and projects rows, groups, bars, dependency edges, warnings,
 * unscheduled rows, today marker, and tick scale for the progress view without
 * React or DOM dependency and without requesting derived values.
 */
import type {
  CapabilityDescriptor,
  Item,
  ItemStatus,
  PriorityLevel,
  ViewGroupBy,
} from '../contract/index.ts'
import { readItemDates, type ItemDates } from './item-dates.ts'
import {
  buildTimelineTicks,
  clampTimelineZoom,
  DEFAULT_TIMELINE_ZOOM,
  fitTimelineRange,
  timelineBar,
  timelineMarker,
  todayCivilDay,
  type TimelineBarGeometry,
  type TimelineCanvas,
  type TimelineScale,
} from './timeline-model.ts'
import { groupItems } from './view-state.ts'

/** Days of horizontal padding added to each side of the progress range. */
export const PROGRESS_RANGE_BUFFER_DAYS = 2

/** One resolved dependency edge: `from` blocks `to`. */
export interface DependencyEdge {
  /** Blocking Item id (listed in the blocked Item's `blockedBy`). */
  readonly from: string
  /** Blocked Item id. */
  readonly to: string
  /** True when the edge participates in a dependency cycle. */
  readonly cycle: boolean
}

/** One `blockedBy` entry that points at an Item outside the current result. */
export interface MissingDependencyRef {
  /** Item that declares the missing blocker. */
  readonly itemId: string
  /** Missing blocker Item id. */
  readonly blockedBy: string
}

/** One dependency cycle: participating Item ids and closing edges. */
export interface DependencyCycle {
  /** Cycle Item ids in traversal order; self-loops have one id. */
  readonly nodes: readonly string[]
  /** Edges closing the cycle in traversal order. */
  readonly edges: readonly DependencyEdge[]
}

/** Dependency graph projected from one batch of Items. */
export interface DependencyGraph {
  /** Item ids in input order. */
  readonly nodes: readonly string[]
  /** Resolved edges with cycle flags. */
  readonly edges: readonly DependencyEdge[]
  /** For each Item id, the Item ids it directly blocks. */
  readonly blocking: Readonly<Record<string, readonly string[]>>
  /** For each Item id, the resolved Item ids that block it. */
  readonly blockedBy: Readonly<Record<string, readonly string[]>>
  /** Detected dependency cycles. */
  readonly cycles: readonly DependencyCycle[]
  /** Item ids participating in at least one cycle. */
  readonly cycleNodes: readonly string[]
  /** Every edge participating in a cycle. */
  readonly cycleEdges: readonly DependencyEdge[]
  /** Number of dangling `blockedBy` references. */
  readonly missingRefs: number
  /** Dangling `blockedBy` reference details. */
  readonly missingRefDetails: readonly MissingDependencyRef[]
  /** Number of Items whose date range had end before start. */
  readonly invalidRangeCount: number
}

interface RawEdge {
  readonly from: string
  readonly to: string
}

interface ParsedDependencies {
  readonly nodes: readonly string[]
  readonly edges: readonly RawEdge[]
  readonly missing: readonly MissingDependencyRef[]
}

function readBlockedBy(item: Item): string[] {
  const raw = item.fields.dependency?.blockedBy
  if (!Array.isArray(raw)) return []
  const ids: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    if (!ids.includes(entry)) ids.push(entry)
  }
  return ids
}

function parseDependencies(items: readonly Item[]): ParsedDependencies {
  const nodes = items.map(item => item.id)
  const idSet = new Set(nodes)
  const edges: RawEdge[] = []
  const missing: MissingDependencyRef[] = []
  for (const item of items) {
    for (const blocker of readBlockedBy(item)) {
      if (!idSet.has(blocker)) {
        missing.push({ itemId: item.id, blockedBy: blocker })
        continue
      }
      edges.push({ from: blocker, to: item.id })
    }
  }
  return { nodes, edges, missing }
}

function adjacencyFromItems(items: readonly Item[]): Record<string, readonly string[]> {
  const parsed = parseDependencies(items)
  const adjacency: Record<string, string[]> = {}
  for (const node of parsed.nodes) adjacency[node] = []
  for (const edge of parsed.edges) adjacency[edge.from].push(edge.to)
  return adjacency
}

function normalizeAdjacency(record: Readonly<Record<string, readonly string[]>>): Record<string, readonly string[]> {
  const keys = Object.keys(record)
  const nodeSet = new Set<string>(keys)
  for (const key of keys) {
    for (const target of record[key]) nodeSet.add(target)
  }
  const adjacency: Record<string, readonly string[]> = {}
  for (const node of nodeSet) {
    adjacency[node] = (record[node] ?? []).slice()
  }
  return adjacency
}

function stateOf(color: ReadonlyMap<string, 0 | 1 | 2>, node: string): 0 | 1 | 2 {
  return color.get(node) ?? 0
}

/**
 * Find dependency cycles with a three-color DFS. The input may be Items (edges
 * read from `dependency.blockedBy`, missing targets ignored) or an adjacency
 * map from blocker id to blocked ids. Each cycle lists its unique Item ids in
 * traversal order; a self-loop is a one-element cycle.
 * @param source - Items or blocker-to-blocked adjacency map.
 * @returns dependency cycles in discovery order.
 */
export function findDependencyCycles(
  source: readonly Item[] | Readonly<Record<string, readonly string[]>>,
): string[][] {
  const adjacency = Array.isArray(source)
    ? adjacencyFromItems(source as readonly Item[])
    : normalizeAdjacency(source as Readonly<Record<string, readonly string[]>>)
  const color = new Map<string, 0 | 1 | 2>()
  const stack: string[] = []
  const cycles: string[][] = []
  const visit = (node: string): void => {
    color.set(node, 1)
    stack.push(node)
    for (const next of adjacency[node]) {
      const state = stateOf(color, next)
      if (state === 1) {
        cycles.push(stack.slice(stack.indexOf(next)))
      } else if (state === 0) {
        visit(next)
      }
    }
    stack.pop()
    color.set(node, 2)
  }
  for (const node of Object.keys(adjacency)) {
    if (stateOf(color, node) === 0) visit(node)
  }
  return cycles
}

/**
 * Build the dependency graph for a batch of Items. `blockedBy` points from
 * the blocked Item to its blockers; resolved edges run blocker to blocked,
 * dangling references are counted separately, and cycles are detected by DFS.
 * @param items - Items in the current view.
 * @returns dependency graph with cycle, missing-reference, and range warnings.
 */
export function buildDependencyGraph(items: readonly Item[]): DependencyGraph {
  const parsed = parseDependencies(items)
  const blocking: Record<string, string[]> = {}
  const blockedBy: Record<string, string[]> = {}
  for (const node of parsed.nodes) {
    blocking[node] = []
    blockedBy[node] = []
  }
  for (const edge of parsed.edges) {
    blocking[edge.from].push(edge.to)
    blockedBy[edge.to].push(edge.from)
  }
  const edgeKey = (from: string, to: string): string => `${from}\u0000${to}`
  const cyclePaths = findDependencyCycles(blocking)
  const cycleNodeSet = new Set<string>()
  const cycleEdgeKeys = new Set<string>()
  const cycles: DependencyCycle[] = []
  for (const nodes of cyclePaths) {
    for (const node of nodes) cycleNodeSet.add(node)
    const cycleEdges: DependencyEdge[] = []
    for (let index = 0; index < nodes.length; index += 1) {
      const from = nodes[index]
      const to = nodes[(index + 1) % nodes.length]
      cycleEdgeKeys.add(edgeKey(from, to))
      cycleEdges.push({ from, to, cycle: true })
    }
    cycles.push({ nodes, edges: cycleEdges })
  }
  const edges: DependencyEdge[] = parsed.edges.map(edge => ({
    from: edge.from,
    to: edge.to,
    cycle: cycleEdgeKeys.has(edgeKey(edge.from, edge.to)),
  }))
  const cycleEdges = edges.filter(edge => edge.cycle)
  let invalidRangeCount = 0
  for (const item of items) {
    if (readItemDates(item).invalidRange) invalidRangeCount += 1
  }
  return {
    nodes: parsed.nodes,
    edges,
    blocking,
    blockedBy,
    cycles,
    cycleNodes: [...cycleNodeSet],
    cycleEdges,
    missingRefs: parsed.missing.length,
    missingRefDetails: parsed.missing,
    invalidRangeCount,
  }
}

/** Alias of {@link buildDependencyGraph} matching the specification name. */
export const toDependencyGraph = buildDependencyGraph

/** One milestone marker on a progress row. */
export interface ProgressMilestone {
  /** UTC day number of the milestone target date. */
  readonly day: number
  /** Milestone title when present. */
  readonly title?: string
}

/** One task row in the progress view. */
export interface ProgressRow {
  /** Item id. */
  readonly id: string
  /** Item title. */
  readonly title: string
  /** Item lifecycle status. */
  readonly status: ItemStatus
  /** Item priority level; defaults to none when absent or invalid. */
  readonly priority: PriorityLevel
  /** Parent Item id, used for row indentation. */
  readonly parentId: string | null
  /** Nesting depth within the visible Items; roots are 0. */
  readonly depth: number
  /** Inclusive start day when dated. */
  readonly startDay?: number
  /** Inclusive end day when dated. */
  readonly endDay?: number
  /** True when the Item has no usable date. */
  readonly undated: boolean
  /** True when end preceded start and the range was normalized. */
  readonly invalidRange: boolean
  /** Milestone markers for this row. */
  readonly milestones: readonly ProgressMilestone[]
  /** Resolved blocker Item ids for this row. */
  readonly deps: readonly string[]
  /** True when the Item participates in a dependency cycle. */
  readonly cycle: boolean
  /** Bar geometry on the view canvas when dated. */
  readonly bar?: TimelineBarGeometry
}

/** One progress group; ungrouped views use key `all`. */
export interface ProgressGroup {
  /** Stable group key. */
  readonly key: string
  /** Raw group label value. */
  readonly label: string
  /** Rows in display order. */
  readonly rows: readonly ProgressRow[]
}

/** Progress time range with buffered view bounds. */
export interface ProgressTimeRange {
  /** Earliest inclusive start day across dated rows. */
  readonly startDay: number
  /** Latest inclusive end day across dated rows. */
  readonly endDay: number
  /** Earliest day minus range buffer. */
  readonly viewStartDay: number
  /** Latest day plus range buffer. */
  readonly viewEndDay: number
}

/** Options for {@link toProgressViewModel}. */
export interface ProgressViewModelOptions {
  /** Group rows by status or a capability field; omitted or `none` keeps one group. */
  readonly groupBy?: ViewGroupBy
  /** Compact density flag carried through to the view. */
  readonly compact?: boolean
  /** UTC day number used for the today line; defaults to the local civil date. */
  readonly today?: number
  /** Visible canvas width in pixels; defaults to 800. */
  readonly width?: number
  /** Explicit pixels per day; omitted fits the dated range into `width`. */
  readonly dayWidth?: number
  /** Include empty status or descriptor enum groups when grouping. */
  readonly includeEmptyGroups?: boolean
}

/** Projected data for the progress view. */
export interface ProgressViewModel {
  /** Row groups in display order. */
  readonly groups: readonly ProgressGroup[]
  /** Flat rows in input order. */
  readonly rows: readonly ProgressRow[]
  /** Resolved dependency edges with cycle flags. */
  readonly edges: readonly DependencyEdge[]
  /** Detected dependency cycles. */
  readonly cycles: readonly DependencyCycle[]
  /** Item ids participating in a cycle. */
  readonly cycleNodes: readonly string[]
  /** Edges participating in a cycle. */
  readonly cycleEdges: readonly DependencyEdge[]
  /** Dangling `blockedBy` reference count. */
  readonly missingRefs: number
  /** Dangling `blockedBy` reference details. */
  readonly missingRefDetails: readonly MissingDependencyRef[]
  /** Number of rows with an invalid reversed range. */
  readonly invalidRangeCount: number
  /** Rows without usable dates. */
  readonly unscheduled: readonly ProgressRow[]
  /** Dated time range with buffer, when at least one row is dated. */
  readonly range?: ProgressTimeRange
  /** UTC day number of today. */
  readonly today: number
  /** Pixel offset of the today line on the canvas. */
  readonly todayX: number
  /** Canvas used for bar and marker geometry. */
  readonly canvas: TimelineCanvas
  /** Header tick bands for the canvas window. */
  readonly ticks: TimelineScale
  /** Compact density flag. */
  readonly compact: boolean
}

function depthOf(id: string, parentById: ReadonlyMap<string, string | null>): number {
  let depth = 0
  let parentId = parentById.get(id) ?? null
  const seen = new Set<string>([id])
  while (parentId !== null && parentById.has(parentId) && !seen.has(parentId)) {
    seen.add(parentId)
    depth += 1
    parentId = parentById.get(parentId) ?? null
  }
  return depth
}

function milestonesOf(dates: ItemDates): ProgressMilestone[] {
  if (dates.milestoneDay === undefined) return []
  return [{
    day: dates.milestoneDay,
    ...(dates.milestoneTitle === undefined ? {} : { title: dates.milestoneTitle }),
  }]
}

function canvasFor(
  range: ProgressTimeRange | undefined,
  options: ProgressViewModelOptions,
  today: number,
): TimelineCanvas {
  const width = options.width ?? 800
  if (range === undefined) {
    return {
      startDay: today - 15,
      dayWidth: options.dayWidth === undefined ? DEFAULT_TIMELINE_ZOOM : clampTimelineZoom(options.dayWidth),
      width,
    }
  }
  if (options.dayWidth !== undefined) {
    return { startDay: range.viewStartDay, dayWidth: clampTimelineZoom(options.dayWidth), width }
  }
  const fit = fitTimelineRange([{ startDay: range.viewStartDay, endDay: range.viewEndDay }], width)!
  return { startDay: fit.startDay, dayWidth: fit.zoom, width }
}

/**
 * Project Items to the progress view model: rows with resolved dates, bars,
 * indentation, milestones, dependency edges and cycles, warnings, unscheduled
 * rows, range, today marker, and tick scale.
 * @param items - Items in the current view.
 * @param descriptors - Capability descriptors used to seed empty groups.
 * @param options - Grouping, density, viewport, and clock options.
 * @returns projected progress data.
 */
export function toProgressViewModel(
  items: readonly Item[],
  descriptors: readonly CapabilityDescriptor[],
  options: ProgressViewModelOptions = {},
): ProgressViewModel {
  const graph = buildDependencyGraph(items)
  const cycleNodeSet = new Set(graph.cycleNodes)
  const parentById = new Map<string, string | null>()
  for (const item of items) parentById.set(item.id, item.parentId)
  const today = options.today ?? todayCivilDay()
  const datesById = new Map<string, ItemDates>()
  for (const item of items) datesById.set(item.id, readItemDates(item))
  const baseRows: ProgressRow[] = items.map(item => {
    const dates = datesById.get(item.id) as ItemDates
    const milestone = milestonesOf(dates)
    const rawPriority = item.fields.priority?.level
    const priority: PriorityLevel = rawPriority === 'urgent' || rawPriority === 'high' || rawPriority === 'medium' || rawPriority === 'low'
      ? rawPriority
      : 'none'
    if (dates.undated) {
      return {
        id: item.id,
        title: item.title,
        status: item.status,
        priority,
        parentId: item.parentId,
        depth: depthOf(item.id, parentById),
        undated: true,
        invalidRange: false,
        milestones: milestone,
        deps: graph.blockedBy[item.id],
        cycle: cycleNodeSet.has(item.id),
      }
    }
    return {
      id: item.id,
      title: item.title,
      status: item.status,
      priority,
      parentId: item.parentId,
      depth: depthOf(item.id, parentById),
      startDay: dates.startDay,
      endDay: dates.endDay,
      undated: false,
      invalidRange: dates.invalidRange,
      milestones: milestone,
      deps: graph.blockedBy[item.id],
      cycle: cycleNodeSet.has(item.id),
    }
  })
  let earliest = 0
  let latest = 0
  let hasDated = false
  for (const dates of datesById.values()) {
    if (dates.undated) continue
    if (!hasDated) {
      earliest = dates.startDay
      latest = dates.endDay
      hasDated = true
    } else {
      earliest = Math.min(earliest, dates.startDay)
      latest = Math.max(latest, dates.endDay)
    }
  }
  const range: ProgressTimeRange | undefined = hasDated
    ? {
        startDay: earliest,
        endDay: latest,
        viewStartDay: earliest - PROGRESS_RANGE_BUFFER_DAYS,
        viewEndDay: latest + PROGRESS_RANGE_BUFFER_DAYS,
      }
    : undefined
  const canvas = canvasFor(range, options, today)
  const rows: ProgressRow[] = baseRows.map(row => {
    const dates = datesById.get(row.id) as ItemDates
    if (dates.undated) return row
    return {
      ...row,
      bar: timelineBar({ startDay: dates.startDay, endDay: dates.endDay }, canvas),
    }
  })
  const rowById = new Map<string, ProgressRow>()
  for (const row of rows) rowById.set(row.id, row)
  const groupBy = options.groupBy ?? 'none'
  let groups: ProgressGroup[]
  if (groupBy === 'none') {
    groups = [{ key: 'all', label: '', rows }]
  } else {
    groups = groupItems(items, groupBy, {
      descriptors,
      ...(options.includeEmptyGroups === true ? { includeEmpty: true } : {}),
    }).map(group => ({
      key: group.key,
      label: group.label,
      rows: group.items.map(item => rowById.get(item.id) as ProgressRow),
    }))
  }
  return {
    groups,
    rows,
    edges: graph.edges,
    cycles: graph.cycles,
    cycleNodes: graph.cycleNodes,
    cycleEdges: graph.cycleEdges,
    missingRefs: graph.missingRefs,
    missingRefDetails: graph.missingRefDetails,
    invalidRangeCount: graph.invalidRangeCount,
    unscheduled: rows.filter(row => row.undated),
    ...(range === undefined ? {} : { range }),
    today,
    todayX: timelineMarker(today, canvas).left,
    canvas,
    ticks: buildTimelineTicks(canvas),
    compact: options.compact === true,
  }
}
