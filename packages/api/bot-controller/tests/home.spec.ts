import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isBotError } from '@matter/bot'
import { BOT_AGENTS_TEMPLATE, defaultBotsRoot, ensureBotHome } from '../src/home.ts'

const roots: string[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'matter-bot-home-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('bot home layout', () => {
  it('defaults botsRoot to the host home under .dsh/matter/bots', () => {
    expect(defaultBotsRoot()).toBe(join(homedir(), '.dsh', 'matter', 'bots'))
  })

  it('creates the home, AGENTS.md template, and an empty skills directory', () => {
    const botsRoot = join(tempRoot(), 'bots')
    const home = ensureBotHome({ botsRoot, folder: 'worker' })
    expect(home).toBe(join(botsRoot, 'worker'))
    expect(existsSync(join(home, 'AGENTS.md'))).toBe(true)
    expect(readFileSync(join(home, 'AGENTS.md'), 'utf8')).toBe(BOT_AGENTS_TEMPLATE)
    expect(existsSync(join(home, 'skills'))).toBe(true)
    expect(readdirSync(join(home, 'skills'))).toEqual([])
  })

  it('does not overwrite an existing AGENTS.md on repeated calls', () => {
    const botsRoot = join(tempRoot(), 'bots')
    const home = ensureBotHome({ botsRoot, folder: 'worker' })
    writeFileSync(join(home, 'AGENTS.md'), 'custom instructions\n', 'utf8')
    expect(ensureBotHome({ botsRoot, folder: 'worker' })).toBe(home)
    expect(readFileSync(join(home, 'AGENTS.md'), 'utf8')).toBe('custom instructions\n')
  })

  it('maps filesystem failures to bot/home-failed with folder and reason', () => {
    const filePath = join(tempRoot(), 'not-a-directory')
    writeFileSync(filePath, 'occupied', 'utf8')
    let caught: unknown
    try {
      ensureBotHome({ botsRoot: filePath, folder: 'worker' })
    } catch (error) {
      caught = error
    }
    expect(isBotError(caught)).toBe(true)
    if (!isBotError(caught)) return
    expect(caught.code).toBe('bot/home-failed')
    expect(caught.details).toMatchObject({ folder: 'worker' })
    expect(typeof (caught.details as { reason?: unknown }).reason).toBe('string')
  })
})
