import { describe, it, expect } from 'vitest'

import { hasFullBonusAccess, isBonusBlocked } from './user'

describe('hasFullBonusAccess', () => {
  it('true for an account in good standing', () => {
    expect(hasFullBonusAccess({})).toBe(true)
    expect(isBonusBlocked({})).toBe(false)
  })
  it('false for ineligible (bonus-blocked by super-ban)', () => {
    expect(hasFullBonusAccess({ bonusEligibility: 'ineligible' })).toBe(false)
    expect(isBonusBlocked({ bonusEligibility: 'ineligible' })).toBe(true)
  })
})
