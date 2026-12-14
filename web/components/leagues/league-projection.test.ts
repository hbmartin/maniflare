import { describe, expect, it } from 'vitest'

import { formatMoney, formatMoneyPrecise } from 'common/util/format'
import { leagueProjection } from './league-projection'

describe('league projections', () => {
  const bronze = (mana_earned: number) => leagueProjection({ division: 1, rank: 1, mana_earned }, 1)

  it('shows how much the top Bronze member still needs', () => {
    expect(bronze(20)).toBe('Earn ' + formatMoney(80) + ' more to qualify for promotion')
    expect(bronze(99.99)).toContain(formatMoneyPrecise(0.01))
  })

  it('uses the actual division change at and above the threshold', () => {
    expect(bronze(100)).toBe('On track for Gold')
    expect(bronze(101)).toBe('On track for Gold')
    expect(leagueProjection({ division: 1, rank: 3, mana_earned: 100 }, 4)).toBe(
      'On track for Silver'
    )
    expect(leagueProjection({ division: 1, rank: 11, mana_earned: 100 }, 11)).toBe(
      'On track to stay in Bronze'
    )
  })
})
