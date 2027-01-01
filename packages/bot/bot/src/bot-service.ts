/** Bot creation and lookup with record validation and shared audit events. */
import { BotError } from './errors.ts'
import type { BotStore } from './stores.ts'
import type { Bot, CreateBotInput } from './types.ts'
import { BOT_FOLDER_PATTERN, BOT_LIMITS, BOT_OWNER, DEFAULT_BOT_PRESET } from './types.ts'

/** Dependencies for `BotService`. */
export interface BotServiceOptions {
  /** Bot store that persists records and the optional `bot/created` event. */
  readonly store: BotStore
  /** Clock used for `createdAt` / `updatedAt` and event timestamps. */
  readonly now?: () => number
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
}

function isValidFolder(folder: string): boolean {
  return folder.length <= BOT_LIMITS.folderMaxLength && BOT_FOLDER_PATTERN.test(folder)
}

function compareBots(left: Bot, right: Bot): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Creates and reads Bot records; `owner` is fixed to `user:owner` server-side. */
export class BotService {
  private readonly store: BotStore
  private readonly now: () => number

  constructor(options: BotServiceOptions) {
    this.store = options.store
    this.now = options.now ?? Date.now
  }

  /** Validate and create a Bot; assigns `BOT-<n>`, writes `owner`, emits `bot/created`. */
  createBot(input: CreateBotInput): Bot {
    const name = this.validateName(input.name)
    const description = this.validateDescription(input.description)
    const folder = this.resolveFolder(input.folder, name)
    const preset = this.validatePreset(input.preset)
    const model = this.validateModel(input.provider, input.model)
    if (this.store.getBotByFolder(folder) !== undefined) {
      throw new BotError('bot/conflict', { folder })
    }
    const at = this.now()
    const id = this.nextBotId()
    const bot: Bot = {
      id,
      name,
      ...(description !== undefined ? { description } : {}),
      owner: BOT_OWNER,
      folder,
      preset,
      ...(model.provider !== undefined ? { provider: model.provider } : {}),
      ...(model.model !== undefined ? { model: model.model } : {}),
      createdAt: at,
      updatedAt: at,
    }
    this.store.insertBot(bot, {
      kind: 'bot/created',
      botId: id,
      payload: { actor: input.actor, at, name, folder, preset },
    })
    return bot
  }

  /** Read one Bot by id. */
  getBot(botId: string): Bot | undefined {
    return this.store.getBot(botId)
  }

  /** List Bots sorted by `createdAt` then `id` ascending. */
  listBots(): readonly Bot[] {
    return [...this.store.listBots()].sort(compareBots)
  }

  private validateName(value: unknown): string {
    if (typeof value !== 'string') {
      throw new BotError('bot/invalid', { field: 'name', reason: 'name must be a string' })
    }
    if (CONTROL_CHARACTERS.test(value)) {
      throw new BotError('bot/invalid', { field: 'name', reason: 'name must not contain control characters' })
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) {
      throw new BotError('bot/invalid', { field: 'name', reason: 'name must be a non-empty string' })
    }
    if (trimmed.length > BOT_LIMITS.nameMaxLength) {
      throw new BotError('bot/invalid', {
        field: 'name',
        reason: `name must be at most ${BOT_LIMITS.nameMaxLength} characters`,
      })
    }
    return trimmed
  }

  private validateDescription(value: unknown): string | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string') {
      throw new BotError('bot/invalid', { field: 'description', reason: 'description must be a string' })
    }
    if (value.length > BOT_LIMITS.descriptionMaxLength) {
      throw new BotError('bot/invalid', {
        field: 'description',
        reason: `description must be at most ${BOT_LIMITS.descriptionMaxLength} characters`,
      })
    }
    return value
  }

  private resolveFolder(folder: unknown, name: string): string {
    if (folder !== undefined) {
      if (typeof folder !== 'string' || !isValidFolder(folder)) {
        throw new BotError('bot/invalid', {
          field: 'folder',
          reason: 'folder must match [a-z0-9]+(?:-[a-z0-9]+)* and be at most 64 characters',
        })
      }
      return folder
    }
    const slug = slugify(name)
    if (!isValidFolder(slug)) {
      throw new BotError('bot/invalid', {
        field: 'folder',
        reason: 'folder cannot be derived from name',
      })
    }
    return slug
  }

  private validatePreset(value: unknown): string {
    if (value === undefined) return DEFAULT_BOT_PRESET
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BotError('bot/invalid', { field: 'preset', reason: 'preset must be a non-empty string' })
    }
    return value.trim()
  }

  private validateModel(providerValue: unknown, modelValue: unknown): { provider?: string; model?: string } {
    if (providerValue === undefined && modelValue === undefined) return {}
    if (providerValue === undefined) {
      throw new BotError('bot/invalid', { field: 'provider', reason: 'provider is required when model is set' })
    }
    if (modelValue === undefined) {
      throw new BotError('bot/invalid', { field: 'model', reason: 'model is required when provider is set' })
    }
    if (typeof providerValue !== 'string' || providerValue.trim().length === 0) {
      throw new BotError('bot/invalid', { field: 'provider', reason: 'provider must be a non-empty string' })
    }
    if (typeof modelValue !== 'string' || modelValue.trim().length === 0) {
      throw new BotError('bot/invalid', { field: 'model', reason: 'model must be a non-empty string' })
    }
    return { provider: providerValue.trim(), model: modelValue.trim() }
  }

  private nextBotId(): string {
    let max = 0
    for (const bot of this.store.listBots()) {
      const match = /^BOT-(\d+)$/.exec(bot.id)
      if (match === null) continue
      const value = Number(match[1])
      if (value > max) max = value
    }
    return `BOT-${max + 1}`
  }
}
