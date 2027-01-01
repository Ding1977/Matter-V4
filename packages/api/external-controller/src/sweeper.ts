/**
 * Periodic overdue-task sweeper.
 *
 * The sweeper runs `ReceiptService.sweepOverdue` on an unref'ed interval so the
 * timer never keeps the process alive on its own. Errors thrown by a sweep are
 * handed to `onError` instead of escaping the timer callback; disposal clears
 * the interval.
 *
 * @module @matter/external-controller/sweeper
 */
import type { ReceiptService } from '@matter/external'

/** Default sweep interval in milliseconds. */
export const DEFAULT_OVERDUE_SWEEP_MS = 1000

/** Options for {@link startOverdueSweeper}. */
export interface OverdueSweeperOptions {
  /** Receipt service whose overdue sweep runs on each tick. */
  readonly receipts: Pick<ReceiptService, 'sweepOverdue'>
  /** Sweep interval in milliseconds; defaults to {@link DEFAULT_OVERDUE_SWEEP_MS}. */
  readonly intervalMs?: number
  /** Clock passed to `sweepOverdue` on each tick; defaults to `Date.now`. */
  readonly now?: () => number
  /** Receives errors thrown by a sweep; the timer keeps running. */
  readonly onError?: (error: unknown) => void
}

/**
 * Start the overdue sweeper interval.
 * @param options - receipt service, interval, clock, and error handler.
 * @returns disposer that clears the interval.
 */
export function startOverdueSweeper(options: OverdueSweeperOptions): () => void {
  const intervalMs = options.intervalMs ?? DEFAULT_OVERDUE_SWEEP_MS
  const now = options.now ?? Date.now
  const timer = setInterval(() => {
    try {
      options.receipts.sweepOverdue(now())
    } catch (error) {
      options.onError?.(error)
    }
  }, intervalMs)
  timer.unref()
  return () => {
    clearInterval(timer)
  }
}
