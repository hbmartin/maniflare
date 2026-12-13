import { describe, it, expect } from 'vitest'

import { canTakeLoans } from './loans'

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
    expect(
      canTakeLoans({ isBot: true, bonusEligibility: 'ineligible' } as any)
    ).toBe(false)
  })
})
