import { describe, expect, it } from 'vitest'
import * as domain from '../src/index.ts'

describe('@matter/bot public entry', () => {
  it('re-exports error codes, types values, stores, services, and runtime helpers', () => {
    expect(domain.BOT_ERROR_CODES).toEqual([
      'bot/not-found',
      'bot/invalid',
      'bot/conflict',
      'bot/not-assigned',
      'bot/run-not-found',
      'bot/run-active',
      'bot/home-failed',
    ])
    expect(domain.WORKER_ERROR_CODES).toEqual([
      'worker/failed',
      'worker/timeout',
      'worker/unavailable',
      'worker/invalid-result',
    ])
    expect(domain.RUN_STATUSES).toEqual(['queued', 'running', 'succeeded', 'failed', 'escalated'])
    expect(domain.RUN_EVENT_KINDS).toContain('bot/created')
    expect(domain.BOT_OWNER).toBe('user:owner')
    expect(domain.MemoryBotStore).toBeDefined()
    expect(domain.MemoryRunStore).toBeDefined()
    expect(domain.BotService).toBeDefined()
    expect(domain.RunService).toBeDefined()
    expect(domain.BotRuntime).toBeDefined()
    expect(domain.assignBot).toBeDefined()
    expect(domain.buildEscalationDecision).toBeDefined()
    expect(domain.succeed({ summary: 'x' })).toEqual({ kind: 'succeeded', summary: 'x' })
  })
})
