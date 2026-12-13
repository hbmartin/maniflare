import { describe, it, expect } from 'vitest'

import { MINUTE_MS } from 'common/util/time'
import { isDue, keepsWallClock } from './due'
import { JOB_NAMES, JOBS } from './catalog'

// Which firings of the minute-by-minute cron trigger start a job, including
// across the two DST changes.

const LA = 'America/Los_Angeles'

const firings = (pattern: string, fromIso: string, toIso: string, tz = LA) => {
  const due: string[] = []
  for (let t = Date.parse(fromIso); t <= Date.parse(toIso); t += MINUTE_MS)
    if (isDue(pattern, t, tz)) due.push(new Date(t).toISOString())
  return due
}

describe('keepsWallClock', () => {
  it('is true for patterns that name an hour, day, month or weekday', () => {
    expect(keepsWallClock('0 30 2 * * *')).toBe(true)
    expect(keepsWallClock('0 0 0 * * 1')).toBe(true)
    expect(keepsWallClock('0 */15 * * * *')).toBe(false)
    expect(keepsWallClock('30 * * * * *')).toBe(false)
  })
})

describe('isDue', () => {
  it('fires a daily job once on the day clocks fall back', () => {
    // 01:30 happens twice on 2026-11-01 in Los Angeles.
    expect(
      firings('0 30 1 * * *', '2026-11-01T07:00:00Z', '2026-11-01T11:00:00Z')
    ).toEqual(['2026-11-01T08:30:00.000Z'])
  })

  it('fires a daily job once, an hour late, on the day clocks spring forward', () => {
    // 02:30 doesn't happen on 2026-03-08; it runs at 03:30 PDT.
    expect(
      firings('0 30 2 * * *', '2026-03-08T08:00:00Z', '2026-03-08T12:00:00Z')
    ).toEqual(['2026-03-08T10:30:00.000Z'])
  })

  it('keeps interval jobs on UTC, so they run through the repeated hour', () => {
    const due = firings(
      '0 */15 * * * *',
      '2026-11-01T08:00:00Z',
      '2026-11-01T10:59:00Z'
    )
    expect(due).toHaveLength(12)
    expect(due).toContain('2026-11-01T09:15:00.000Z')
  })

  it('fires a job with a seconds offset in the minute that ends after it', () => {
    expect(
      firings('30 * * * * *', '2026-12-03T10:00:00Z', '2026-12-03T10:02:00Z')
    ).toHaveLength(3)
  })

  it('keeps the configured timezone', () => {
    // Midnight in London in summer is 23:00 UTC.
    expect(
      firings(
        '0 0 0 * * *',
        '2026-07-01T20:00:00Z',
        '2026-07-02T02:00:00Z',
        'Europe/London'
      )
    ).toEqual(['2026-07-01T23:00:00.000Z'])
  })

  it('starts weekly quests on Monday only', () => {
    expect(
      firings('0 0 0 * * 1', '2026-11-29T00:00:00Z', '2026-12-08T00:00:00Z')
    ).toEqual(['2026-11-30T08:00:00.000Z', '2026-12-07T08:00:00.000Z'])
  })

  it('parses every schedule in the catalog', () => {
    for (const name of JOB_NAMES)
      expect(() => isDue(JOBS[name].schedule, Date.now(), LA)).not.toThrow()
  })
})
