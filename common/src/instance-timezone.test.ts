import { describe, it, expect, afterEach } from 'vitest'

import {
  canonicalTimezone,
  DEFAULT_INSTANCE_TIMEZONE,
  instanceDateString,
  instanceTimezone,
  setInstanceTimezoneSource,
} from './instance-timezone'
import { getQuestWeekStart } from './quest'
import { startOfDayMs } from './streak-snapshot'

describe('instance timezone', () => {
  afterEach(() => setInstanceTimezoneSource(() => undefined))

  it('defaults when unset or not a timezone', () => {
    expect(instanceTimezone()).toBe(DEFAULT_INSTANCE_TIMEZONE)
    setInstanceTimezoneSource(() => 'Not/AZone')
    expect(instanceTimezone()).toBe(DEFAULT_INSTANCE_TIMEZONE)
  })

  it('names a timezone canonically, and refuses object keys and long strings', () => {
    expect(canonicalTimezone('Europe/London')).toBe('Europe/London')
    expect(canonicalTimezone('europe/london')).toBe('Europe/London')
    expect(canonicalTimezone('__proto__')).toBeUndefined()
    expect(canonicalTimezone('hasOwnProperty')).toBeUndefined()
    expect(canonicalTimezone('')).toBeUndefined()
    expect(canonicalTimezone('A'.repeat(65))).toBeUndefined()
  })

  it('moves the day boundary with the configured timezone', () => {
    const at = new Date('2026-07-01T02:00:00Z')
    setInstanceTimezoneSource(() => 'Europe/London')
    // 03:00 BST on July 1st: the day began at 23:00 UTC on June 30th.
    expect(new Date(startOfDayMs(at)).toISOString()).toBe('2026-06-30T23:00:00.000Z')
    expect(instanceDateString(at)).toBe('2026-07-01')

    setInstanceTimezoneSource(() => 'Asia/Kolkata')
    // A half-hour offset: 07:30 IST, so midnight was 18:30 UTC the day before.
    expect(new Date(startOfDayMs(at)).toISOString()).toBe('2026-06-30T18:30:00.000Z')

    setInstanceTimezoneSource(() => undefined)
    // 19:00 PDT on June 30th.
    expect(instanceDateString(at)).toBe('2026-06-30')
  })

  it('starts quest weeks on Monday in the configured timezone', () => {
    setInstanceTimezoneSource(() => 'Pacific/Auckland')
    // Monday 2026-07-06 05:00 NZST is Sunday 17:00 UTC.
    const week = getQuestWeekStart(new Date('2026-07-05T17:00:00Z'))
    expect(new Date(week).toISOString()).toBe('2026-07-05T12:00:00.000Z')
  })
})
