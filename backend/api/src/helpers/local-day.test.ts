import { describe, expect, it, vi } from 'vitest'

import { dateTimeFormat } from 'common/util/intl'
import { format } from 'shared/db/format'
import { emptySqlite } from 'shared/test/d1'
import { localDaySql, offsetSegments, supportedTimeZone } from './local-day'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (iso: string) => Date.parse(iso)

describe('offsetSegments', () => {
  const year = [at('2026-01-01T00:00:00Z'), at('2027-01-01T00:00:00Z')] as const

  it('finds each daylight saving change to the millisecond', () => {
    expect(offsetSegments('America/Los_Angeles', ...year)).toEqual([
      { start: year[0], offset: -8 * HOUR },
      { start: at('2026-03-08T10:00:00Z'), offset: -7 * HOUR },
      { start: at('2026-11-01T09:00:00Z'), offset: -8 * HOUR },
    ])
  })

  it('keeps one segment for a zone without daylight saving', () => {
    expect(offsetSegments('Asia/Kolkata', ...year)).toEqual([
      { start: year[0], offset: 5.5 * HOUR },
    ])
    expect(offsetSegments('UTC', ...year)).toEqual([{ start: year[0], offset: 0 }])
  })

  it('covers only the start when the range is empty', () => {
    expect(offsetSegments('America/Los_Angeles', year[1], year[0])).toEqual([
      { start: year[1], offset: -8 * HOUR },
    ])
  })

  it('reuses complete UTC months when the range changes', () => {
    const zone = 'Europe/Berlin'
    const from = at('2021-01-31T12:00:00Z')
    const to = at('2026-12-01T00:00:00Z')
    const formats = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    try {
      const first = offsetSegments(zone, from, to)
      expect(formats.mock.calls.length).toBeGreaterThan(1800)
      formats.mockClear()

      const later = offsetSegments(zone, from + HOUR, to + HOUR)
      expect(later).toEqual([{ ...first[0], start: from + HOUR }, ...first.slice(1)])
      expect(formats.mock.calls.length).toBeLessThanOrEqual(4)
    } finally {
      formats.mockRestore()
    }
  })
})

it('falls back to UTC for a zone this runtime does not know', () => {
  expect(supportedTimeZone('America/Los_Angeles')).toBe('America/Los_Angeles')
  expect(supportedTimeZone('Etc/UTC')).toBe('UTC')
  expect(supportedTimeZone('Not/A_Zone')).toBe('UTC')
})

describe('localDaySql', () => {
  // Zones with an hour, half-hour and 45-minute offset, half-hour daylight
  // saving (Lord Howe) and changes at local midnight (Santiago).
  const zones = [
    'America/Los_Angeles',
    'America/Santiago',
    'Australia/Lord_Howe',
    'Pacific/Chatham',
    'Asia/Kolkata',
    'UTC',
  ]
  const from = at('2025-06-01T00:00:00Z')
  const to = at('2027-06-01T00:00:00Z')

  it('agrees with Intl on the local calendar day', () => {
    const db = emptySqlite()
    db.exec('create table times (time integer not null)')
    for (const timeZone of zones) {
      const segments = offsetSegments(timeZone, from, to)
      // Each hour around each change, either side of it, and a spread of
      // times in between.
      const times = segments.flatMap(({ start }) =>
        Array.from({ length: 53 }, (_, i) => start + (i - 26) * HOUR).flatMap((t) => [t - 1, t])
      )
      for (let t = from; t < to; t += 7 * DAY + 4_321_987) times.push(t)

      db.exec('delete from times')
      db.exec(format('insert into times select value from json_each($(times))', { times }))
      const day = localDaySql('time', segments)
      const rows = db.prepare(format(`select time, ${day.sql} as day from times`, day.params)).all()
      expect(rows).toHaveLength(times.length)

      const date = dateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
      const mismatches = rows.filter(
        ({ time, day }) => Date.parse(date.format(time as number)) / DAY !== day
      )
      expect({ timeZone, mismatches }).toEqual({ timeZone, mismatches: [] })
    }
  })
})
