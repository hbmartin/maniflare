import {
  rankChanges,
  rankScores,
  type ClubLeaderboard,
  type ClubLeaderboardKind,
} from 'common/club-leaderboard'
import { displayUserColumns, toDisplayUser, type DisplayUserRow } from 'common/db/display-user'
import { WEEK_MS } from 'common/util/time'
import type { SupabaseDirectClient } from 'shared/supabase/init'
import { getMembersMoney, rankedMembersSql, type MemberMoney } from './member-money'

type MemberRow = DisplayUserRow & { createdTime: number; hasBets: number }
type Snapshot = {
  user_id: string
  balance: number
  investment_value: number
  total_deposits: number
}

/**
 * The Club's Leaderboard: every ranked Member, best first, by live Betting
 * profit or Total gain. Over a period (`since`), a figure is its live value
 * minus its value in the snapshot that stood when the period began. Each
 * Member's rank change compares with the ranking 7 days before `now`, from
 * the snapshots that stood then.
 *
 * Within a topic, a Member's score is the profit on their positions in its
 * markets, all time, for both kinds.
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
  // Each ranked Member's last snapshot at or before a time, or their first
  // after it: one seek on the (user_id, ts) index per Member, so the cost
  // follows the Club's size, not the history's. Snapshots come every minute
  // for active Members, so a scan of every row before a time grows all year.
  const at = (time: number | null, edge: 'before' | 'after') => {
    if (time === null) return 'select null where false'
    const [op, order] = edge === 'before' ? ['<=', 'desc'] : ['>', 'asc']
    return `select h.user_id, h.balance, h.investment_value, h.total_deposits
      from users u
      join user_portfolio_history h on h.id = (
        select p.id from user_portfolio_history p
        where p.user_id = u.id and p.ts ${op} ${time}
        order by p.ts ${order}, p.id ${order}
        limit 1
      )
      where ${rankedMembersSql('u')}`
  }
  const [members, ...snapshots] = (await pg.multi(
    [
      `select ${displayUserColumns('u')}, u.created_time as "createdTime",
        exists (select 1 from contract_bets b where b.user_id = u.id) as "hasBets"
      from users u where ${rankedMembersSql('u')}`,
      at(weekAgo, 'before'),
      at(weekAgo, 'after'),
      at(since, 'before'),
      at(since, 'after'),
    ].join(';\n')
  )) as [MemberRow[], ...Snapshot[][]]
  const [weekBefore, weekAfter, sinceBefore, sinceAfter] = snapshots.map(
    (rows) => Object.fromEntries(rows.map((r) => [r.user_id, r])) as Record<string, Snapshot>
  )
  const money = await getMembersMoney(
    pg,
    members.map((m) => m.id)
  )

  const live = (m: MoneyLike) => (kind === 'profit' ? m.bettingProfit : m.totalGain)
  const fromSnapshot = (s: Snapshot, startingMana: number) => {
    const netWorth = s.balance + s.investment_value
    return kind === 'profit' ? netWorth - s.total_deposits : netWorth - startingMana
  }
  // A Member's figure at `time`: none before they joined, the snapshot that
  // stood then, else their first one after, else (never recorded, so never
  // changed) their live figure.
  const figureAt = (
    member: MemberRow,
    time: number,
    before: Record<string, Snapshot>,
    after: Record<string, Snapshot>
  ) => {
    if (member.createdTime > time) return undefined
    const m = money[member.id] ?? NO_MONEY
    const snapshot = before[member.id] ?? after[member.id]
    return snapshot ? fromSnapshot(snapshot, m.startingMana) : live(m)
  }
  const baseline = (member: MemberRow) =>
    since === null ? 0 : (figureAt(member, since, sinceBefore, sinceAfter) ?? 0)

  const ranked = rankScores(
    members.map((member) => ({
      member,
      userId: member.id,
      score: live(money[member.id] ?? NO_MONEY) - baseline(member),
    }))
  )
  // A month that began within the week has no ranking a week ago.
  const pastRanked =
    since !== null && since > weekAgo
      ? []
      : rankScores(
          members.flatMap((member) => {
            const then = figureAt(member, weekAgo, weekBefore, weekAfter)
            return then === undefined ? [] : [{ userId: member.id, score: then - baseline(member) }]
          })
        )
  const changes = rankChanges(ranked, pastRanked)

  return {
    since,
    entries: ranked.map(({ member, score, rank }) => ({
      ...entryUser(member),
      score,
      rank,
      hasBets: !!member.hasBets,
      rankChange: changes[member.id] ?? null,
    })),
  }
}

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
    `select ${displayUserColumns('u')}, u.created_time as "createdTime", 0 as "hasBets"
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
      members.map((member) => ({ member, userId: member.id, score: scores[member.id] ?? 0 }))
    ).map(({ member, score, rank }) => ({
      ...entryUser(member),
      score,
      rank,
      hasBets: member.id in scores,
      rankChange: null,
    })),
  }
}
