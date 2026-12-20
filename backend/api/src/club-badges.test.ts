import { describe, expect, it } from 'vitest'

import { dayEndsIn } from './club-badges'

const HOUR = 3_600_000

describe('dayEndsIn', () => {
  it('runs to the next midnight in the Instance timezone', () => {
    // 2026-12-20 23:30 in Los Angeles.
    const lateEvening = Date.UTC(2026, 11, 21, 7, 30)
    expect(dayEndsIn(lateEvening, 'America/Los_Angeles')).toBe(HOUR / 2)
    expect(dayEndsIn(lateEvening, 'UTC')).toBe(16.5 * HOUR)
  })

  it('counts a day that daylight saving lengthens', () => {
    // 2026-11-01 in Los Angeles has 25 hours.
    const start = Date.UTC(2026, 10, 1, 7)
    expect(dayEndsIn(start, 'America/Los_Angeles')).toBe(25 * HOUR)
  })
})
