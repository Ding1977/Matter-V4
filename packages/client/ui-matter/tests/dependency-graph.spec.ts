import { describe, expect, it } from 'vitest'
import type { Item, ItemStatus } from '../src/client/contract/index.ts'
import {
  buildDependencyGraph,
  findDependencyCycles,
  toDependencyGraph,
} from '../src/client/domain/index.ts'

function makeItem(
  id: string,
  fields: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
  status: ItemStatus = 'todo',
): Item {
  return {
    id,
    title: `Item ${id}`,
    status,
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    capabilities: Object.keys(fields),
    fields,
  }
}

function blocked(id: string, ids: unknown): Item {
  return makeItem(id, { dependency: { blockedBy: ids } })
}

describe('buildDependencyGraph', () => {
  it('resolves blocker-to-blocked edges, dedupes, and counts missing references', () => {
    const items: Item[] = [
      blocked('A', 'not-an-array'),
      blocked('B', ['A', 'A', 7]),
      blocked('C', ['B', 'missing']),
      blocked('D', ['Z', 'Q']),
      makeItem('E'),
    ]
    const graph = buildDependencyGraph(items)
    expect(graph.nodes).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(graph.edges).toEqual([
      { from: 'A', to: 'B', cycle: false },
      { from: 'B', to: 'C', cycle: false },
    ])
    expect(graph.blocking).toEqual({ A: ['B'], B: ['C'], C: [], D: [], E: [] })
    expect(graph.blockedBy).toEqual({ A: [], B: ['A'], C: ['B'], D: [], E: [] })
    expect(graph.cycles).toEqual([])
    expect(graph.cycleNodes).toEqual([])
    expect(graph.cycleEdges).toEqual([])
    expect(graph.missingRefs).toBe(3)
    expect(graph.missingRefDetails).toEqual([
      { itemId: 'C', blockedBy: 'missing' },
      { itemId: 'D', blockedBy: 'Z' },
      { itemId: 'D', blockedBy: 'Q' },
    ])
    expect(graph.invalidRangeCount).toBe(0)
    expect(toDependencyGraph(items)).toEqual(graph)
  })

  it('flags self-loops, mutual cycles, cycle edges, and invalid date ranges', () => {
    const items: Item[] = [
      blocked('A', ['B']),
      blocked('B', ['A']),
      blocked('S', ['S']),
      blocked('C', ['S']),
      makeItem('T', { schedule: { start: '2027-02-01', end: '2027-01-01' } }),
    ]
    const graph = buildDependencyGraph(items)
    expect(graph.cycles.map(cycle => cycle.nodes)).toEqual([['A', 'B'], ['S']])
    expect(graph.cycleNodes).toEqual(['A', 'B', 'S'])
    expect(graph.cycles[0]?.edges.map(edge => [edge.from, edge.to])).toEqual([
      ['A', 'B'],
      ['B', 'A'],
    ])
    expect(graph.cycles[1]?.edges.map(edge => [edge.from, edge.to])).toEqual([['S', 'S']])
    expect(graph.cycleEdges.map(edge => [edge.from, edge.to])).toEqual([
      ['B', 'A'],
      ['A', 'B'],
      ['S', 'S'],
    ])
    expect(graph.edges.find(edge => edge.from === 'S' && edge.to === 'C')).toEqual({
      from: 'S',
      to: 'C',
      cycle: false,
    })
    expect(graph.edges.find(edge => edge.from === 'S' && edge.to === 'S')?.cycle).toBe(true)
    expect(graph.invalidRangeCount).toBe(1)
  })
})

describe('findDependencyCycles', () => {
  it('detects cycles from Items and ignores dangling targets', () => {
    const items: Item[] = [
      blocked('A', ['B', 'missing']),
      blocked('B', ['A']),
      blocked('C', ['C']),
      makeItem('D'),
    ]
    expect(findDependencyCycles(items)).toEqual([['A', 'B'], ['C']])
    expect(findDependencyCycles([])).toEqual([])
  })

  it('detects cycles from adjacency maps including target-only nodes', () => {
    expect(findDependencyCycles({ A: ['B', 'E'], B: ['A'], C: ['C'] })).toEqual([
      ['A', 'B'],
      ['C'],
    ])
    expect(findDependencyCycles({ A: ['A'] })).toEqual([['A']])
    expect(findDependencyCycles({})).toEqual([])
  })

  it('skips already finished nodes and leaves acyclic graphs empty', () => {
    expect(findDependencyCycles({
      A: ['B', 'C'],
      B: ['D'],
      C: ['D'],
      D: [],
    })).toEqual([])
    expect(findDependencyCycles({ A: ['B'], B: [], C: ['A'] })).toEqual([])
  })
})
