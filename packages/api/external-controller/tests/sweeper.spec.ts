import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OVERDUE_SWEEP_MS, startOverdueSweeper } from '../src/sweeper.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('overdue sweeper', () => {
  it('sweeps on the default interval with Date.now and stops on disposal', () => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000)
    const sweeps: number[] = []
    const stop = startOverdueSweeper({
      receipts: {
        sweepOverdue: (now?: number) => {
          sweeps.push(now ?? -1)
          return []
        },
      },
    })
    expect(DEFAULT_OVERDUE_SWEEP_MS).toBe(1000)
    expect(sweeps).toEqual([])
    vi.advanceTimersByTime(DEFAULT_OVERDUE_SWEEP_MS)
    expect(sweeps).toEqual([6_000])
    vi.advanceTimersByTime(DEFAULT_OVERDUE_SWEEP_MS)
    expect(sweeps).toEqual([6_000, 7_000])
    stop()
    vi.advanceTimersByTime(DEFAULT_OVERDUE_SWEEP_MS * 3)
    expect(sweeps).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the configured interval and clock and reports sweep errors', () => {
    vi.useFakeTimers()
    const errors: unknown[] = []
    const clock = { value: 200 }
    const stop = startOverdueSweeper({
      receipts: {
        sweepOverdue(now?: number) {
          throw new Error(`sweep at ${String(now)}`)
        },
      },
      intervalMs: 25,
      now: () => clock.value,
      onError: error => { errors.push(error) },
    })
    vi.advanceTimersByTime(25)
    expect(errors).toHaveLength(1)
    expect(String(errors[0])).toBe('Error: sweep at 200')
    clock.value = 300
    vi.advanceTimersByTime(25)
    expect(errors).toHaveLength(2)
    expect(String(errors[1])).toBe('Error: sweep at 300')
    stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ignores sweep failures when no error handler is configured', () => {
    vi.useFakeTimers()
    const stop = startOverdueSweeper({
      receipts: {
        sweepOverdue: () => {
          throw new Error('ignored')
        },
      },
      intervalMs: 10,
    })
    expect(() => { vi.advanceTimersByTime(30) }).not.toThrow()
    stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
