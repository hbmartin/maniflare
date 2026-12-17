import {
  rankChanges,
  rankScores,
  type ClubLeaderboard,
  type ClubLeaderboardKind,
} from 'common/club-leaderboard'
import { displayUserColumns, toDisplayUser, type DisplayUserRow } from 'common/db/display-user'
import { WEEK_MS } from 'common/util/time'
import { sortBy } from 'lodash'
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
  /** When their first Bet that moved Mana was placed, if any. */
  firstBetTime: number | null
}
type Snapshot = {
  user_id: string
  balance: number
  investment_value: number
  total_deposits: number
}
type LedgerRow = { user_id: string; net: number }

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
  // Each ranked Member's last snapshot at or before a time: one seek on the
  // (user_id, ts) index per Member, so the cost follows the Club's size, not
  // the history's. Snapshots come every minute for active Members, so a scan
  // of every row before a time grows all year.
  const snapshotsAt = (time: number | null) =>
    time === null
      ? 'select null where false'
      : `select h.user_id, h.balance, h.investment_value, h.total_deposits
      from users u
      join user_portfolio_history h on h.id = (
        select p.id from user_portfolio_history p
        where p.user_id = u.id and p.ts <= ${time}
        order by p.ts desc, p.id desc
        limit 1
      )
      where ${rankedMembersSql('u')}`
  // Each ranked Member's Mana received less Mana sent, from the ledger, up to
  // a time: their Balance then, if they hadn't bet. Only Total gain needs it.
  const ledgerAt = (time: number | null) =>
    time === null || kind !== 'total-gain'
      ? 'select null where false'
      : `select u.id as user_id,
        coalesce((select sum(t.amount) from txns t
          where t.to_type = 'USER' and t.to_id = u.id and t.created_time <= ${time}), 0)
        - coalesce((select sum(t.amount) from txns t
          where t.from_type = 'USER' and t.from_id = u.id and t.created_time <= ${time}), 0)
          as net
      from users u where ${rankedMembersSql('u')}`
  const moneyStatements = membersMoneyStatements(rankedMembersSet())
  const [members, weekSnapshots, sinceSnapshots, weekLedger, sinceLedger, ...moneyRows] =
    (await pg.multi(
      [
        `select ${displayUserColumns('u')}, u.created_time as "createdTime",
          exists (select 1 from contract_bets b where b.user_id = u.id) as "hasBets",
          (select min(b.created_time) from contract_bets b
            where b.user_id = u.id and b.amount <> 0) as "firstBetTime"
        from users u where ${rankedMembersSql('u')}`,
        snapshotsAt(weekAgo),
        snapshotsAt(since),
        ledgerAt(weekAgo),
        ledgerAt(since),
        ...moneyStatements,
      ].join(';\n')
    )) as [MemberRow[], Snapshot[], Snapshot[], LedgerRow[], LedgerRow[], ...unknown[][]]
  const byUser = <T extends { user_id: string }>(rows: T[]) =>
    Object.fromEntries(rows.map((r) => [r.user_id, r])) as Record<string, T>
  const money = readMembersMoney(moneyRows)

  const live = (m: MoneyLike) => (kind === 'profit' ? m.bettingProfit : m.totalGain)
  const fromSnapshot = (s: Snapshot, startingMana: number) => {
    const netWorth = s.balance + s.investment_value
    return kind === 'profit' ? netWorth - s.total_deposits : netWorth - startingMana
  }
  // A Member's figure at `time`, from the snapshot that stood then. Without
  // one, a Member who hadn't bet yet had no Betting profit, and a Net worth
  // equal to the Mana the ledger had given them. 'joined later' when they
  // joined after it; NO_HISTORY when they had bet but no snapshot stood.
  const figureAt = (
    member: MemberRow,
    time: number,
    snapshots: Record<string, Snapshot>,
    ledger: Record<string, LedgerRow>
  ): number | typeof JOINED_LATER | typeof NO_HISTORY => {
    if (member.createdTime > time) return JOINED_LATER
    const { startingMana } = money[member.id] ?? NO_MONEY
    const snapshot = snapshots[member.id]
    if (snapshot) return fromSnapshot(snapshot, startingMana)
    if (member.firstBetTime !== null && member.firstBetTime <= time) return NO_HISTORY
    return kind === 'profit' ? 0 : (ledger[member.id]?.net ?? 0) - startingMana
  }
  // What the period's figure is measured from: a Member who joined during it
  // counts from zero, as both figures are at joining.
  const baselineOf = (member: MemberRow) => {
    if (since === null) return 0
    const then = figureAt(member, since, byUser(sinceSnapshots), byUser(sinceLedger))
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
  // A month that began within the week has no ranking a week ago.
  const pastRanked =
    since !== null && since > weekAgo
      ? []
      : rankScores(
          scored.flatMap(({ member }) => {
            const then = figureAt(member, weekAgo, byUser(weekSnapshots), byUser(weekLedger))
            const baseline = baselines[member.id]
            return typeof then !== 'number' || typeof baseline !== 'number'
              ? []
              : [{ userId: member.id, score: then - baseline }]
          })
        )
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
    `select ${displayUserColumns('u')}, u.created_time as "createdTime", 1 as "hasBets",
      null as "firstBetTime"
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
