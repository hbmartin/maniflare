import { describe, it, expect } from 'vitest'

import { canTakeLoans, nextInstanceMidnightMs } from './loans'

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
})
