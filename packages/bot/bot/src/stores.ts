/** Storage ports for Bots, Runs, and the shared Bot event stream. */
import type { Bot, NewBotEvent, Run, RunEventPage, RunEventQuery, RunPage, RunQuery, RunStoredEvent } from './types.ts'

/** Append-only writer for the shared Bot event stream. */
export interface BotEventWriter {
  /** Append one event and return it with its assigned sequence number. */
  appendEvent(event: NewBotEvent): RunStoredEvent
}

/** Storage port for Bot records; events are written through the shared event log. */
export interface BotStore {
  /** Insert a Bot record and optionally append its `bot/created` event in the same write. */
  insertBot(bot: Bot, event?: NewBotEvent<'bot/created'>): void
  /** Replace an existing Bot record. */
  putBot(bot: Bot): void
  /** Read one Bot by id. */
  getBot(id: string): Bot | undefined
  /** Read one Bot by unique folder. */
  getBotByFolder(folder: string): Bot | undefined
  /** List all Bots. */
  listBots(): readonly Bot[]
}

/** Storage port for Runs and the shared Bot event stream. */
export interface RunStore extends BotEventWriter {
  /** Insert a Run and append its events atomically; reject duplicate Run ids. */
  insertRun(run: Run, events: readonly NewBotEvent[]): void
  /** Replace an existing Run and append its events atomically. */
  putRun(run: Run, events: readonly NewBotEvent[]): void
  /** Read one Run by id. */
  getRun(id: string): Run | undefined
  /** Filter, sort newest first, and page Runs. */
  listRuns(query?: RunQuery): RunPage
  /** Read events in ascending `seq` order, filtered and paged. */
  readEvents(query?: RunEventQuery): RunEventPage
}
