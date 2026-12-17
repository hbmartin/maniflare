import { describe, expect, it } from 'vitest'

import {
  dayBounds,
  formatDate,
  formatDateAndTime,
  formatDeadline,
  formatFullDateTime,
  formatPast,
  formatSpan,
  isCalendarDay,
  msUntilChange,
  startOfDay,
} from './dates'

const LA = 'America/Los_Angeles'
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
// Dec 16, 2026, 10:00 AM in Los Angeles.
const now = Date.UTC(2026, 11, 16, 18, 0, 0)

describe('formatPast', () => {
  it('is relative under 7 days, with seconds only under a minute', () => {
    expect(formatPast(now, now, LA)).toBe('just now')
    expect(formatPast(now - 45 * SECOND, now, LA)).toBe('45s ago')
    expect(formatPast(now - 5 * MINUTE, now, LA)).toBe('5m ago')
    expect(formatPast(now - 2 * HOUR - 59 * MINUTE, now, LA)).toBe('2h ago')
    expect(formatPast(now - DAY, now, LA)).toBe('1 day ago')
    expect(formatPast(now - 6 * DAY, now, LA)).toBe('6 days ago')
  })

  it('reads a time a clock skew ahead as just now, and one well ahead as its date', () => {
    expect(formatPast(now + 30 * SECOND, now, LA)).toBe('just now')
    expect(formatPast(now + 2 * DAY, now, LA)).not.toBe('just now')
    expect(formatPast(now + 2 * DAY, now, LA)).toBe(formatDate(now + 2 * DAY, now, LA))
  })

  it('then gives the date, with the year only when it differs', () => {
    expect(formatPast(now - 7 * DAY, now, LA)).toBe('Dec 9')
    expect(formatPast(Date.UTC(2025, 5, 1, 19), now, LA)).toBe('Jun 1, 2025')
  })
})

describe('formatDeadline', () => {
  it('is relative under 30 days', () => {
    expect(formatDeadline(now + 30 * SECOND, now, LA)).toBe('in 30s')
    expect(formatDeadline(now + 9 * DAY + HOUR, now, LA)).toBe('in 9 days')
  })

  it('gives the date further out, and once it has passed', () => {
    expect(formatDeadline(now + 40 * DAY, now, LA)).toBe('Jan 25, 2027')
    expect(formatDeadline(now - 2 * DAY, now, LA)).toBe('Dec 14')
  })
})

describe('dates in a timezone', () => {
  // 7:30 AM UTC on Dec 25 is still Dec 24 in Los Angeles.
  const christmasMorningUtc = Date.UTC(2026, 11, 25, 7, 30)

  it('uses the timezone it is given', () => {
    expect(formatDate(christmasMorningUtc, now, LA)).toBe('Dec 24')
    expect(formatDate(christmasMorningUtc, now, 'Europe/London')).toBe('Dec 25')
  })

  it('writes the exact time and the full time', () => {
    expect(formatDateAndTime(christmasMorningUtc, now, LA)).toBe('Dec 24, 11:30 PM')
    expect(formatFullDateTime(christmasMorningUtc, LA)).toBe('Dec 24, 2026, 11:30 PM PST')
  })
})

describe('isCalendarDay', () => {
  it('takes only dates on the calendar', () => {
    for (const date of ['2026-02-31', '2026-13-01', '2026-00-10', '2026-04-31', '2025-02-29'])
      expect(isCalendarDay(date)).toBe(false)
    expect(isCalendarDay('Dec 16')).toBe(false)
    expect(isCalendarDay('2028-02-29')).toBe(true)
  })
})

