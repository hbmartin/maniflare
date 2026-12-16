import { APIHandler } from 'api/helpers/endpoint'
import { getMoneyRanking } from 'shared/member-money'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  renderSql,
  select,
  from,
  where,
  orderBy,
  limit,
  join,
  groupBy,
} from 'shared/supabase/sql-builder'

export const getLeaderboard: APIHandler<'leaderboard'> = async ({
  groupId,
  limit: limitValue,
  kind,
}) => {
  const pg = createSupabaseDirectClient()

  const whereInGroup =
    groupId &&
    where(`c.id in (select contract_id from group_contracts where group_id = $<groupId>)`, {
      groupId,
    })
  const notBanned = where(`coalesce(u.data ->> '$.isBannedFromPosting', 0) = 0`)
  const ranked = where(`coalesce(c.data ->> '$.isRanked', 1) = 1`)

  if ((kind == 'profit' || kind == 'loss' || kind == 'total-gain') && !groupId) {
    // Live, the same figures profiles and My bets show.
    const by = kind === 'total-gain' ? 'totalGain' : 'bettingProfit'
    const ranking = await getMoneyRanking(pg, by)
    const ordered = kind === 'loss' ? [...ranking].reverse() : ranking
    return ordered.slice(0, limitValue).map((m) => ({ userId: m.userId, score: m[by] }))
  }
  if (kind === 'creator') {
    const query = renderSql(
      from('contracts c'),
      join('users u on u.id = c.creator_id'),
      select(`c.creator_id as user_id, sum(c.data ->> '$.uniqueBettorCount') as score`),
      groupBy('c.creator_id'),
      ranked, // unranked included in portfolio
      notBanned,
      where('c.outcome_type != ${outcomeType}', { outcomeType: 'POLL' }),
      where('c.outcome_type != ${outcomeType}', { outcomeType: 'BOUNTY' }),
      whereInGroup,
      orderBy('score desc nulls last'),
      limit(limitValue)
    )
    return await pg.map(query, [], (r) => ({
      userId: r.user_id,
      score: r.score,
    }))
  }

  const query = renderSql(
    from('contracts c'),
    join('user_contract_metrics ucm on ucm.contract_id = c.id'),
    join('users u on u.id = ucm.user_id'),
    where('ucm.answer_id is null'),
    ranked,
    notBanned,

    (kind === 'profit' || kind === 'total-gain' || kind === 'loss') && [
      select(`user_id, sum(profit) as score`),
      groupBy('user_id'),
    ],

    kind === 'volume' && [
      select('user_id'),
      select(
        `sum(coalesce(ucm.data ->> '$.totalAmountSold', 0) + coalesce(ucm.data ->> '$.totalAmountInvested', 0)) as score`
      ),
      groupBy('user_id'),
    ],

    whereInGroup,

    orderBy(kind === 'loss' ? 'score asc' : 'score desc nulls last'),
    limit(limitValue)
  )

  return await pg.map(query, [], (r) => ({
    userId: r.user_id,
    score: parseFloat(r.score),
  }))
}
