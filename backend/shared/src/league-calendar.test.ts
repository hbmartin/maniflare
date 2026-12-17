import { expect, it } from 'vitest'

import { seasonAt, seasonCalendarDay } from 'common/leagues'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

it.each([
  ['Pacific/Honolulu', '2026-12-01T10:00:00.000Z'],
  ['America/Los_Angeles', '2026-12-01T08:00:00.000Z'],
  ['Europe/London', '2026-12-01T00:00:00.000Z'],
])('uses midnight in %s for a first season', (timezone, expected) => {
  runWithContext({ env: { INSTANCE_TIMEZONE: timezone } as Env, waitUntil: () => {} }, () => {
    const season = seasonAt(Date.parse('2026-12-04T12:00:00Z'))
    expect(new Date(seasonCalendarDay(season)).toISOString()).toBe(expected)
  })
})

it('counts down to the next month’s first, and closes by its second, in the instance', () => {
  runWithContext({ env: { INSTANCE_TIMEZONE: 'Asia/Tokyo' } as Env, waitUntil: () => {} }, () => {
    const season = seasonAt(Date.parse('2026-12-04T12:00:00Z'))
    expect(new Date(seasonCalendarDay(season + 1)).toISOString()).toBe('2026-12-31T15:00:00.000Z')
    expect(new Date(seasonCalendarDay(season + 1, 2)).toISOString()).toBe(
      '2027-01-01T15:00:00.000Z'
    )
  })
})