describe('startOfDay', () => {
  it('finds midnight in the timezone', () => {
    expect(startOfDay('2026-12-16', 'UTC')).toBe(Date.UTC(2026, 11, 16))
    // Pacific standard time is 8 hours behind UTC.
    expect(startOfDay('2026-12-16', LA)).toBe(Date.UTC(2026, 11, 16, 8))
    expect(startOfDay('2026-07-01', LA)).toBe(Date.UTC(2026, 6, 1, 7))
    expect(startOfDay('2026-12-16', 'Asia/Kolkata')).toBe(Date.UTC(2026, 11, 15, 18, 30))
  })

  it('takes the clock change into account', () => {
    // Clocks in Los Angeles go forward at 2 AM on March 8, 2026.
    expect(startOfDay('2026-03-08', LA)).toBe(Date.UTC(2026, 2, 8, 8))
    expect(startOfDay('2026-03-09', LA)).toBe(Date.UTC(2026, 2, 9, 7))
  })

  it('starts a day that skips midnight at its first real instant', () => {
    // Chile's clocks go forward at midnight on September 6, 2026: the day
    // begins at 1 AM (4 AM UTC), and 3 AM UTC is still 11 PM on the 5th.
    expect(startOfDay('2026-09-06', 'America/Santiago')).toBe(Date.UTC(2026, 8, 6, 4))
    expect(startOfDay('2026-09-07', 'America/Santiago')).toBe(Date.UTC(2026, 8, 7, 3))
  })

  it('starts a day whose midnight comes twice at the first', () => {
    // Cuba's clocks go back from 1 AM to midnight on November 1, 2026: the
    // first midnight is 4 AM UTC, the second 5 AM UTC.
    expect(startOfDay('2026-11-01', 'America/Havana')).toBe(Date.UTC(2026, 10, 1, 4))
    expect(startOfDay('2026-11-02', 'America/Havana')).toBe(Date.UTC(2026, 10, 2, 5))
  })

  it('refuses what is not a date', () => {
    expect(startOfDay('Dec 16', 'UTC')).toBeUndefined()
    expect(startOfDay('2026-02-31', 'UTC')).toBeUndefined()
  })
})

describe('dayBounds', () => {
  it('runs from the first day’s start to the start of the day after the last', () => {
    expect(dayBounds('2026-12-01', '2026-12-02', 'UTC')).toEqual({
      start: Date.UTC(2026, 11, 1),
      end: Date.UTC(2026, 11, 3),
    })
    // The last day of a year ends at the next year.
    expect(dayBounds(undefined, '2026-12-31', 'UTC').end).toBe(Date.UTC(2027, 0, 1))
  })

  it('keeps a 23 or 25 hour day whole', () => {
    expect(dayBounds('2026-03-08', '2026-03-08', LA)).toEqual({
      start: Date.UTC(2026, 2, 8, 8),
      end: Date.UTC(2026, 2, 9, 7),
    })
    expect(dayBounds('2026-11-01', '2026-11-01', 'America/Havana')).toEqual({
      start: Date.UTC(2026, 10, 1, 4),
      end: Date.UTC(2026, 10, 2, 5),
    })
    expect(dayBounds('2026-09-06', '2026-09-06', 'America/Santiago')).toEqual({
      start: Date.UTC(2026, 8, 6, 4),
      end: Date.UTC(2026, 8, 7, 3),
    })
  })

  it('leaves open an end that is missing or not a date', () => {
    expect(dayBounds('', '', LA)).toEqual({ start: undefined, end: undefined })
    expect(dayBounds('2026-12-01', '2026-02-31', 'UTC')).toEqual({
      start: Date.UTC(2026, 11, 1),
      end: undefined,
    })
  })
})

describe('formatSpan', () => {
  it('never goes negative', () => {
    expect(formatSpan(-5 * SECOND)).toBe('0s')
  })
})

describe('msUntilChange', () => {
  it('waits for the next change in a past time', () => {
    expect(msUntilChange('past', now - 45_500, now)).toBe(500)
    expect(msUntilChange('past', now - 5 * MINUTE - 30 * SECOND, now)).toBe(30 * SECOND)
    expect(msUntilChange('past', now - 6 * DAY - 12 * HOUR, now)).toBe(12 * HOUR)
    expect(msUntilChange('past', now - 8 * DAY, now)).toBeUndefined()
  })

  it('waits for a deadline to count down', () => {
    expect(msUntilChange('deadline', now + 30_250, now)).toBe(251)
    expect(msUntilChange('deadline', now + 5 * MINUTE + 30 * SECOND, now)).toBe(30 * SECOND + 1)
    expect(msUntilChange('deadline', now + 40 * DAY, now)).toBe(DAY)
    expect(msUntilChange('deadline', now - SECOND, now)).toBeUndefined()
  })

  it('waits at most a day for a time ahead of the clock', () => {
    expect(msUntilChange('past', now + 2 * SECOND, now)).toBe(3 * SECOND)
    expect(msUntilChange('past', now + 9 * DAY, now)).toBe(DAY)
  })

  it('matches the text it gives', () => {
    for (const time of [now - 59_999, now - HOUR + 1, now + 61_000, now + 2 * DAY + 5]) {
      const format = time < now ? 'past' : 'deadline'
      const wait = msUntilChange(format, time, now) ?? 0
      const fmt = format === 'past' ? formatPast : formatDeadline
      expect(fmt(time, now + wait - 1, LA)).toBe(fmt(time, now, LA))
      expect(fmt(time, now + wait, LA)).not.toBe(fmt(time, now, LA))
    }
  })
})
