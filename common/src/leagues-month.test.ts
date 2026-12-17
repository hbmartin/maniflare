import { afterEach, describe, expect, it } from 'vitest'

import { setInstanceTimezoneSource } from './instance-timezone'
import { getSeasonMonth, seasonAt, seasonCalendarDay } from './leagues'
import { dateTimeFormat } from './util/intl'

// The season's month is server-rendered on the Leagues page, so it must not
// depend on the timezone or locale it is rendered in.
describe('getSeasonMonth', () => {
  afterEach(() => setInstanceTimezoneSource(() => undefined))

  it('counts months from May 2023', () => {
    expect(getSeasonMonth(1)).toBe('May')
    expect(getSeasonMonth(8)).toBe('December')
    expect(getSeasonMonth(9)).toBe('January')
    expect(getSeasonMonth(44)).toBe('December')
  })

  it('names the month of the season a date falls in', () => {
    const season = seasonAt(Date.parse('2026-12-16T12:00:00Z'))
    expect(getSeasonMonth(season)).toBe('December')
  })

  it('names the month the season runs in, where season 1 began in April', () => {
    // LEAGUES_START was still April 30 in Honolulu.
    setInstanceTimezoneSource(() => 'Pacific/Honolulu')
    expect(getSeasonMonth(1)).toBe('April')
    const season = seasonAt(Date.parse('2026-12-16T12:00:00Z'))
    expect(getSeasonMonth(season)).toBe('December')
    const honoluluMonth = dateTimeFormat('en-US', { month: 'long', timeZone: 'Pacific/Honolulu' })
    expect(honoluluMonth.format(seasonCalendarDay(season))).toBe('December')
  })
})
