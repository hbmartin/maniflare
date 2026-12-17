import { describe, it, expect } from 'vitest'

import { wallClockMsPastMidnight, startOfDayMs } from './streak-snapshot'

const at = (iso: string) => new Date(iso)

describe('startOfDayMs', () => {
  it('lands on LA midnight', () => {
    // 2026-08-30 00:00:02 PDT — the window the widget's rollover alarm fires in.
    const justPastMidnight = at('2026-08-30T07:00:02Z')
    expect(new Date(startOfDayMs(justPastMidnight)).toISOString()).toBe('2026-08-30T07:00:00.000Z')
  })

  it('is idempotent — the start of a day is its own day start', () => {
    const start = startOfDayMs(at('2026-08-30T07:00:02Z'))
    expect(startOfDayMs(new Date(start))).toBe(start)
  })

  it('resolves the same boundary from anywhere inside the day', () => {
    const start = startOfDayMs(at('2026-08-30T07:00:02Z'))
    for (const iso of [
      '2026-08-30T07:00:00Z', // exactly midnight PT
      '2026-08-30T12:00:00Z', // morning PT
      '2026-08-31T06:59:59Z', // one second before the next rollover
    ])
      expect(startOfDayMs(at(iso))).toBe(start)
  })

  it('gives a 23h day at the spring-forward transition', () => {
    // 2026-03-08 is the US DST spring transition; a flat 24h subtraction would
    // land an hour off here.
    const during = at('2026-03-08T20:00:00Z')
    const start = startOfDayMs(during)
    const nextStart = startOfDayMs(new Date(start + 26 * 3600_000))
    expect((nextStart - start) / 3600_000).toBe(23)
  })

  it('gives a 25h day at the fall-back transition', () => {
    const during = at('2026-11-01T20:00:00Z')
    const start = startOfDayMs(during)
    const nextStart = startOfDayMs(new Date(start + 26 * 3600_000))
    expect((nextStart - start) / 3600_000).toBe(25)
  })

  it('the previous day start is reachable from one ms before today', () => {
    // How callers derive "the day that just ended", DST included.
    const start = startOfDayMs(at('2026-11-02T20:00:00Z'))
    const prev = startOfDayMs(new Date(start - 1))
    expect((start - prev) / 3600_000).toBe(25)
  })

  it('starts a day that skips midnight at 1 AM', () => {
    // Chile's clocks go forward at midnight on September 6, 2026: 4 AM UTC
    // is 1 AM, and a millisecond before is still September 5.
    const zone = 'America/Santiago'
    for (const iso of ['2026-09-06T04:00:00Z', '2026-09-06T12:00:00Z', '2026-09-07T02:59:59Z'])
      expect(new Date(startOfDayMs(at(iso), zone)).toISOString()).toBe('2026-09-06T04:00:00.000Z')
    expect(new Date(startOfDayMs(at('2026-09-06T03:59:59Z'), zone)).toISOString()).toBe(
      '2026-09-05T04:00:00.000Z'
    )
    expect(new Date(startOfDayMs(at('2026-09-07T03:00:00Z'), zone)).toISOString()).toBe(
      '2026-09-07T03:00:00.000Z'
    )
  })

  it('starts a day whose midnight comes twice at the first', () => {
    // Cuba's clocks go back from 1 AM to midnight on November 1, 2026:
    // midnight is 4 AM UTC, then 5 AM UTC. The day has one start, whichever
    // hour asks.
    const zone = 'America/Havana'
    for (const iso of [
      '2026-11-01T04:00:00Z',
      '2026-11-01T04:30:00Z',
      '2026-11-01T05:00:00Z', // the second midnight
      '2026-11-01T05:30:00Z',
      '2026-11-02T04:59:59Z',
    ])
      expect(new Date(startOfDayMs(at(iso), zone)).toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(new Date(startOfDayMs(at('2026-11-02T05:00:00Z'), zone)).toISOString()).toBe(
      '2026-11-02T05:00:00.000Z'
    )
  })
})

describe('wallClockMsPastMidnight', () => {
  it('is zero exactly at LA midnight', () => {
    expect(wallClockMsPastMidnight(at('2026-08-30T07:00:00Z'))).toBe(0)
  })

  it('counts wall-clock ms, including sub-second', () => {
    // 07:00:02.250Z is 00:00:02.250 PDT.
    expect(wallClockMsPastMidnight(at('2026-08-30T07:00:02.250Z'))).toBe(2250)
  })
})
