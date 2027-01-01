/** In-memory providers for Bots, Runs, and the shared append-only Bot event stream. */
import { BotError } from './errors.ts'
import type { BotEventWriter, BotStore, RunStore } from './stores.ts'
import type {
  Bot,
  NewBotEvent,
  Run,
  RunEventPage,
  RunEventQuery,
  RunPage,
  RunQuery,
  RunStoredEvent,
} from './types.ts'
import { BOT_LIMITS, RUN_STATUSES } from './types.ts'

type CursorKey = readonly [createdAt: number, id: string]

function validateLimit(limit: number | undefined): number {
  if (limit === undefined) return BOT_LIMITS.defaultLimit
  if (!Number.isInteger(limit) || limit < 1 || limit > BOT_LIMITS.maxLimit) {
    throw new BotError('bot/invalid', {
      field: 'limit',
      reason: `limit must be an integer between 1 and ${BOT_LIMITS.maxLimit}`,
    })
  }
  return limit
}

function validateSince(since: number | undefined): number {
  if (since === undefined) return 0
  if (!Number.isInteger(since) || since < 0) {
    throw new BotError('bot/invalid', {
      field: 'since',
      reason: 'since must be a non-negative integer',
    })
  }
  return since
}

function invalidCursor(reason: string): BotError<'bot/invalid'> {
  return new BotError('bot/invalid', { field: 'cursor', reason })
}

function decodeCursor(cursor: string): CursorKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalidCursor('cursor is not valid base64url JSON')
  }
  if (!Array.isArray(parsed)) throw invalidCursor('cursor must encode a [createdAt, id] array')
  if (parsed.length !== 2) throw invalidCursor('cursor must encode exactly two values')
  const createdAt: unknown = parsed[0]
  const id: unknown = parsed[1]
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw invalidCursor('cursor createdAt must be a finite number')
  }
  if (typeof id !== 'string') throw invalidCursor('cursor id must be a string')
  return [createdAt, id]
}

function encodeCursor(run: Run): string {
  return Buffer.from(JSON.stringify([run.createdAt, run.id]), 'utf8').toString('base64url')
}

/** Compare Runs newest first: `createdAt` descending, then `id` descending. */
function compareRuns(left: Run, right: Run): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  return right.id.localeCompare(left.id)
}

/** Positive when `run` sorts after `cursor` (older, or same time with smaller id). */
function compareRunToCursor(run: Run, cursor: CursorKey): number {
  if (run.createdAt !== cursor[0]) return cursor[0] - run.createdAt
  return cursor[1].localeCompare(run.id)
}

/** In-memory Bot store. Pass the shared event writer to record `bot/created` atomically. */
export class MemoryBotStore implements BotStore {
  private readonly bots = new Map<string, Bot>()
  private readonly events: BotEventWriter | undefined

  constructor(events?: BotEventWriter) {
    this.events = events
  }

  /** Insert a Bot record, appending its optional event before the record is visible. */
  insertBot(bot: Bot, event?: NewBotEvent<'bot/created'>): void {
    if (this.bots.has(bot.id)) throw new Error(`Bot ${bot.id} already exists`)
    if (event !== undefined) {
      if (this.events === undefined) {
        throw new Error('MemoryBotStore requires an event writer to append bot/created')
      }
      this.events.appendEvent(event)
    }
    this.bots.set(bot.id, bot)
  }

  /** Replace an existing Bot record when `updatedAt` does not move backwards. */
  putBot(bot: Bot): void {
    const existing = this.bots.get(bot.id)
    if (existing === undefined) throw new Error(`Bot ${bot.id} not found`)
    if (bot.updatedAt < existing.updatedAt) throw new Error(`Bot ${bot.id} updatedAt moved backwards`)
    this.bots.set(bot.id, bot)
  }

  /** Read one Bot by id. */
  getBot(id: string): Bot | undefined {
    return this.bots.get(id)
  }

