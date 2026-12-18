import { keyBy, sortBy } from 'lodash'

import {
  rankChanges,
  rankScores,
  type ClubLeaderboard,
  type ClubLeaderboardKind,
} from 'common/club-leaderboard'
import { displayUserColumns, toDisplayUser, type DisplayUserRow } from 'common/db/display-user'
import { WEEK_MS } from 'common/util/time'
import { firstNonzeroFillTimeSql } from './balance-history'
import type { SupabaseDirectClient } from 'shared/supabase/init'
import {
  membersMoneyStatements,
  rankedMembersSet,
  rankedMembersSql,
  readMembersMoney,
  type MemberMoney,
} from './member-money'

type MemberRow = DisplayUserRow & {
  createdTime: number
  hasBets: number
}
type Standing = {
  user_id: string
  bet: number
  ts: number | null
  balance: number | null
  investment_value: number | null
  total_deposits: number | null
  historical_balance: number | null
  balance_observed: number | null
  preexisting: number
}

/**
 * The Club's Leaderboard: every ranked Member, best first, by live Betting
 * profit or Total gain. Over a period (`since`), a figure is its live value
 * minus its value when the period began (figureAt). Each Member's rank change
 * compares with the ranking 7 days before `now`, from the figures then.
 *
 * Within a topic, a Member's score is the profit on their positions in its
 * markets, all time: only Members who bet on them are ranked.
 */
export async function rankClubMembers(
  pg: SupabaseDirectClient,
  options: {
    kind: ClubLeaderboardKind
    since: number | null
    now: number
    topicId?: string
  }
): Promise<ClubLeaderboard> {
  const { kind, since, now, topicId } = options
  if (topicId) return await getTopicLeaderboard(pg, topicId)

  const weekAgo = now - WEEK_MS
  // A month that began within the week has no ranking a week ago.
  const rankedWeekAgo = since === null || since <= weekAgo
  const betBy = (time: number) => `exists (
      select 1 from contract_bets b
      where b.user_id = u.id and b.created_time <= ${time} and b.amount <> 0
        and ${firstNonzeroFillTimeSql} <= ${time}
        ${kind === 'total-gain' ? 'and not exists (select 1 from balance_history_fence f where f.source = 3 and f.source_id = b.bet_id)' : ''}
    )${
      kind === 'total-gain'
        ? ` or exists (
      select 1 from balance_history_fence f where f.source = 3 and f.user_id = u.id and f.effective_time <= ${time}
    )`
        : ''
    }`
  const historyReadyAt = (time: number) =>
    `cutover_at is not null and (backfill_ready = 1 or cutover_at <= ${time})`
  // One observation per cutoff for a Member without a fill. Portfolio
  // snapshots still value the positions of those who had already bet.
  const standingAt = (time: number | null) =>
    time === null
      ? 'select null where false'
      : `with standing as materialized (
        select u.id as user_id, ${betBy(time)} as bet,
          h.ts, h.balance, h.investment_value, h.total_deposits
        from users u
        left join user_portfolio_history h on h.id = (
          select p.id from user_portfolio_history p
          where p.user_id = u.id and p.ts <= ${time}
          order by p.ts desc, p.id desc limit 1
        )
        where ${rankedMembersSql('u')}
          ${kind === 'total-gain' ? `and exists (select 1 from balance_history_state where id = 1 and ${historyReadyAt(time)})` : ''}
      )
      select s.*, ${kind === 'total-gain' ? 'b.balance' : 'null'} as historical_balance,
        ${kind === 'total-gain' ? 'b.id' : 'null'} as balance_observed,
        ${kind === 'total-gain' ? 'exists (select 1 from member_balance_history seed where seed.seed = 1 and seed.user_id = s.user_id)' : '0'} as preexisting
      from standing s
      ${
        kind === 'total-gain'
          ? `left join member_balance_history b on s.bet = 0 and b.id = (
        select obs.id from member_balance_history obs
        where obs.user_id = s.user_id and obs.effective_time <= ${time}
        order by obs.effective_time desc, obs.id desc limit 1
      )`
          : ''
      }`
  const pastTime = rankedWeekAgo ? weekAgo : null
  const moneyStatements = membersMoneyStatements(rankedMembersSet())
  const [members, weekStandings, sinceStandings, historyState, ...moneyRows] = (await pg.multi(
    [
      `select ${displayUserColumns('u')}, u.created_time as "createdTime",
        exists (select 1 from contract_bets b where b.user_id = u.id) as "hasBets"
      from users u where ${rankedMembersSql('u')}`,
      standingAt(pastTime),
      standingAt(since),
      kind === 'total-gain'
        ? 'select cutover_at, backfill_ready from balance_history_state where id = 1'
        : 'select null where false',
      ...moneyStatements,
    ].join(';\n')
  )) as [
    MemberRow[],
    Standing[],
    Standing[],
    { cutover_at: number | null; backfill_ready: number }[],
    ...unknown[][],
  ]
  const history = historyState[0]
  const money = readMembersMoney(moneyRows)
  const atSince = keyBy(sinceStandings, 'user_id')
  const atWeekAgo = keyBy(weekStandings, 'user_id')

  const live = (m: MoneyLike) => (kind === 'profit' ? m.bettingProfit : m.totalGain)
  const figureAt = (
    member: MemberRow,
    time: number,
    at: typeof atSince
  ): number | typeof JOINED_LATER | typeof NO_HISTORY => {
    const standing = at[member.id]
    if (kind === 'total-gain') {
      if (history?.cutover_at == null || (!history.backfill_ready && time < history.cutover_at)) {
        return NO_HISTORY
      }
      if (time < history.cutover_at && (member.createdTime > time || !standing?.preexisting))
        return JOINED_LATER
      if (time >= history.cutover_at && !standing?.bet && standing?.balance_observed == null) {
        return JOINED_LATER
      }
    } else if (member.createdTime > time) {
      return JOINED_LATER
    }

    const { startingMana } = money[member.id] ?? NO_MONEY
    if (!standing?.bet) {
      if (kind === 'profit') return 0
      return standing?.historical_balance == null
        ? NO_HISTORY
        : standing.historical_balance - startingMana
    }
    if (standing.ts === null) return NO_HISTORY
    const netWorth = (standing.balance ?? 0) + (standing.investment_value ?? 0)
    return kind === 'profit' ? netWorth - (standing.total_deposits ?? 0) : netWorth - startingMana
  }
  // What the period's figure is measured from: a Member who joined during it
  // counts from zero, as both figures are at joining.
  const baselineOf = (member: MemberRow) => {
    if (since === null) return 0
    const then = figureAt(member, since, atSince)
    return then === JOINED_LATER ? 0 : then
  }

  const baselines = Object.fromEntries(members.map((m) => [m.id, baselineOf(m)]))
  const scored = members.flatMap((member) => {
    const baseline = baselines[member.id]
    return baseline === NO_HISTORY
      ? []
      : [{ member, userId: member.id, score: live(money[member.id] ?? NO_MONEY) - baseline }]
  })
  const ranked = rankScores(scored)
  const pastRanked = rankedWeekAgo
    ? rankScores(
        scored.flatMap(({ member }) => {
          const then = figureAt(member, weekAgo, atWeekAgo)
          const baseline = baselines[member.id]
          return typeof then !== 'number' || typeof baseline !== 'number'
            ? []
            : [{ userId: member.id, score: then - baseline }]
        })
      )
    : []
  const changes = rankChanges(ranked, pastRanked)
  const unranked = sortBy(
    members.filter((m) => baselines[m.id] === NO_HISTORY),
    (m) => m.username
  )

  return {
    since,
    entries: [
      ...ranked.map(({ member, score, rank }) => ({
        ...entryUser(member),
        score,
        rank,
        hasBets: !!member.hasBets,
        rankChange: changes[member.id] ?? null,
      })),
      ...unranked.map((member) => ({
        ...entryUser(member),
        score: null,
        rank: null,
        hasBets: !!member.hasBets,
        rankChange: null,
      })),
    ],
  }
}

