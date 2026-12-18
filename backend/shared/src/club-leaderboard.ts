import { keyBy, sortBy } from 'lodash'

import {
  rankChanges,
  rankScores,
  type ClubLeaderboard,
  type ClubLeaderboardKind,
} from 'common/club-leaderboard'
import { displayUserColumns, toDisplayUser, type DisplayUserRow } from 'common/db/display-user'
import { WEEK_MS } from 'common/util/time'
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
  net_worth: number | null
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
  // Whether a Bet of the Member `u` had moved Mana by a time. `amount` is what
  // has filled so far, so a Limit order counts from its first fill, not from
  // when it was placed; a fill of a sale moves Mana too. A Bet stored before
  // fills were recorded counts from when it was placed. None placed after the
  // time can count, so the (user_id, created_time) index limits the scan.
  const betBy = (time: number) => `exists (
      select 1 from contract_bets b
      where b.user_id = u.id and b.created_time <= ${time} and b.amount <> 0
        and coalesce(
          (select min(f.value ->> '$.timestamp') from json_each(b.data, '$.fills') f
            where f.value ->> '$.amount' <> 0),
          b.created_time
        ) <= ${time}
    )`
  // Each ranked Member's Standing at a time: their last snapshot then, one
  // seek on the (user_id, ts) index per Member. Until a Bet of theirs moved
  // Mana, Total gain instead replays their whole ledger to the time, with no
  // snapshot: a snapshot is stamped after it reads the Balance, so a txn
  // stamped before it can commit after the read, and splitting the two by
  // created_time would miss it or count it twice. A paid answer's ante, added
  // after its market was created, moves Mana outside the ledger. Initial
  // antes and ordinary liquidity adds have ledger entries, and so does
  // unresolving, which takes a payout back with its own entry: upstream
  // Manifold's `reverted` flag, which marked a payout taken back in place
  // with no entry, is never written here. Materialized, so the `case`
  // doesn't run betBy a second time.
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
          order by p.ts desc, p.id desc
          limit 1
        )
        where ${rankedMembersSql('u')}
      )
      select s.*, ${
        kind === 'total-gain'
          ? `case when s.bet = 0 then
            coalesce((select sum(t.amount) from txns t
              where t.to_type = 'USER' and t.to_id = s.user_id and t.created_time <= ${time}), 0)
            - coalesce((select sum(t.amount) from txns t
              where t.from_type = 'USER' and t.from_id = s.user_id and t.created_time <= ${time}), 0)
            - coalesce((select sum(l.data ->> 'amount') from contract_liquidity l
              join contracts c on c.id = l.contract_id
              where l.user_id = s.user_id and l.created_time <= ${time}
                and l.created_time > c.created_time
                and l.data ->> 'isAnte' = 1 and l.data ->> 'answerId' is not null
                and l.data ->> 'amount' > 0), 0)
          end`
          : 'null'
      } as net_worth
      from standing s`
  const pastTime = rankedWeekAgo ? weekAgo : null
  const moneyStatements = membersMoneyStatements(rankedMembersSet())
  const [members, weekStandings, sinceStandings, ...moneyRows] = (await pg.multi(
    [
      `select ${displayUserColumns('u')}, u.created_time as "createdTime",
        exists (select 1 from contract_bets b where b.user_id = u.id) as "hasBets"
      from users u where ${rankedMembersSql('u')}`,
      standingAt(pastTime),
      standingAt(since),
      ...moneyStatements,
    ].join(';\n')
  )) as [MemberRow[], Standing[], Standing[], ...unknown[][]]
  const money = readMembersMoney(moneyRows)
  const atSince = keyBy(sinceStandings, 'user_id')
  const atWeekAgo = keyBy(weekStandings, 'user_id')

  const live = (m: MoneyLike) => (kind === 'profit' ? m.bettingProfit : m.totalGain)
  const figureAt = (
    member: MemberRow,
    time: number,
    at: typeof atSince
  ): number | typeof JOINED_LATER | typeof NO_HISTORY => {
    if (member.createdTime > time) return JOINED_LATER
    const { startingMana } = money[member.id] ?? NO_MONEY
    const standing = at[member.id]
    if (!standing?.bet) return kind === 'profit' ? 0 : (standing?.net_worth ?? 0) - startingMana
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