  /** Read one Bot by folder. */
  getBotByFolder(folder: string): Bot | undefined {
    for (const bot of this.bots.values()) {
      if (bot.folder === folder) return bot
    }
    return undefined
  }

  /** List stored Bots in insertion order. */
  listBots(): readonly Bot[] {
    return [...this.bots.values()]
  }
}

/** In-memory Run store with an append-only shared event stream. */
export class MemoryRunStore implements RunStore {
  private readonly runs = new Map<string, Run>()
  private readonly events: RunStoredEvent[] = []
  private nextSeq = 1

  /** Insert a Run and append its events atomically; reject duplicate Run ids. */
  insertRun(run: Run, events: readonly NewBotEvent[]): void {
    if (this.runs.has(run.id)) throw new Error(`Run ${run.id} already exists`)
    this.validateRunEvents(run, events)
    for (const event of events) this.appendEvent(event)
    this.runs.set(run.id, run)
  }

  /** Replace an existing Run and append its events atomically. */
  putRun(run: Run, events: readonly NewBotEvent[]): void {
    const existing = this.runs.get(run.id)
    if (existing === undefined) throw new Error(`Run ${run.id} not found`)
    if (run.updatedAt < existing.updatedAt) throw new Error(`Run ${run.id} updatedAt moved backwards`)
    this.validateRunEvents(run, events)
    for (const event of events) this.appendEvent(event)
    this.runs.set(run.id, run)
  }

  /** Read one Run by id. */
  getRun(id: string): Run | undefined {
    return this.runs.get(id)
  }

  /** Filter, sort newest first, and page Runs; invalid inputs throw `bot/invalid`. */
  listRuns(query: RunQuery = {}): RunPage {
    const limit = validateLimit(query.limit)
    if (query.status !== undefined && !RUN_STATUSES.includes(query.status)) {
      throw new BotError('bot/invalid', {
        field: 'status',
        reason: `unknown status ${String(query.status)}`,
      })
    }
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const matching: Run[] = []
    for (const run of this.runs.values()) {
      if (query.itemId !== undefined && run.itemId !== query.itemId) continue
      if (query.botId !== undefined && run.botId !== query.botId) continue
      if (query.status !== undefined && run.status !== query.status) continue
      matching.push(run)
    }
    matching.sort(compareRuns)
    const remaining = cursor === undefined
      ? matching
      : matching.filter(run => compareRunToCursor(run, cursor) > 0)
    const page = remaining.slice(0, limit)
    if (remaining.length > limit) {
      const last = page[page.length - 1]
      return { runs: page, next: encodeCursor(last) }
    }
    return { runs: page }
  }

  /** Append one event to the shared stream and assign the next monotonic `seq`. */
  appendEvent(event: NewBotEvent): RunStoredEvent {
    const stored = { ...event, seq: this.nextSeq } as RunStoredEvent
    this.nextSeq += 1
    this.events.push(stored)
    return stored
  }

  /** Read events in ascending `seq` order, filtered and paged. */
  readEvents(query: RunEventQuery = {}): RunEventPage {
    const limit = validateLimit(query.limit)
    const since = validateSince(query.since)
    const matching = this.events.filter(event => {
      if (event.seq <= since) return false
      if (query.itemId !== undefined && event.itemId !== query.itemId) return false
      if (query.botId !== undefined && event.botId !== query.botId) return false
      if (query.runId !== undefined && event.runId !== query.runId) return false
      return true
    })
    const page = matching.slice(0, limit)
    if (matching.length > limit) {
      return { events: page, next: page[page.length - 1].seq }
    }
    return { events: page }
  }

  private validateRunEvents(run: Run, events: readonly NewBotEvent[]): void {
    for (const event of events) {
      if (event.kind === 'bot/created') {
        throw new Error(`Run ${run.id} cannot append bot/created`)
      }
      if (event.runId !== run.id) throw new Error(`event ${event.kind} does not target Run ${run.id}`)
      if (event.botId !== run.botId) throw new Error(`event ${event.kind} does not match Bot ${run.botId}`)
    }
  }
}
