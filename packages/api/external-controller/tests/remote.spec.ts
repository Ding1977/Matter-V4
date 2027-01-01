import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type { ExecutorService, TaskService } from '@matter/external'
import type { Item } from '@matter/item'
import { describe, expect, it } from 'vitest'
import { UnknownPrincipalError, resolveCaller } from '../src/actor.ts'
import type { CreateExecutorRequest, DispatchRequest } from '../src/dto.ts'
import { ExternalRemoteService } from '../src/remote.ts'
import { createClock, createDomain, makeItem } from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly clock: ReturnType<typeof createClock>
  readonly domain: ReturnType<typeof createDomain>
  readonly remote: ExternalRemoteService
}

function createHost(options: { readonly defaultDeadlineMs?: number } = {}): TestHost {
  const ctx = new Context()
  const clock = createClock()
  const domain = createDomain(clock.read)
  const remote = new ExternalRemoteService(ctx, {
    executors: domain.executors,
    tasks: domain.tasks,
    ...(options.defaultDeadlineMs === undefined ? {} : { defaultDeadlineMs: options.defaultDeadlineMs }),
    now: clock.read,
    resolveCaller,
  })
  return { ctx, clock, domain, remote }
}

function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
  const controller = new AbortController()
  const peer = {
    id: 'peer-1',
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none',
    dispose: () => Promise.resolve(),
  }
  return {
    request: { namespace: 'matterExternal', method: 'createExecutor', args: {} },
    service: 'matterExternal',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): ExternalRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterExternal') as ExternalRemoteService
}

function lastExternalActor(host: TestHost): string | undefined {
  return host.domain.taskStore.readEvents({ since: 0, limit: 500 }).events.at(-1)?.payload.actor
}

function lastItemActor(host: TestHost): string | undefined {
  return host.domain.store.readEvents({ since: 0, limit: 500 }).events.at(-1)?.payload.actor
}

async function remoteFailure(promise: Promise<unknown>): Promise<RemoteError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    return error as RemoteError
  }
  throw new Error('expected the call to fail')
}

