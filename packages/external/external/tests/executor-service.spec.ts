import { describe, expect, it } from 'vitest'
import { ExternalError } from '../src/errors.ts'
import { ExecutorService } from '../src/executor-service.ts'
import { MemoryExternalStore } from '../src/memory.ts'
import { createClock, createDomain, codeOf } from './helpers.ts'

describe('ExecutorService validation and creation', () => {
  it('creates an executor with defaults, trims name, fixes owner, and allocates EXT-<n>', () => {
    const clock = createClock(5000)
    const { executorService, executors } = createDomain(clock.now)
    const executor = executorService.createExecutor({ name: '  Delivery Bot  ', type: 'robot' })
    expect(executor).toEqual({
      id: 'EXT-1',
      name: 'Delivery Bot',
      type: 'robot',
      owner: 'user:owner',
      createdAt: 5000,
      updatedAt: 5000,
    })
    expect(executorService.getExecutor('EXT-1')).toEqual(executor)
    expect(executorService.getExecutor('EXT-9')).toBeNull()
    expect(executorService.getExecutor('LEGACY')).toBeNull()
    expect(executorService.getExecutor('EXT-0')).toBeNull()
    expect(executors.getExecutor('EXT-1')).toEqual(executor)
    expect(executorService.listExecutors()).toEqual([executor])
  })

  it('accepts optional description and endpoint at their limits', () => {
    const { executorService } = createDomain()
    const executor = executorService.createExecutor({
      name: 'Human',
      type: 'human',
      description: 'x'.repeat(500),
      endpoint: 'https://external.example/callback',
    })
    expect(executor.description).toHaveLength(500)
    expect(executor.endpoint).toBe('https://external.example/callback')
    expect(executor.type).toBe('human')
  })

  it('allocates increasing ids, skips non-EXT ids, and lists by createdAt then id', () => {
    const clock = createClock(10)
    const domain = createDomain(clock.now)
    const first = domain.executorService.createExecutor({ name: 'First', type: 'system' })
    clock.advance(5)
    const second = domain.executorService.createExecutor({ name: 'Second', type: 'human' })
    expect(first.id).toBe('EXT-1')
    expect(second.id).toBe('EXT-2')
    expect(domain.executorService.listExecutors().map(executor => executor.id)).toEqual(['EXT-1', 'EXT-2'])

    const store = new MemoryExternalStore()
    store.insertExecutor({ id: 'LEGACY', name: 'Legacy', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 })
    store.insertExecutor({ id: 'EXT-7', name: 'Seven', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 })
    store.insertExecutor({ id: 'EXT-2', name: 'Two', type: 'system', owner: 'user:owner', createdAt: 1, updatedAt: 1 })
    const service = new ExecutorService({ store, now: () => 2 })
    expect(service.createExecutor({ name: 'Next', type: 'system' }).id).toBe('EXT-8')

    const sameTime = createDomain(() => 100)
    const a = sameTime.executorService.createExecutor({ name: 'A', type: 'system' })
    const b = sameTime.executorService.createExecutor({ name: 'B', type: 'system' })
    expect(sameTime.executorService.listExecutors().map(executor => executor.id)).toEqual([a.id, b.id])
  })

  it('uses the default clock when none is injected', () => {
    const store = new MemoryExternalStore()
    const service = new ExecutorService({ store })
    const executor = service.createExecutor({ name: 'Default Clock', type: 'system' })
    expect(executor.createdAt).toBeGreaterThan(0)
  })

  it('rejects invalid names', () => {
    const { executorService } = createDomain()
    expect(codeOf(() => executorService.createExecutor({ name: 5 as never, type: 'system' })))
      .toEqual({ code: 'external/invalid', details: { field: 'name', reason: 'name must be a string' } })
    expect(codeOf(() => executorService.createExecutor({ name: 'bad\nname', type: 'system' })).details)
      .toEqual({ field: 'name', reason: 'name must not contain control characters' })
    expect(codeOf(() => executorService.createExecutor({ name: '   ', type: 'system' })).details)
      .toEqual({ field: 'name', reason: 'name must be a non-empty string' })
    expect(codeOf(() => executorService.createExecutor({ name: 'x'.repeat(65), type: 'system' })).details)
      .toEqual({ field: 'name', reason: 'name must be at most 64 characters' })
  })

  it('rejects invalid types, descriptions, and endpoints', () => {
    const { executorService } = createDomain()
    expect(codeOf(() => executorService.createExecutor({ name: 'A', type: 'alien' as never })).details)
      .toEqual({ field: 'type', reason: 'type must be one of human, robot, system' })
    expect(codeOf(() => executorService.createExecutor({ name: 'A', type: 4 as never })).details)
      .toEqual({ field: 'type', reason: 'type must be one of human, robot, system' })
    expect(codeOf(() => executorService.createExecutor({ name: 'A', type: 'system', description: 4 as never })).details)
      .toEqual({ field: 'description', reason: 'description must be a string' })
    expect(codeOf(() => executorService.createExecutor({ name: 'A', type: 'system', description: 'x'.repeat(501) })).details)
      .toEqual({ field: 'description', reason: 'description must be at most 500 characters' })
    expect(codeOf(() => executorService.createExecutor({ name: 'A', type: 'system', endpoint: 4 as never })).details)
      .toEqual({ field: 'endpoint', reason: 'endpoint must be a string' })
    expect(codeOf(() => executorService.createExecutor({ name: 'A', type: 'system', endpoint: 'x'.repeat(501) })).details)
      .toEqual({ field: 'endpoint', reason: 'endpoint must be at most 500 characters' })
  })

  it('rejects duplicate ids in the memory store', () => {
    const store = new MemoryExternalStore()
    const executor = { id: 'EXT-1', name: 'One', type: 'system' as const, owner: 'user:owner', createdAt: 1, updatedAt: 1 }
    store.insertExecutor(executor)
    expect(() => store.insertExecutor(executor)).toThrow('ExternalExecutor EXT-1 already exists')
    expect(store.listExecutors()).toEqual([executor])
  })

  it('guards ExternalError instances', () => {
    const error = new ExternalError('external/invalid', { field: 'name' })
    expect(error).toBeInstanceOf(Error)
  })
})