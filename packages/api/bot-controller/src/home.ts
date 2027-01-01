/**
 * Bot home directory layout under `botsRoot`.
 *
 * Each Bot owns `<botsRoot>/<folder>/` with an `AGENTS.md` template created
 * once when absent and an empty `skills/` directory. Existing files are never
 * overwritten; filesystem failures map to `bot/home-failed`.
 *
 * @module @matter/bot-controller/home
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BotError } from '@matter/bot'

/** Template written once to `AGENTS.md` in a new Bot home. */
export const BOT_AGENTS_TEMPLATE = [
  '# Matter Bot',
  '',
  'You are a Matter bot executing assigned Items.',
  'Complete the assigned work, then summarize the result and evidence and list every deliverable path.',
  '',
].join('\n')

/** Default root directory for Bot homes: `<os.homedir()>/.dsh/matter/bots`. */
export function defaultBotsRoot(): string {
  return join(homedir(), '.dsh', 'matter', 'bots')
}

/** Input to `ensureBotHome`. */
export interface EnsureBotHomeInput {
  /** Root directory holding every Bot home. */
  readonly botsRoot: string
  /** Unique Bot folder slug. */
  readonly folder: string
}

/**
 * Ensure `<botsRoot>/<folder>` contains `skills/` and an `AGENTS.md` template.
 * Existing files are preserved; a filesystem failure throws `bot/home-failed`.
 * @param input - bots root and folder slug.
 * @returns absolute path of the created or verified Bot home.
 */
export function ensureBotHome(input: EnsureBotHomeInput): string {
  const home = join(input.botsRoot, input.folder)
  try {
    mkdirSync(home, { recursive: true })
    mkdirSync(join(home, 'skills'), { recursive: true })
    const agentsFile = join(home, 'AGENTS.md')
    if (!existsSync(agentsFile)) {
      writeFileSync(agentsFile, BOT_AGENTS_TEMPLATE, { encoding: 'utf8', flag: 'wx' })
    }
  } catch (error) {
    throw new BotError('bot/home-failed', { folder: input.folder, reason: String(error) })
  }
  return home
}