describe('ExternalRemoteService', () => {
  it('registers the matterExternal namespace and manages executors', async () => {
    const host = createHost()
    expect(host.ctx.reflect.get('matterExternal')).toBeInstanceOf(ExternalRemoteService)

    const first = await host.remote.createExecutor({
      name: 'Worker',
      type: 'robot',
      description: 'Handles external tasks',
      endpoint: 'https://external.example/hook',
    })
    expect(first).toMatchObject({
      id: 'EXT-1',
      name: 'Worker',
      type: 'robot',
      description: 'Handles external tasks',
      endpoint: 'https://external.example/hook',
      owner: 'user:owner',
      createdAt: 1_000,
      updatedAt: 1_000,
    })
    host.clock.advance(500)
    const second = await host.remote.createExecutor({ name: 'Ops', type: 'system' })
    expect(second).toMatchObject({ id: 'EXT-2', name: 'Ops', type: 'system', owner: 'user:owner' })

    expect(await host.remote.getExecutor('EXT-1')).toEqual(first)
    expect(await host.remote.getExecutor('EXT-404')).toBeNull()
    expect(await host.remote.getExecutor('not-an-id')).toBeNull()
    const listed = await host.remote.listExecutors()
    expect(listed.map(executor => executor.id)).toEqual(['EXT-1', 'EXT-2'])
    expect(JSON.parse(JSON.stringify(listed))).toEqual(listed)

    const forged: CreateExecutorRequest & { readonly owner: string; readonly actor: string } = {
      name: 'Forged',
      type: 'human',
      owner: 'user:fake',
      actor: 'user:fake',
    }
    const third = await host.remote.createExecutor(forged)
    expect(third).toMatchObject({ id: 'EXT-3', owner: 'user:owner' })

    const invalid = await remoteFailure(host.remote.createExecutor({ name: '   ', type: 'human' }))
    expect(invalid.code).toBe('external/invalid')
    expect(invalid.details).toMatchObject({ field: 'name' })

    const badType = await remoteFailure(host.remote.createExecutor({
      name: 'Bad',
      type: 'alien' as never,
    }))
    expect(badType.code).toBe('external/invalid')
    expect(badType.details).toMatchObject({ field: 'type' })
  })

  it('applies the owner principal and rejects unknown principals on createExecutor', async () => {
    const host = createHost()
    const ownerScoped = scoped(host, { kind: 'owner' })
    const created = await ownerScoped.createExecutor({ name: 'Owner Asset', type: 'human' })
    expect(created.owner).toBe('user:owner')

    const unknownScoped = scoped(host, { kind: 'mystery' })
    let caught: unknown
    try {
      await unknownScoped.createExecutor({ name: 'Nope', type: 'human' })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(UnknownPrincipalError)
  })

  it('dispatches tasks and exposes the receipt token only in the dispatch result', async () => {
    const host = createHost({ defaultDeadlineMs: 2_000 })
    const executor = await host.remote.createExecutor({ name: 'Worker', type: 'robot' })
    const item = makeItem(host.domain.items)

    const result = await host.remote.dispatch(item.id, {
      executorId: executor.id,
      instructions: 'do it',
    })
    expect(result.task).toMatchObject({
      id: 'TASK-1',
      itemId: item.id,
      executorId: 'EXT-1',
      status: 'dispatched',
      instructions: 'do it',
      deadlineAt: 3_000,
      lastReceiptSeq: 0,
      evidence: [],
    })
    expect(result.receiptToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(result.task).not.toHaveProperty('receiptToken')

    expect(await host.remote.getTask('TASK-1')).toEqual(result.task)
    expect(await host.remote.getTask('TASK-404')).toBeNull()
    expect(await host.remote.getTask('not-a-task')).toBeNull()
    const tasks = await host.remote.listTasks()
    expect(tasks.tasks.map(task => task.id)).toEqual(['TASK-1'])
    const events = await host.remote.events({ taskId: 'TASK-1' })
    expect(events.events.map(event => event.kind)).toEqual(['external/dispatched'])
    expect(JSON.stringify([result.task, tasks, events])).not.toContain(result.receiptToken)

    expect(host.domain.items.get(item.id)?.status).toBe('in_progress')
    expect(lastItemActor(host)).toBe('user:owner')
    const dispatched = events.events[0]
    expect(dispatched).toMatchObject({
      kind: 'external/dispatched',
      seq: 1,
      taskId: 'TASK-1',
      itemId: item.id,
      executorId: 'EXT-1',
      payload: {
        actor: 'user:owner',
        at: 1_000,
        executorId: 'EXT-1',
        deadlineAt: 3_000,
        instructions: 'do it',
      },
    })
    expect(lastExternalActor(host)).toBe('user:owner')
  })

  it('dispatches with explicit deadlines and the domain default deadline', async () => {
    const withDefault = createHost()
    const executor = await withDefault.remote.createExecutor({ name: 'Worker', type: 'system' })
    const firstItem = makeItem(withDefault.domain.items, 'Default deadline')
    const defaulted = await withDefault.remote.dispatch(firstItem.id, { executorId: executor.id })
    expect(defaulted.task.deadlineAt).toBe(1_000 + 86_400_000)

    const secondItem = makeItem(withDefault.domain.items, 'Explicit deadline')
    const explicit = await withDefault.remote.dispatch(secondItem.id, {
      executorId: executor.id,
      deadlineAt: 9_000,
    })
    expect(explicit.task.deadlineAt).toBe(9_000)

    const withConfig = createHost({ defaultDeadlineMs: 4_000 })
    const configuredExecutor = await withConfig.remote.createExecutor({ name: 'Configured', type: 'system' })
    const configuredItem = makeItem(withConfig.domain.items, 'Configured deadline')
    const configured = await withConfig.remote.dispatch(configuredItem.id, { executorId: configuredExecutor.id })
    expect(configured.task.deadlineAt).toBe(5_000)
  })

  it('validates dispatch failures and maps external and Item errors', async () => {
    const host = createHost()
    const executor = await host.remote.createExecutor({ name: 'Worker', type: 'robot' })
    const item = makeItem(host.domain.items)

    const missingItem = await remoteFailure(host.remote.dispatch('ITM-404', { executorId: executor.id }))
    expect(missingItem.code).toBe('item/not-found')
    expect(missingItem.details).toEqual({ itemId: 'ITM-404' })

    const missingExecutor = await remoteFailure(host.remote.dispatch(item.id, { executorId: 'EXT-404' }))
    expect(missingExecutor.code).toBe('external/executor-not-found')
    expect(missingExecutor.details).toEqual({ executorId: 'EXT-404' })

    const emptyExecutor = await remoteFailure(host.remote.dispatch(item.id, { executorId: '' }))
    expect(emptyExecutor.code).toBe('external/invalid')
    expect(emptyExecutor.details).toMatchObject({ field: 'executorId' })

    const longInstructions = await remoteFailure(host.remote.dispatch(item.id, {
      executorId: executor.id,
      instructions: 'x'.repeat(2_001),
    }))
    expect(longInstructions.code).toBe('external/invalid')
    expect(longInstructions.details).toMatchObject({ field: 'instructions' })

    const pastDeadline = await remoteFailure(host.remote.dispatch(item.id, {
      executorId: executor.id,
      deadlineAt: 1_000,
    }))
    expect(pastDeadline.code).toBe('external/invalid')
    expect(pastDeadline.details).toMatchObject({ field: 'deadlineAt' })

    const fractionalDeadline = await remoteFailure(host.remote.dispatch(item.id, {
      executorId: executor.id,
      deadlineAt: 1_000.5,
    }))
    expect(fractionalDeadline.code).toBe('external/invalid')
    expect(fractionalDeadline.details).toMatchObject({ field: 'deadlineAt' })

    const dispatched = await host.remote.dispatch(item.id, { executorId: executor.id })
    const active = await remoteFailure(host.remote.dispatch(item.id, { executorId: executor.id }))
    expect(active.code).toBe('external/task-active')
    expect(active.details).toEqual({ itemId: item.id, taskId: dispatched.task.id })
  })

  it('derives actor user:owner on dispatch and ignores forged actor fields', async () => {
    const host = createHost()
    const executor = await host.remote.createExecutor({ name: 'Worker', type: 'robot' })
    const item = makeItem(host.domain.items, 'Forged actor')
    const ownerRemote = scoped(host, { kind: 'owner' })
    const forged: DispatchRequest & { readonly actor: string } = {
      executorId: executor.id,
      instructions: 'forged',
      actor: 'user:fake',
    }
    const result = await ownerRemote.dispatch(item.id, forged)
    expect(result.task.id).toBe('TASK-1')
    expect(lastExternalActor(host)).toBe('user:owner')
    expect(lastItemActor(host)).toBe('user:owner')
    const updated = host.domain.store.readEvents({ since: 0 }).events
      .find(event => event.kind === 'item/updated')
    expect(updated?.payload.actor).toBe('user:owner')
  })

  it('delegates Item status advancement and escalation through the domain services', async () => {
    const host = createHost()
    const executor = await host.remote.createExecutor({ name: 'Worker', type: 'robot' })
    const doneItem = makeItem(host.domain.items, 'Complete me')
    const done = await host.remote.dispatch(doneItem.id, { executorId: executor.id })
    const completed = host.domain.receipts.applyReceipt(done.receiptToken, {
      taskId: done.task.id,
      seq: 1,
      status: 'completed',
      summary: 'done',
      evidence: [{ kind: 'text', label: 'report', value: 'all good' }],
    })
    expect(completed.status).toBe('completed')
    expect(completed.evidence).toEqual([{ kind: 'text', label: 'report', value: 'all good' }])
    expect(host.domain.items.get(doneItem.id)?.status).toBe('done')
    const doneEvent = host.domain.store.readEvents({ since: 0 }).events
      .filter(event => event.kind === 'item/updated')
      .at(-1)
    expect(doneEvent?.payload).toMatchObject({ actor: 'external:EXT-1' })
    expect((doneEvent?.payload as { item?: Item }).item?.status).toBe('done')

    const rejectedItem = makeItem(host.domain.items, 'Reject me')
    const rejected = await host.remote.dispatch(rejectedItem.id, { executorId: executor.id })
    const failedTask = host.domain.receipts.applyReceipt(rejected.receiptToken, {
      taskId: rejected.task.id,
      seq: 1,
      status: 'rejected',
      summary: 'cannot do',
    })
    expect(failedTask.status).toBe('rejected')
    expect(failedTask.escalationItemId).toBeDefined()
    expect(host.domain.items.get(rejectedItem.id)?.status).toBe('in_progress')
    const decision = host.domain.items.get(failedTask.escalationItemId ?? '')
    expect(decision?.capabilities).toEqual(['decision'])
    expect(decision?.fields.decision).toMatchObject({
      kind: 'decision',
      options: ['retry', 'cancel'],
      recommended: 'retry',
    })
    const escalated = host.domain.taskStore.readEvents({ since: 0 }).events
      .filter(event => event.kind === 'external/escalated')
    expect(escalated.at(-1)?.payload).toMatchObject({ actor: 'system', reason: 'rejected' })
  })

  it('lists tasks with filters and cursor pagination and filters events', async () => {
    const host = createHost()
    const firstExecutor = await host.remote.createExecutor({ name: 'First', type: 'robot' })
    const secondExecutor = await host.remote.createExecutor({ name: 'Second', type: 'system' })
    const firstItem = makeItem(host.domain.items, 'First')
    const secondItem = makeItem(host.domain.items, 'Second')
    const thirdItem = makeItem(host.domain.items, 'Third')

    const first = await host.remote.dispatch(firstItem.id, { executorId: firstExecutor.id })
    host.clock.advance(100)
    const second = await host.remote.dispatch(secondItem.id, { executorId: firstExecutor.id })
    host.clock.advance(100)
    const third = await host.remote.dispatch(thirdItem.id, { executorId: secondExecutor.id })

    const all = await host.remote.listTasks()
    expect(all.tasks.map(task => task.id)).toEqual([third.task.id, second.task.id, first.task.id])
    const pageOne = await host.remote.listTasks({ limit: 2 })
    expect(pageOne.tasks.map(task => task.id)).toEqual([third.task.id, second.task.id])
    expect(pageOne.next).toBeDefined()
    const pageTwo = await host.remote.listTasks({ limit: 2, cursor: pageOne.next })
    expect(pageTwo.tasks.map(task => task.id)).toEqual([first.task.id])
    expect(pageTwo.next).toBeUndefined()
    expect((await host.remote.listTasks({ itemId: firstItem.id })).tasks.map(task => task.id))
      .toEqual([first.task.id])
    expect((await host.remote.listTasks({ executorId: secondExecutor.id })).tasks.map(task => task.id))
      .toEqual([third.task.id])
    expect((await host.remote.listTasks({ status: 'dispatched' })).tasks).toHaveLength(3)
    expect((await host.remote.listTasks({ status: 'completed' })).tasks).toEqual([])

    host.domain.receipts.applyReceipt(first.receiptToken, {
      taskId: first.task.id,
      seq: 1,
      status: 'accepted',
    })
    const itemEvents = await host.remote.events({ itemId: firstItem.id })
    expect(itemEvents.events.map(event => event.kind)).toEqual(['external/dispatched', 'external/accepted'])
    const taskEvents = await host.remote.events({ taskId: second.task.id })
    expect(taskEvents.events.map(event => event.kind)).toEqual(['external/dispatched'])
    const executorEvents = await host.remote.events({ executorId: secondExecutor.id })
    expect(executorEvents.events.map(event => event.kind)).toEqual(['external/dispatched'])
    const sliced = await host.remote.events({ since: 2, limit: 1 })
    expect(sliced.events.map(event => event.seq)).toEqual([3])
    expect(sliced.next).toBe(3)
    const next = await host.remote.events({ since: sliced.next ?? 0 })
    expect(next.events.map(event => event.seq)).toEqual([4])
    expect(next.events.map(event => event.kind)).toEqual(['external/accepted'])
    expect(JSON.parse(JSON.stringify(itemEvents))).toEqual(itemEvents)
  })

  it('passes unknown failures through for the Gateway and defaults its clock', async () => {
    const ctx = new Context()
    const domain = createDomain()
    const defaulted = new ExternalRemoteService(ctx, {
      executors: domain.executors,
      tasks: domain.tasks,
      resolveCaller,
    })
    expect(await defaulted.listExecutors()).toEqual([])

    const broken = new ExternalRemoteService(new Context(), {
      executors: {
        createExecutor: () => {
          throw new Error('boom')
        },
      } as unknown as ExecutorService,
      tasks: domain.tasks,
      resolveCaller,
    })
    let caught: unknown
    try {
      await broken.createExecutor({ name: 'X', type: 'system' })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBeInstanceOf(RemoteError)
    expect((caught as Error).message).toBe('boom')

    const brokenDispatch = new ExternalRemoteService(new Context(), {
      executors: domain.executors,
      tasks: {
        dispatch: () => {
          throw new Error('dispatch boom')
        },
      } as unknown as TaskService,
      resolveCaller,
    })
    await expect(brokenDispatch.dispatch('ITM-1', { executorId: 'EXT-1' })).rejects.toThrow('dispatch boom')
  })
})
