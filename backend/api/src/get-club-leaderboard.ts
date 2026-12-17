import { startOfMonthMs, startOfNamedMonthMs } from 'common/club-leaderboard'
import { instanceTimezone } from 'common/instance-timezone'
import { rankClubMembers } from 'shared/club-leaderboard'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, type APIHandler } from './helpers/endpoint'

// The Club's Leaderboard: every Member, ranked live, with this week's moves.
export const getClubLeaderboard: APIHandler<'club-leaderboard'> = async (props) => {
  const { kind, period, month, timeZone, topicId } = props
  const now = Date.now()
  const zone = timeZone ?? instanceTimezone()
  const since =
    period !== 'month'
      ? null
      : month
        ? startOfNamedMonthMs(month, zone)
        : startOfMonthMs(new Date(now), zone)
  if (since !== null && since > now) throw new APIError(400, 'That month hasn’t begun')
  return await rankClubMembers(createSupabaseDirectClient(), { kind, since, now, topicId })
}