const JOINED_LATER = 'joined later'
const NO_HISTORY = 'no history'

type MoneyLike = Pick<MemberMoney, 'bettingProfit' | 'totalGain' | 'startingMana'>
const NO_MONEY: MoneyLike = { bettingProfit: 0, totalGain: 0, startingMana: 0 }

const entryUser = (member: MemberRow) => {
  const { id, username, avatarUrl } = toDisplayUser(member)
  return { userId: id, username, ...(avatarUrl ? { avatarUrl } : {}) }
}

async function getTopicLeaderboard(
  pg: SupabaseDirectClient,
  topicId: string
): Promise<ClubLeaderboard> {
  const [members, profits] = (await pg.multi(
    `select ${displayUserColumns('u')}, u.created_time as "createdTime", 1 as "hasBets"
    from users u where ${rankedMembersSql('u')};
    select ucm.user_id, sum(ucm.profit) as score
    from user_contract_metrics ucm
    join contracts c on c.id = ucm.contract_id
    where ucm.answer_id is null
      and coalesce(c.data ->> '$.isRanked', 1) = 1
      and c.id in (select contract_id from group_contracts where group_id = $1)
    group by ucm.user_id`,
    [topicId]
  )) as [MemberRow[], { user_id: string; score: number | null }[]]
  const scores = Object.fromEntries(profits.map((p) => [p.user_id, p.score ?? 0]))
  return {
    since: null,
    entries: rankScores(
      members
        .filter((member) => member.id in scores)
        .map((member) => ({ member, userId: member.id, score: scores[member.id] }))
    ).map(({ member, score, rank }) => ({
      ...entryUser(member),
      score,
      rank,
      hasBets: true,
      rankChange: null,
    })),
  }
}
