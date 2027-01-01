import { describe, expect, it } from 'vitest'
import type { Bot, Run } from '@matter/bot'
import type { AssignRequest, CreateBotRequest, DispatchRequest } from '../src/dto.ts'

type Assert<T extends true> = T
type HasActor<T> = 'actor' extends keyof T ? true : false
type _CreateHasNoActor = Assert<HasActor<CreateBotRequest> extends false ? true : false>
type _DispatchHasNoActor = Assert<HasActor<DispatchRequest> extends false ? true : false>
type _AssignHasNoActor = Assert<HasActor<AssignRequest> extends false ? true : false>
type _AssignOnlyBotId = Assert<keyof AssignRequest extends 'botId' ? true : false>

const BOT: Bot = {
  id: 'BOT-1',
  name: 'Worker',
  description: 'Handles tasks',
  owner: 'user:owner',
  folder: 'worker',
  preset: 'default',
  provider: 'deepseek',
  model: 'deepseek-chat',
  createdAt: 1000,
  updatedAt: 1000,
}

const RUN: Run = {
  id: 'RUN-1',
  itemId: 'ITM-1',
  botId: 'BOT-1',
  status: 'succeeded',
  attempts: 1,
  maxAttempts: 2,
  instructions: 'do it',
  sessionId: 'matter-RUN-1-1',
  summary: 'done',
  error: { code: 'worker/timeout', message: 'slow' },
  evidence: [{ kind: 'deliverable', label: 'report', value: 'report.md' }],
  escalationItemId: 'ITM-2',
  createdAt: 1000,
  updatedAt: 2000,
}

describe('Bot wire DTOs', () => {
  it('round-trips Bot and Run through JSON without losing fields', () => {
    expect(JSON.parse(JSON.stringify(BOT))).toEqual(BOT)
    expect(JSON.parse(JSON.stringify(RUN))).toEqual(RUN)
  })

  it('keeps request wrappers free of actor fields', () => {
    const create: CreateBotRequest = { name: 'Worker', folder: 'worker' }
    const assign: AssignRequest = { botId: 'BOT-1' }
    const dispatch: DispatchRequest = { instructions: 'do it', maxAttempts: 2 }
    expect(JSON.parse(JSON.stringify({ create, assign, dispatch }))).toEqual({ create, assign, dispatch })
    expect(create).not.toHaveProperty('actor')
    expect(dispatch).not.toHaveProperty('actor')
  })
})
