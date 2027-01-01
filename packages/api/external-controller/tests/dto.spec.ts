import { describe, expect, it } from 'vitest'
import type {
  CreateExecutorRequest,
  DispatchExternalRequest,
  DispatchExternalResult,
  DispatchRequest,
  ExternalEventPage,
  ExternalExecutor,
  ExternalTask,
} from '../src/dto.ts'

type Assert<T extends true> = T
type HasActor<T> = 'actor' extends keyof T ? true : false
type HasOwner<T> = 'owner' extends keyof T ? true : false
type _CreateHasNoActor = Assert<HasActor<CreateExecutorRequest> extends false ? true : false>
type _CreateHasNoOwner = Assert<HasOwner<CreateExecutorRequest> extends false ? true : false>
type _DispatchHasNoActor = Assert<HasActor<DispatchRequest> extends false ? true : false>
type _AliasMatches = Assert<DispatchExternalRequest extends DispatchRequest ? true : false>
type _DispatchOnlyExecutorFields = Assert<
  keyof DispatchRequest extends 'executorId' | 'instructions' | 'deadlineAt' ? true : false
>

const EXECUTOR: ExternalExecutor = {
  id: 'EXT-1',
  name: 'Worker',
  type: 'robot',
  description: 'Handles external tasks',
  endpoint: 'https://external.example/hook',
  owner: 'user:owner',
  createdAt: 1000,
  updatedAt: 1000,
}

const TASK: ExternalTask = {
  id: 'TASK-1',
  itemId: 'ITM-1',
  executorId: 'EXT-1',
  status: 'dispatched',
  instructions: 'deliver it',
  deadlineAt: 1000000,
  lastReceiptSeq: 0,
  evidence: [],
  createdAt: 1000,
  updatedAt: 1000,
}

const RESULT: DispatchExternalResult = {
  task: TASK,
  receiptToken: 'token-value',
}

describe('external wire DTOs', () => {
  it('round-trips executor, task, dispatch result, and event page through JSON', () => {
    expect(JSON.parse(JSON.stringify(EXECUTOR))).toEqual(EXECUTOR)
    expect(JSON.parse(JSON.stringify(TASK))).toEqual(TASK)
    expect(JSON.parse(JSON.stringify(RESULT))).toEqual(RESULT)
    const page: ExternalEventPage = {
      events: [{
        seq: 1,
        kind: 'external/dispatched',
        taskId: 'TASK-1',
        itemId: 'ITM-1',
        executorId: 'EXT-1',
        payload: { actor: 'user:owner', at: 1000, executorId: 'EXT-1', deadlineAt: 1000000 },
      }],
      next: 1,
    }
    expect(JSON.parse(JSON.stringify(page))).toEqual(page)
    expect(Object.keys(RESULT)).toEqual(['task', 'receiptToken'])
  })

  it('keeps request wrappers free of actor and owner fields', () => {
    const create: CreateExecutorRequest = { name: 'Worker', type: 'human' }
    const dispatch: DispatchRequest = { executorId: 'EXT-1', instructions: 'do it', deadlineAt: 2000 }
    expect(JSON.parse(JSON.stringify({ create, dispatch }))).toEqual({ create, dispatch })
    expect(create).not.toHaveProperty('actor')
    expect(create).not.toHaveProperty('owner')
    expect(dispatch).not.toHaveProperty('actor')
  })
})
