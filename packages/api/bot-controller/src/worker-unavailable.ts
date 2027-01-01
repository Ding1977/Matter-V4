/**
 * Worker used when no DSH agent service is mounted.
 *
 * Every attempt fails with `worker/unavailable`, letting the runtime retry and
 * escalate through the normal failure path instead of leaving Runs queued.
 *
 * @module @matter/bot-controller/worker-unavailable
 */
import { fail, type BotWorker, type WorkerOutcome, type WorkerRequest } from '@matter/bot'

/** Fails every attempt with `worker/unavailable` when DSH agents are absent. */
export class UnavailableBotWorker implements BotWorker {
  /**
   * Report the missing DSH agent service.
   * @param _request - rejected attempt request.
   * @returns a failed outcome with `worker/unavailable`.
   */
  run(_request: WorkerRequest): Promise<WorkerOutcome> {
    return Promise.resolve(fail({
      code: 'worker/unavailable',
      message: 'DSH agents service is unavailable',
    }))
  }
}
