import { HISTORY_DAYS, type HomeSummary } from 'common/home'
import { instanceTimezone, isValidTimezone } from 'common/instance-timezone'
import {
  DEFAULT_INVITATION_SETTINGS,
  type InvitationPolicy,
  inviteModeFor,
} from 'common/invitation'
import { getQuestWeekStart } from 'common/quest'
import { startOfDayMs } from 'common/streak-snapshot'
import { type BanType, getBanTypesForAction } from 'common/ban-utils'
import { addCalendarDays, calendarDay, startOfDay } from 'common/util/dates'
import { getNetWorthStandings } from 'shared/club-standings'
import { getMembersMoney } from 'shared/member-money'
import { NOW_MS } from 'shared/db/sql'
import { WAITING_HOLDER_CONDITION } from 'shared/supabase/contracts'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// Home above the Markets list (decision Q22).

// The last to close of the caller's own Markets that wait for them to resolve
// it, with how many Members hold shares in it. What canBeResolved allows: not
// a poll, bounty or stock.
const toResolveSql = (now: string) => `select c.slug, c.question,
    c.data ->> '$.creatorUsername' as creator_username,
    (
      select count(distinct m.user_id) from user_contract_metrics m
      left join answers a on a.id = m.answer_id
      where m.contract_id = c.id and ${WAITING_HOLDER_CONDITION}
    ) as waiting
  from contracts c
  where c.creator_id = $1 and c.resolution_time is null and c.deleted = 0
    and c.close_time <= ${now} and c.mechanism != 'none' and c.outcome_type != 'STONK'
  order by c.close_time desc
  limit 1`

/**
 * Your line (Net worth, and Betting profit today and this week, in the
 * caller's timezone, with their streak), the Get started checklist and the
 * Market the greeting asks them to resolve.
 */
export const getHomeSummary: APIHandler<'home-summary'> = async ({ timeZone }, auth) => {
  const zone = isValidTimezone(timeZone) ? timeZone : instanceTimezone()
  const now = new Date()
  const dayStart = startOfDayMs(now, zone)
  const weekStart = getQuestWeekStart(now, zone)
  // The snapshot that stood when a period began: snapshots are written only
  // on change, so it's the last one at or before the start.
  const profitAt = (param: string) =>
    `select balance + investment_value - total_deposits as profit
    from user_portfolio_history
    where user_id = $1 and ts <= ${param}
    order by ts desc
    limit 1`
  const exists = (sql: string) => `select exists (${sql}) as done`
  // Your line's sparkline: Net worth as each of the last days ended.
  const ends = historyEnds(now.getTime(), zone)
  const pg = createSupabaseDirectClient()
  const [money, standings, results] = await Promise.all([
    getMembersMoney(pg, [auth.uid]),
    getNetWorthStandings(pg),
    pg.multi(
      [
        profitAt('$2'),
        profitAt('$3'),
        `select data ->> '$.currentBettingStreak' as streak, data ->> '$.lastBetTime' as last_bet
        from users where id = $1`,
        exists(`select 1 from contract_bets where user_id = $1`),
        exists(`select 1 from contract_comments where user_id = $1`),
        exists(`select 1 from contracts where creator_id = $1`),
        `select exists (select 1 from invitations where invited_by_id = $1)
          or exists (select 1 from invitation_nominations where nominated_by_id = $1) as done`,
        `select invitation_policy as policy from instance_settings where id = 1`,
        // Active bans, as throwIfBannedFromAction reads them.
        `select ban_type from user_bans
        where user_id = $1 and ended_at is null and (end_time is null or end_time > ${NOW_MS})`,
        `select balance + investment_value as net_worth from user_portfolio_history
        where user_id = $1 and ts <= $4 order by ts desc limit 1`,
        `select ts, balance + investment_value as net_worth from user_portfolio_history
        where user_id = $1 and ts > $4 and ts <= $5 order by ts`,
        toResolveSql('$6'),
      ].join(';\n'),
      [auth.uid, dayStart, weekStart, ends[0], ends[ends.length - 1], now.getTime()]
    ),
  ])
  const [atDay, atWeek, users, ...rest] = results
  const [bet, comment, create, invite] = rest.slice(0, 4).map((rows) => !!rows[0]?.done)
  const settings = rest[4][0] as { policy: InvitationPolicy } | undefined
  const bans = new Set((rest[5] as { ban_type: BanType }[]).map((ban) => ban.ban_type))
  const netWorth = money[auth.uid]?.netWorth ?? 0
  const history = netWorthHistory(
    ends,
    (rest[6][0] as { net_worth: number } | undefined)?.net_worth,
    rest[7] as { ts: number; net_worth: number }[],
    netWorth
  )
  const toResolve = rest[8][0] as
    | { slug: string; question: string; creator_username: string; waiting: number }
    | undefined
  // The Member's place by Net worth, as of the last minute (shared/club-standings).
  const place = standings.places[auth.uid]
  // A step the Member is banned from isn't offered.
  const unlessBanned = (action: string, done: boolean | null) =>
    getBanTypesForAction(action).some((type) => bans.has(type)) ? null : done
  const user = users[0] as { streak: number | null; last_bet: number | null } | undefined
  const profit = money[auth.uid]?.bettingProfit ?? 0
  const streak = user?.streak ?? 0
  const policy = settings?.policy ?? DEFAULT_INVITATION_SETTINGS.policy
  return {
    netWorth,
    today: profit - (atDay[0]?.profit ?? 0),
    thisWeek: profit - (atWeek[0]?.profit ?? 0),
    streak,
    // Streaks count days in the Instance timezone.
    streakToday: streak > 0 && (user?.last_bet ?? 0) >= startOfDayMs(now, instanceTimezone()),
    checklist: {
      bet: unlessBanned('bet', bet),
      comment: unlessBanned('comment', comment),
      create: unlessBanned('createMarket', create),
      invite: unlessBanned('invite', inviteModeFor(auth.role, policy) === null ? null : invite),
    },
    ...(place !== undefined && { rank: place, members: standings.members }),
    history,
    ...(toResolve && {
      toResolve: {
        slug: toResolve.slug,
        creatorUsername: toResolve.creator_username,
        question: toResolve.question,
        waiting: Number(toResolve.waiting),
      },
    }),
  } satisfies HomeSummary
}

/**
 * When each of the last HISTORY_DAYS days ended in `timeZone`, oldest first:
 * the start of the day after it, the last being the start of today. A day
 * a clock change makes 23 or 25 hours long ends at its own midnight.
 */
export function historyEnds(now: number, timeZone: string) {
  const today = calendarDay(now, timeZone)
  return Array.from({ length: HISTORY_DAYS }, (_, i) =>
    startOfDay(addCalendarDays(today, i - (HISTORY_DAYS - 1))!, timeZone)!
  )
}

/**
 * Net worth as each of `ends` passed, from the snapshot standing then (the
 * last at or before it), then `now`. Before the first snapshot the Member
 * had what their first one says.
 */
export function netWorthHistory(
  ends: number[],
  before: number | undefined,
  snapshots: { ts: number; net_worth: number }[],
  now: number
) {
  let i = 0
  let value = before ?? snapshots[0]?.net_worth ?? now
  const points = ends.map((end) => {
    while (i < snapshots.length && snapshots[i].ts <= end) value = snapshots[i++].net_worth
    return Math.round(value)
  })
  return [...points, Math.round(now)]
}
