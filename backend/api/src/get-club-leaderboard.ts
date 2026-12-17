import { startOfMonthMs } from 'common/club-leaderboard'
import { instanceTimezone } from 'common/instance-timezone'
import { getClubLeaderboard as readClubLeaderboard } from 'shared/club-leaderboard'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// The Club's Leaderboard: every Member, ranked live, with this week's moves.
export const getClubLeaderboard: APIHandler<'club-leaderboard'> = async (props) => {
  const { kind, period, timeZone, topicId } = props
  const now = Date.now()
  const since =
    period === 'month' ? startOfMonthMs(new Date(now), timeZone ?? instanceTimezone()) : null
  return await readClubLeaderboard(createSupabaseDirectClient(), { kind, since, now, topicId })
}
