import type { ClubBadges } from 'common/club-badges'
import { instanceTimezone } from 'common/instance-timezone'
import { getQuestWeekStart } from 'common/quest'
import { addCalendarDays, calendarDay, startOfDay } from 'common/util/dates'
import { getWeekHolders } from 'shared/club-standings'
import { rankedMembersSql } from 'shared/member-money'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

/**
 * The Club's badges of the moment (common/club-badges): the crown for the
 * week's biggest Betting profit, the wooden spoon for its biggest loss, and
 * today's birthdays. The week and the day are the Instance timezone's. The
 * week's figures are the Leaderboard's (shared/club-standings), kept for a
 * minute; birthdays are read each time.
 */
export const getClubBadges: APIHandler<'club-badges'> = async () => {
  const zone = instanceTimezone()
  const now = new Date()
  const pg = createSupabaseDirectClient()
  const [holders, birthdays] = await Promise.all([
    getWeekHolders(pg, getQuestWeekStart(now, zone)),
    pg.manyOrNone<{ id: string; username: string }>(
      `select id, username from users
      where ${rankedMembersSql()} and data ->> '$.birthday' = $1`,
      [monthDay(now, zone)]
    ),
  ])
  return { ...holders, birthdays, dayEndsIn: dayEndsIn(now.getTime(), zone) } satisfies ClubBadges
}

/** How long the day of `time` in `timeZone` has left, in ms. */
export function dayEndsIn(time: number, timeZone: string) {
  const tomorrow = addCalendarDays(calendarDay(time, timeZone), 1)
  const end = tomorrow === undefined ? undefined : startOfDay(tomorrow, timeZone)
  return end === undefined ? 0 : end - time
}

/** MM-DD of `date` in `timeZone`. */
export function monthDay(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${part('month')}-${part('day')}`
}
