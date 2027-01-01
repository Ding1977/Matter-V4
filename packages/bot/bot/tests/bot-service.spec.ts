import { describe, expect, it } from 'vitest'
import { BotError, isBotError } from '../src/errors.ts'
import { MemoryBotStore, MemoryRunStore } from '../src/memory.ts'
import { BotService } from '../src/bot-service.ts'
import { createBot, createClock, createDomain } from './helpers.ts'

function codeOf(fn: () => void): { code: string; details: unknown } {
  try {
    fn()
  } catch (error) {
    if (isBotError(error)) return { code: error.code, details: error.details }
    throw error
  }
  throw new Error('expected function to throw')
}

describe('BotService validation and creation', () => {
  it('creates a Bot with defaults, server-written owner, and bot/created event', () => {
    const clock = createClock(5000)
    const { bots, runs, botService } = createDomain(clock.now)
    const bot = botService.createBot({ name: '  Shop Clerk  ', actor: 'user:owner' })
    expect(bot).toEqual({
      id: 'BOT-1',
      name: 'Shop Clerk',
      owner: 'user:owner',
      folder: 'shop-clerk',
      preset: 'default',
      createdAt: 5000,
      updatedAt: 5000,
    })
    expect(botService.getBot('BOT-1')).toEqual(bot)
    expect(botService.getBot('BOT-9')).toBeUndefined()
    expect(bots.getBotByFolder('shop-clerk')).toEqual(bot)
    expect(botService.listBots()).toEqual([bot])
    expect(runs.readEvents().events).toEqual([
      {
        seq: 1,
        kind: 'bot/created',
        botId: 'BOT-1',
        payload: { actor: 'user:owner', at: 5000, name: 'Shop Clerk', folder: 'shop-clerk', preset: 'default' },
      },
    ])
  })

  it('accepts description, explicit folder, preset, and paired provider/model', () => {
    const { botService } = createDomain()
    const bot = botService.createBot({
      name: 'Research Bot',
      description: 'Researches things',
      folder: 'research-1',
      preset: 'default',
      provider: ' deepseek ',
      model: ' deepseek-chat ',
      actor: 'user:owner',
    })
    expect(bot).toMatchObject({
      id: 'BOT-1',
      name: 'Research Bot',
      description: 'Researches things',
      folder: 'research-1',
      preset: 'default',
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
  })

  it('allocates increasing ids and lists Bots by createdAt then id', () => {
    const clock = createClock(10)
    const { botService } = createDomain(clock.now)
    const first = botService.createBot({ name: 'First', actor: 'user:owner' })
    clock.advance(5)
    const second = botService.createBot({ name: 'Second', actor: 'user:owner' })
    expect(first.id).toBe('BOT-1')
    expect(second.id).toBe('BOT-2')
    expect(botService.listBots().map(bot => bot.id)).toEqual(['BOT-1', 'BOT-2'])

    const sameTime = createDomain(() => 100)
    const a = sameTime.botService.createBot({ name: 'A', folder: 'z', actor: 'user:owner' })
    const b = sameTime.botService.createBot({ name: 'B', folder: 'a', actor: 'user:owner' })
    expect(sameTime.botService.listBots().map(bot => bot.id)).toEqual([a.id, b.id])
  })

  it('skips non-BOT ids and keeps the highest BOT number when allocating', () => {
    const runs = new MemoryRunStore()
    const bots = new MemoryBotStore(runs)
    const now = 1
    bots.insertBot({ id: 'LEGACY', name: 'Legacy', owner: 'user:owner', folder: 'legacy', preset: 'default', createdAt: now, updatedAt: now })
    bots.insertBot({ id: 'BOT-7', name: 'Seven', owner: 'user:owner', folder: 'seven', preset: 'default', createdAt: now, updatedAt: now })
    bots.insertBot({ id: 'BOT-2', name: 'Two', owner: 'user:owner', folder: 'two', preset: 'default', createdAt: now, updatedAt: now })
    const service = new BotService({ store: bots })
    const created = service.createBot({ name: 'Next', actor: 'user:owner' })
    expect(created.id).toBe('BOT-8')
  })

  it('rejects invalid names', () => {
    const { botService } = createDomain()
    expect(codeOf(() => botService.createBot({ name: 5 as never, actor: 'user:owner' })))
      .toEqual({ code: 'bot/invalid', details: { field: 'name', reason: 'name must be a string' } })
    expect(codeOf(() => botService.createBot({ name: 'bad\nname', actor: 'user:owner' })).details)
      .toEqual({ field: 'name', reason: 'name must not contain control characters' })
    expect(codeOf(() => botService.createBot({ name: '   ', actor: 'user:owner' })).details)
      .toEqual({ field: 'name', reason: 'name must be a non-empty string' })
    expect(codeOf(() => botService.createBot({ name: 'x'.repeat(65), actor: 'user:owner' })).details)
      .toEqual({ field: 'name', reason: 'name must be at most 64 characters' })
  })

  it('rejects invalid descriptions, folders, presets, and model pairs', () => {
    const { botService } = createDomain()
    expect(codeOf(() => botService.createBot({ name: 'A', description: 4 as never, actor: 'user:owner' })).details)
      .toEqual({ field: 'description', reason: 'description must be a string' })
    expect(codeOf(() => botService.createBot({ name: 'A', description: 'x'.repeat(501), actor: 'user:owner' })).details)
      .toEqual({ field: 'description', reason: 'description must be at most 500 characters' })
    expect(codeOf(() => botService.createBot({ name: 'A', folder: 'Bad Folder', actor: 'user:owner' })).details)
      .toMatchObject({ field: 'folder' })
    expect(codeOf(() => botService.createBot({ name: 'A', folder: 1 as never, actor: 'user:owner' })).details)
      .toMatchObject({ field: 'folder' })
    expect(codeOf(() => botService.createBot({ name: '!!!', actor: 'user:owner' })).details)
      .toEqual({ field: 'folder', reason: 'folder cannot be derived from name' })
    expect(codeOf(() => botService.createBot({ name: 'A', preset: 3 as never, actor: 'user:owner' })).details)
      .toEqual({ field: 'preset', reason: 'preset must be a non-empty string' })
    expect(codeOf(() => botService.createBot({ name: 'A', preset: '  ', actor: 'user:owner' })).details)
      .toEqual({ field: 'preset', reason: 'preset must be a non-empty string' })
    expect(codeOf(() => botService.createBot({ name: 'A', model: 'm', actor: 'user:owner' })).details)
      .toEqual({ field: 'provider', reason: 'provider is required when model is set' })
    expect(codeOf(() => botService.createBot({ name: 'A', provider: 'p', actor: 'user:owner' })).details)
      .toEqual({ field: 'model', reason: 'model is required when provider is set' })
    expect(codeOf(() => botService.createBot({ name: 'A', provider: 1 as never, model: 'm', actor: 'user:owner' })).details)
      .toEqual({ field: 'provider', reason: 'provider must be a non-empty string' })
    expect(codeOf(() => botService.createBot({ name: 'A', provider: ' ', model: 'm', actor: 'user:owner' })).details)
      .toEqual({ field: 'provider', reason: 'provider must be a non-empty string' })
    expect(codeOf(() => botService.createBot({ name: 'A', provider: 'p', model: 2 as never, actor: 'user:owner' })).details)
      .toEqual({ field: 'model', reason: 'model must be a non-empty string' })
    expect(codeOf(() => botService.createBot({ name: 'A', provider: 'p', model: '', actor: 'user:owner' })).details)
      .toEqual({ field: 'model', reason: 'model must be a non-empty string' })
  })

  it('rejects duplicate folders with bot/conflict', () => {
    const { botService } = createDomain()
    botService.createBot({ name: 'First', folder: 'shared', actor: 'user:owner' })
    expect(codeOf(() => botService.createBot({ name: 'Second', folder: 'shared', actor: 'user:owner' })))
      .toEqual({ code: 'bot/conflict', details: { folder: 'shared' } })
  })
})

describe('BotError and MemoryBotStore', () => {
  it('serializes BotError and guards with isBotError', () => {
    const error = new BotError('bot/not-found', { botId: 'BOT-9' })
    expect(error.name).toBe('BotError')
    expect(error.message).toBe('bot/not-found')
    expect(error.toJSON()).toEqual({ code: 'bot/not-found', message: 'bot/not-found', details: { botId: 'BOT-9' } })
    expect(isBotError(error)).toBe(true)
    expect(isBotError(new Error('x'))).toBe(false)
    const custom = new BotError('bot/invalid', { field: 'x' }, 'custom')
    expect(custom.message).toBe('custom')
  })

  it('enforces id/folder/updatedAt invariants in MemoryBotStore', () => {
    const runs = new MemoryRunStore()
    const store = new MemoryBotStore(runs)
    const bot = { id: 'BOT-1', name: 'One', owner: 'user:owner', folder: 'one', preset: 'default', createdAt: 1, updatedAt: 1 }
    store.insertBot(bot)
    expect(() => store.insertBot(bot)).toThrow('Bot BOT-1 already exists')
    expect(store.getBotByFolder('none')).toBeUndefined()
    expect(store.listBots()).toEqual([bot])
    const updated = { ...bot, updatedAt: 2, name: 'Renamed' }
    store.putBot(updated)
    expect(store.getBot('BOT-1')).toEqual(updated)
    expect(() => store.putBot({ ...updated, id: 'BOT-2' })).toThrow('Bot BOT-2 not found')
    expect(() => store.putBot({ ...updated, updatedAt: 1 })).toThrow('Bot BOT-1 updatedAt moved backwards')

    const bare = new MemoryBotStore()
    expect(() => bare.insertBot(bot, {
      kind: 'bot/created',
      botId: 'BOT-1',
      payload: { actor: 'user:owner', at: 1, name: 'One', folder: 'one', preset: 'default' },
    })).toThrow('MemoryBotStore requires an event writer to append bot/created')
    bare.insertBot(bot)
    expect(bare.getBot('BOT-1')).toEqual(bot)
  })
})
