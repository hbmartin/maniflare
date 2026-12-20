import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createActivityRefresher } from './activity-refresher'

const SETTLE_MS = 1500

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setup(readMs = 300) {
  const reads: { at: number; params: string }[] = []
  const applied: string[] = []
  const refresher = createActivityRefresher<string, string>({
    read: (params) => {
      reads.push({ at: Date.now(), params })
      return new Promise((resolve) => setTimeout(() => resolve(params), readMs))
    },
    apply: (data) => applied.push(data),
    onError: () => {},
    settleMs: SETTLE_MS,
  })
  return { refresher, reads, applied }
}

describe('createActivityRefresher', () => {
  it('keeps reading through steady activity', async () => {
    const { refresher, reads, applied } = setup()
    refresher.now('a')
    await vi.advanceTimersByTimeAsync(1000)
    const start = Date.now()
    // A comment a second, for 12 seconds.
    for (let i = 0; i < 12; i++) {
      refresher.move()
      await vi.advanceTimersByTimeAsync(1000)
    }
    const during = reads.filter((r) => r.at >= start && r.at < start + 12_000)
    expect(during.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < during.length; i++)
      expect(during[i].at - during[i - 1].at).toBeLessThanOrEqual(2 * SETTLE_MS + 300)
    await vi.advanceTimersByTimeAsync(5000)
    expect(applied.length).toBe(reads.length)
  })

  it('doesn’t drop a read in flight for a move, and reads once more after it', async () => {
    const { refresher, reads, applied } = setup(1000)
    refresher.now('a')
    await vi.advanceTimersByTimeAsync(200)
    refresher.move()
    refresher.move()
    await vi.advanceTimersByTimeAsync(800)
    expect(applied).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 1000)
    expect(reads.length).toBe(2)
    expect(applied).toEqual(['a', 'a'])
  })

  it('reads at once for new params and drops the older answer', async () => {
    const { refresher, reads, applied } = setup(1000)
    refresher.now('a')
    await vi.advanceTimersByTimeAsync(200)
    refresher.now('b')
    await vi.advanceTimersByTimeAsync(2000)
    expect(reads.map((r) => r.params)).toEqual(['a', 'b'])
    expect(applied).toEqual(['b'])
  })

  it('reads nothing while paused', async () => {
    const { refresher, reads, applied } = setup()
    refresher.now('a')
    refresher.pause()
    refresher.move()
    await vi.advanceTimersByTimeAsync(5000)
    expect(reads.length).toBe(1)
    expect(applied).toEqual([])
  })
})
