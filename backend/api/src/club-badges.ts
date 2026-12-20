import type { ClubBadges } from 'common/club-badges'
import { instanceTimezone } from 'common/instance-timezone'
import { getQuestWeekStart } from 'common/quest'
import { getRankedMembersMoney, rankedMembersSql } from 'shared/member-money'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

/**
 * The Club's badges of the moment (common/club-badges): the crown for the
 * week's biggest Betting profit, the wooden spoon for its biggest loss, and
 * today's birthdays. The week and the day are the Instance timezone's.
 */
export const getClubBadges: APIHandler<'club-badges'> = async () => {
  const zone = instanceTimezone()
  const now = new Date()
  const pg = createSupabaseDirectClient()
  const [money, atWeek, birthdays, names] = await Promise.all([
    getRankedMembersMoney(pg),
    // Each ranked Member's Betting profit as the week began: their last
    // snapshot at or before its start.
    pg.manyOrNone<{ user_id: string; profit: number }>(
      `select h.user_id, h.balance + h.investment_value - h.total_deposits as profit
      from user_portfolio_history h
      join users on users.id = h.user_id
      where ${rankedMembersSql()}
        and h.ts = (
          select max(ts) from user_portfolio_history
          where user_id = h.user_id and ts <= $1
        )`,
      [getQuestWeekStart(now, zone)]
    ),
    pg.manyOrNone<{ id: string; username: string }>(
      `select id, username from users
      where ${rankedMembersSql()} and data ->> '$.birthday' = $1`,
      [monthDay(now, zone)]
    ),
    pg.manyOrNone<{ id: string; username: string }>(
      `select id, username from users where ${rankedMembersSql()}`
    ),
  ])
  const start = new Map(atWeek.map((row) => [row.user_id, row.profit]))
  const usernames = new Map(names.map((row) => [row.id, row.username]))
  const week = Object.entries(money)
    .map(([id, m]) => ({
      id,
      username: usernames.get(id) ?? '',
      profit: Math.round(m.bettingProfit - (start.get(id) ?? 0)),
    }))
    .sort((a, b) => b.profit - a.profit || a.id.localeCompare(b.id))
  const top = week[0]
  const bottom = week[week.length - 1]
  return {
    crown: top && top.profit > 0 ? top : undefined,
    spoon: bottom && bottom.profit < 0 && bottom.id !== top?.id ? bottom : undefined,
    birthdays,
  } satisfies ClubBadges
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
