import { Context } from '@deepseek-ai/cordis'
import { RemoteError, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { BotError, type Bot } from '@matter/bot'
import { describe, expect, it } from 'vitest'
import { UnknownPrincipalError, resolveCaller } from '../src/actor.ts'
import type { CreateBotRequest, DispatchRequest } from '../src/dto.ts'
import { BotRemoteService } from '../src/remote.ts'
import { createDomain } from './helpers.ts'

interface TestHost {
  readonly ctx: Context
  readonly items: ReturnType<typeof createDomain>['items']
  readonly runs: ReturnType<typeof createDomain>['runs']
  readonly bots: ReturnType<typeof createDomain>['bots']
  readonly remote: BotRemoteService
  readonly homes: Bot[]
}

function createHost(options: { readonly ensureHome?: (bot: Bot) => void } = {}): TestHost {
  const ctx = new Context()
  const domain = createDomain()
  const homes: Bot[] = []
  const ensureHome = options.ensureHome ?? ((bot: Bot) => { homes.push(bot) })
  const remote = new BotRemoteService(ctx, {
    bots: domain.botService,
    runs: domain.runService,
    botStore: domain.bots,
    items: domain.items,
    ensureHome,
    resolveCaller,
  })
  return { ctx, items: domain.items, runs: domain.runs, bots: domain.bots, remote, homes }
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
    request: { namespace: 'matterBots', method: 'createBot', args: {} },
    service: 'matterBots',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

function scoped(host: TestHost, principal: { readonly kind: string; readonly id?: string }): BotRemoteService {
  return host.ctx.extend({ invocation: invocationOf(principal) }).get('matterBots') as BotRemoteService
}

function lastActor(host: TestHost): string | undefined {
  return host.runs.readEvents({ since: 0, limit: 500 }).events.at(-1)?.payload.actor
}

function lastItemActor(host: TestHost): string | undefined {
  return host.items.readEvents({ since: 0, limit: 500 }).events.at(-1)?.payload.actor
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

describe('BotRemoteService', () => {
  it('registers the matterBots namespace and manages bots', async () => {
    const host = createHost()
    expect(host.ctx.reflect.get('matterBots')).toBeInstanceOf(BotRemoteService)

    const bot = await host.remote.createBot({
      name: 'Worker',
      description: 'Handles tasks',
      folder: 'worker',
      preset: 'custom',
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(bot).toMatchObject({
      id: 'BOT-1',
      name: 'Worker',
      description: 'Handles tasks',
      owner: 'user:owner',
      folder: 'worker',
      preset: 'custom',
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(host.homes).toEqual([bot])
    const created = host.runs.readEvents({ since: 0 }).events[0]
    expect(created).toMatchObject({
      kind: 'bot/created',
      botId: 'BOT-1',
      payload: { actor: 'user:owner', name: 'Worker', folder: 'worker', preset: 'custom' },
    })

    expect(await host.remote.getBot('BOT-1')).toEqual(bot)
    expect(await host.remote.getBot('BOT-404')).toBeNull()

    const second = await host.remote.createBot({ name: 'Second Bot' })
    expect(second).toMatchObject({ id: 'BOT-2', folder: 'second-bot', preset: 'default' })
    expect((await host.remote.listBots()).map(entry => entry.id)).toEqual(['BOT-1', 'BOT-2'])
    const listed = await host.remote.listBots()
    expect(JSON.parse(JSON.stringify(listed))).toEqual(listed)
  })

  it('maps bot creation validation, conflict, and home failures', async () => {
    const host = createHost()
    const invalid = await remoteFailure(host.remote.createBot({ name: '   ' }))
    expect(invalid.code).toBe('bot/invalid')
    expect(invalid.details).toMatchObject({ field: 'name' })

    await host.remote.createBot({ name: 'Worker', folder: 'worker' })
    const conflict = await remoteFailure(host.remote.createBot({ name: 'Other', folder: 'worker' }))
    expect(conflict.code).toBe('bot/conflict')
    expect(conflict.details).toEqual({ folder: 'worker' })

    const brokenHome = createHost({
      ensureHome: (bot) => {
        throw new BotError('bot/home-failed', { folder: bot.folder, reason: 'EEXIST' })
      },
    })
    const homeFailure = await remoteFailure(brokenHome.remote.createBot({ name: 'Worker', folder: 'worker' }))
    expect(homeFailure.code).toBe('bot/home-failed')
    expect(homeFailure.details).toEqual({ folder: 'worker', reason: 'EEXIST' })

    const mystery = createHost({
      ensureHome: () => {
        throw new Error('unexpected home failure')
      },
    })
    await expect(mystery.remote.createBot({ name: 'Worker' })).rejects.toThrow('unexpected home failure')
  })

  it('assigns items through the assignment capability', async () => {
    const host = createHost()
    const first = await host.remote.createBot({ name: 'First' })
    const second = await host.remote.createBot({ name: 'Second' })
    const item = host.items.create({ title: 'Task', actor: 'user:owner' })

    const attached = await host.remote.assign(item.id, { botId: first.id })
    expect(attached).toMatchObject({
      id: item.id,
      rev: item.rev + 1,
      capabilities: ['assignment'],
      fields: { assignment: { assignee: first.id } },
    })
    expect(lastItemActor(host)).toBe('user:owner')

    const reassigned = await host.remote.assign(item.id, { botId: second.id })
    expect(reassigned).toMatchObject({
      rev: attached.rev + 1,
      fields: { assignment: { assignee: second.id } },
    })

    const missingItem = await remoteFailure(host.remote.assign('ITM-404', { botId: first.id }))
    expect(missingItem.code).toBe('item/not-found')
    expect(missingItem.details).toEqual({ itemId: 'ITM-404' })

    const missingBot = await remoteFailure(host.remote.assign(item.id, { botId: 'BOT-404' }))
    expect(missingBot.code).toBe('bot/not-found')
    expect(missingBot.details).toEqual({ botId: 'BOT-404' })
  })

  it('dispatches runs for the current assignee and rejects invalid dispatches', async () => {
    const host = createHost()
    const bot = await host.remote.createBot({ name: 'Worker' })
    const item = host.items.create({ title: 'Task', actor: 'user:owner' })
    await host.remote.assign(item.id, { botId: bot.id })

    const run = await host.remote.dispatch(item.id)
    expect(run).toMatchObject({
      id: 'RUN-1',
      itemId: item.id,
      botId: bot.id,
      status: 'queued',
      attempts: 0,
      maxAttempts: 2,
      evidence: [],
    })
    expect(run).not.toHaveProperty('instructions')
    const queued = host.runs.readEvents({ runId: run.id }).events[0]
    expect(queued).toMatchObject({
      kind: 'run/queued',
      payload: { actor: 'user:owner', attempt: 1 },
    })

    const active = await remoteFailure(host.remote.dispatch(item.id))
    expect(active.code).toBe('bot/run-active')
    expect(active.details).toEqual({ itemId: item.id, runId: run.id })

    const secondItem = host.items.create({ title: 'Second Task', actor: 'user:owner' })
    await host.remote.assign(secondItem.id, { botId: bot.id })
    const configured = await host.remote.dispatch(secondItem.id, { instructions: 'do it', maxAttempts: 3 })
    expect(configured).toMatchObject({ instructions: 'do it', maxAttempts: 3 })

    const forged: DispatchRequest & { readonly actor: string } = {
      instructions: 'forged',
      actor: 'user:fake',
    }
    const thirdItem = host.items.create({ title: 'Third Task', actor: 'user:owner' })
    await host.remote.assign(thirdItem.id, { botId: bot.id })
    await host.remote.dispatch(thirdItem.id, forged)
    expect(lastActor(host)).toBe('user:owner')

    const missingItem = await remoteFailure(host.remote.dispatch('ITM-404'))
    expect(missingItem.code).toBe('item/not-found')
    expect(missingItem.details).toEqual({ itemId: 'ITM-404' })

    const unassigned = host.items.create({ title: 'Unassigned', actor: 'user:owner' })
    const notAssigned = await remoteFailure(host.remote.dispatch(unassigned.id))
    expect(notAssigned.code).toBe('bot/not-assigned')
    expect(notAssigned.details).toEqual({ itemId: unassigned.id })

    const ghost = host.items.create({ title: 'Ghost', actor: 'user:owner' })
    host.items.attach(ghost.id, 'assignment', { values: { assignee: 'BOT-404' }, actor: 'user:owner' })
    const missingBot = await remoteFailure(host.remote.dispatch(ghost.id))
    expect(missingBot.code).toBe('bot/not-found')
    expect(missingBot.details).toEqual({ botId: 'BOT-404' })

    const longInstructions = host.items.create({ title: 'Long', actor: 'user:owner' })
    await host.remote.assign(longInstructions.id, { botId: bot.id })
    const invalidInstructions = await remoteFailure(
      host.remote.dispatch(longInstructions.id, { instructions: 'x'.repeat(2001) }),
    )
    expect(invalidInstructions.code).toBe('bot/invalid')
    expect(invalidInstructions.details).toMatchObject({ field: 'instructions' })

    const badAttempts = await remoteFailure(host.remote.dispatch(longInstructions.id, { maxAttempts: 0 }))
    expect(badAttempts.code).toBe('bot/invalid')
    expect(badAttempts.details).toMatchObject({ field: 'maxAttempts' })
  })

  it('reads runs and events with filters, pagination, and invalid queries', async () => {
    const host = createHost()
    const bot = await host.remote.createBot({ name: 'Worker' })
    const firstItem = host.items.create({ title: 'First', actor: 'user:owner' })
    const secondItem = host.items.create({ title: 'Second', actor: 'user:owner' })
    await host.remote.assign(firstItem.id, { botId: bot.id })
    await host.remote.assign(secondItem.id, { botId: bot.id })
    const firstRun = await host.remote.dispatch(firstItem.id)
    const secondRun = await host.remote.dispatch(secondItem.id)

    expect(await host.remote.getRun(firstRun.id)).toEqual(firstRun)
    expect(await host.remote.getRun('RUN-404')).toBeNull()
    const badId = await remoteFailure(host.remote.getRun('not-a-run'))
    expect(badId.code).toBe('bot/run-not-found')
    expect(badId.details).toEqual({ runId: 'not-a-run' })

    const all = await host.remote.listRuns()
    expect(all.runs.map(run => run.id)).toEqual([secondRun.id, firstRun.id])
    expect(all.next).toBeUndefined()

    const firstPage = await host.remote.listRuns({ limit: 1 })
    expect(firstPage.runs.map(run => run.id)).toEqual([secondRun.id])
    expect(firstPage.next).toBeDefined()
    const secondPage = await host.remote.listRuns({ limit: 1, cursor: firstPage.next })
    expect(secondPage.runs.map(run => run.id)).toEqual([firstRun.id])
    expect(secondPage.next).toBeUndefined()

    expect((await host.remote.listRuns({ itemId: firstItem.id })).runs.map(run => run.id)).toEqual([firstRun.id])
    expect((await host.remote.listRuns({ botId: bot.id })).runs).toHaveLength(2)
    expect((await host.remote.listRuns({ status: 'queued' })).runs).toHaveLength(2)
    expect((await host.remote.listRuns({ status: 'succeeded' })).runs).toEqual([])

    const badStatus = await remoteFailure(host.remote.listRuns({ status: 'bogus' as never }))
    expect(badStatus.code).toBe('bot/invalid')
    expect(badStatus.details).toMatchObject({ field: 'status' })
    const badLimit = await remoteFailure(host.remote.listRuns({ limit: 0 }))
    expect(badLimit.code).toBe('bot/invalid')
    expect(badLimit.details).toMatchObject({ field: 'limit' })
    const badCursor = await remoteFailure(host.remote.listRuns({ cursor: 'bad-cursor' }))
    expect(badCursor.code).toBe('bot/invalid')
    expect(badCursor.details).toMatchObject({ field: 'cursor' })

    const events = await host.remote.events({})
    expect(events.events.map(event => event.kind)).toEqual([
      'bot/created',
      'run/queued',
      'run/queued',
    ])
    expect((await host.remote.events({ itemId: firstItem.id })).events).toHaveLength(1)
    expect((await host.remote.events({ botId: bot.id })).events).toHaveLength(3)
    expect((await host.remote.events({ runId: firstRun.id })).events).toHaveLength(1)
    expect((await host.remote.events({ since: 1 })).events).toHaveLength(2)
    const oneEvent = await host.remote.events({ limit: 1 })
    expect(oneEvent.events).toHaveLength(1)
    expect(oneEvent.next).toBe(1)
    expect((await host.remote.events({ limit: 1, since: 1 })).events).toHaveLength(1)

    const badEventLimit = await remoteFailure(host.remote.events({ limit: 0 }))
    expect(badEventLimit.code).toBe('bot/invalid')
    expect(badEventLimit.details).toMatchObject({ field: 'limit' })
    const badSince = await remoteFailure(host.remote.events({ since: -1 }))
    expect(badSince.code).toBe('bot/invalid')
    expect(badSince.details).toMatchObject({ field: 'since' })
  })

  it('derives actors from the invocation and ignores forged actor fields', async () => {
    const host = createHost()
    await host.remote.createBot({ name: 'InProcess' })
    expect(lastActor(host)).toBe('user:owner')

    await scoped(host, { kind: 'owner' }).createBot({ name: 'Owner' })
    expect(lastActor(host)).toBe('user:owner')

    const memberRemote = scoped(host, { kind: 'member', id: 'USR-1' })
    await memberRemote.createBot({ name: 'Member' })
    expect(lastActor(host)).toBe('user:USR-1')

    await scoped(host, { kind: 'bot', id: 'BOT-7' }).createBot({ name: 'Bot' })
    expect(lastActor(host)).toBe('bot:BOT-7')

    const forged: CreateBotRequest & { readonly actor: string } = {
      name: 'Forged',
      actor: 'user:fake',
    }
    const created = await host.remote.createBot(forged)
    expect(created.owner).toBe('user:owner')
    expect(lastActor(host)).toBe('user:owner')

    const item = host.items.create({ title: 'Task', actor: 'user:owner' })
    await memberRemote.assign(item.id, { botId: created.id })
    expect(lastItemActor(host)).toBe('user:USR-1')
    await memberRemote.dispatch(item.id)
    expect(lastActor(host)).toBe('user:USR-1')

    const mystery = scoped(host, { kind: 'mystery' })
    const thrown = await mystery.createBot({ name: 'Rejected' }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(thrown).toBeInstanceOf(UnknownPrincipalError)
    expect((thrown as UnknownPrincipalError).code).toBe('identity/unknown-principal')
    expect((thrown as UnknownPrincipalError).principalKind).toBe('mystery')
    expect(await mystery.listBots()).toHaveLength(5)
  })
})
