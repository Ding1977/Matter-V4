import { describe, expect, it } from 'vitest'
import { UnavailableBotWorker } from '../src/worker-unavailable.ts'
import { makeRequest } from './helpers.ts'

describe('UnavailableBotWorker', () => {
  it('fails every attempt with worker/unavailable', async () => {
    const worker = new UnavailableBotWorker()
    const outcome = await worker.run(makeRequest())
    expect(outcome).toEqual({
      kind: 'failed',
      error: { code: 'worker/unavailable', message: 'DSH agents service is unavailable' },
    })
  })
})
