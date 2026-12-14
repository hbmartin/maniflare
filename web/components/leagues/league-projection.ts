import {
  BRONZE_PROMOTION_MIN_MANA,
  DIVISION_NAMES,
  getDivisionChange,
  type league_user_info,
} from 'common/leagues'
import { formatMoney, formatMoneyPrecise } from 'common/util/format'

// Project the member’s current score, not a guaranteed season result.
// Final placement depends on the last published standings at season end.
export function leagueProjection(
  row: Pick<league_user_info, 'division' | 'rank' | 'mana_earned'>,
  cohortSize: number
) {
  const { division, rank, mana_earned: earned } = row
  if (division === 1 && earned < BRONZE_PROMOTION_MIN_MANA) {
    const gap = BRONZE_PROMOTION_MIN_MANA - earned
    const amount = Number.isInteger(gap) ? formatMoney(gap) : formatMoneyPrecise(gap)
    return `Earn ${amount} more to qualify for promotion`
  }
  const change = getDivisionChange(division, rank, earned, cohortSize)
  if (change > 0 && earned <= 0) return 'Earn positive mana to qualify for promotion'
  const destination = DIVISION_NAMES[division + change]
  return change === 0 ? `On track to stay in ${destination}` : `On track for ${destination}`
}
