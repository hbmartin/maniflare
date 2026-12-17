import { afterEach, describe, it, expect } from 'vitest'

import { setInstanceTimezoneSource } from './instance-timezone'
import {
  canClaimDailyFreeLoan,
  canTakeLoans,
  getInstanceMidnight,
  nextInstanceMidnightMs,
} from './loans'

const SANTIAGO = 'America/Santiago'
const HAVANA = 'America/Havana'

describe('canTakeLoans', () => {
  it('allows users in good standing', () => {
    expect(canTakeLoans({})).toBe(true)
  })

  // 'ineligible' is written by superBanUserCore alongside permanent bans.
  // Allowing it would hand loans back to superbanned accounts.
  it('blocks explicitly-ineligible (superbanned) accounts', () => {
    expect(canTakeLoans({ bonusEligibility: 'ineligible' })).toBe(false)
  })

  it('ignores bot status', () => {
    expect(canTakeLoans({ isBot: true } as any)).toBe(true)
    expect(canTakeLoans({ isBot: true, bonusEligibility: 'ineligible' } as any)).toBe(false)
  })
})

describe('nextInstanceMidnightMs', () => {
  it('finds the next midnight in the instance timezone, not the reader’s', () => {
    // 11 PM in Los Angeles is already the next day in UTC.
    const now = new Date('2026-12-17T07:00:00Z')
    expect(nextInstanceMidnightMs(now, 'America/Los_Angeles')).toBe(
      Date.parse('2026-12-17T08:00:00Z')
    )
    expect(nextInstanceMidnightMs(now, 'UTC')).toBe(Date.parse('2026-12-18T00:00:00Z'))
  })

  it('steps over a 23 or 25 hour day', () => {
    // Clocks in Los Angeles go back an hour on November 1, 2026.
    expect(nextInstanceMidnightMs(new Date('2026-11-01T07:30:00Z'), 'America/Los_Angeles')).toBe(
      Date.parse('2026-11-02T08:00:00Z')
    )
    // And forward on March 8, 2026.
    expect(nextInstanceMidnightMs(new Date('2026-03-08T08:30:00Z'), 'America/Los_Angeles')).toBe(
      Date.parse('2026-03-09T07:00:00Z')
    )
  })

  it('finds a day that skips midnight at 1 AM', () => {
    // Chile's clocks go forward at midnight on September 6, 2026: the day
    // begins at 1 AM, 4 AM UTC.
    expect(nextInstanceMidnightMs(new Date('2026-09-05T15:00:00Z'), SANTIAGO)).toBe(
      Date.parse('2026-09-06T04:00:00Z')
    )
    expect(nextInstanceMidnightMs(new Date('2026-09-06T04:30:00Z'), SANTIAGO)).toBe(
      Date.parse('2026-09-07T03:00:00Z')
    )
  })

  it('finds a day whose midnight comes twice at the first', () => {
    // Cuba's clocks go back from 1 AM to midnight on November 1, 2026.
    expect(nextInstanceMidnightMs(new Date('2026-10-31T20:00:00Z'), HAVANA)).toBe(
      Date.parse('2026-11-01T04:00:00Z')
    )
    // 12:30 AM the second time: the next day is still November 2.
    expect(nextInstanceMidnightMs(new Date('2026-11-01T05:30:00Z'), HAVANA)).toBe(
      Date.parse('2026-11-02T05:00:00Z')
    )
  })
})

describe('the daily free loan', () => {
  afterEach(() => setInstanceTimezoneSource(() => undefined))

  it('can be claimed again once the next day starts, at 1 AM where midnight is skipped', () => {
    setInstanceTimezoneSource(() => SANTIAGO)
    // 11:30 PM on September 5.
    const claimed = Date.parse('2026-09-06T03:30:00Z')
    expect(canClaimDailyFreeLoan(claimed, new Date('2026-09-06T03:59:59Z'))).toBe(false)
    expect(canClaimDailyFreeLoan(claimed, new Date('2026-09-06T04:00:00Z'))).toBe(true)
    expect(getInstanceMidnight(new Date('2026-09-06T12:00:00Z')).toISOString()).toBe(
      '2026-09-06T04:00:00.000Z'
    )
  })

  it('is claimed once on a day whose midnight comes twice', () => {
    setInstanceTimezoneSource(() => HAVANA)
    // 12:30 AM the first time; the day began at 4 AM UTC.
    const claimed = Date.parse('2026-11-01T04:30:00Z')
    for (const at of ['2026-11-01T05:00:00Z', '2026-11-01T05:30:00Z', '2026-11-02T04:59:59Z']) {
      expect(getInstanceMidnight(new Date(at)).toISOString()).toBe('2026-11-01T04:00:00.000Z')
      expect(canClaimDailyFreeLoan(claimed, new Date(at))).toBe(false)
    }
    expect(canClaimDailyFreeLoan(claimed, new Date('2026-11-02T05:00:00Z'))).toBe(true)
  })
})
