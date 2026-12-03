import { APIHandler } from 'api/helpers/endpoint'
import { HIDE_FROM_LEADERBOARD_USER_IDS } from 'common/envs/constants'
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
import { assertUnreachable } from 'common/util/types'

export const getLeaderboard: APIHandler<'leaderboard'> = async ({
  groupId,
  limit: limitValue,
  token,
  kind,
}) => {
  const pg = createSupabaseDirectClient()

  const whereInGroup =
    groupId &&
    (token === 'MANA'
      ? where(
          `c.id in (select contract_id from group_contracts where group_id = $<groupId>)`,
          { groupId }
        )
      : token === 'CASH'
      ? where(
          `c.data->>'siblingContractId' in (select contract_id from group_contracts where group_id = $<groupId>)`,
          { groupId }
        )
      : assertUnreachable(token))

  if ((kind == 'profit' || kind == 'loss') && !groupId) {
    const query = renderSql(
      from('user_portfolio_history_latest uph'),
      join('users u on u.id = uph.user_id'),
      select('uph.user_id as user_id'),
      token === 'MANA'
        ? select('uph.profit as score') // excludes unranked
        : select(
            'uph.cash_balance + uph.cash_investment_value - uph.total_cash_deposits as score'
          ),
      where('user_id not in ($1:list)', [HIDE_FROM_LEADERBOARD_USER_IDS]),
      where(
        `coalesce((u.data->>'isBannedFromPosting')::boolean, false) is not true`
      ),
      orderBy(kind === 'loss' ? 'score asc' : 'score desc nulls last'),
      limit(limitValue)
    )
    return await pg.map(query, [], (r) => ({
      userId: r.user_id,
      score: r.score,
    }))
  }
  if (kind === 'creator') {
    const query = renderSql(
      from('contracts c'),
      join('users u on u.id = c.creator_id'),
      select(
        `c.creator_id as user_id, sum((c.data->'uniqueBettorCount')::bigint) as score`
      ),
      groupBy('c.creator_id'),
      where(`coalesce((c.data->'isRanked')::boolean, true) = true`), // unranked included in portfolio
      where(
        `coalesce((u.data->>'isBannedFromPosting')::boolean, false) is not true`
      ),
      where('c.token = ${token}', { token }),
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
    where(`coalesce((c.data->'isRanked')::boolean, true) = true`),
    where(
      `coalesce((u.data->>'isBannedFromPosting')::boolean, false) is not true`
    ),

    (kind === 'profit' || kind === 'loss') && [
      select(`user_id, sum(profit) as score`),
      groupBy('user_id'),
      where('user_id not in ($1:list)', [HIDE_FROM_LEADERBOARD_USER_IDS]),
    ],

    kind === 'volume' && [
      select('user_id'),
      select(
        `sum((coalesce((ucm.data->>'totalAmountSold')::numeric,0)) + (coalesce((ucm.data->>'totalAmountInvested')::numeric,0))) as score`
      ),
      groupBy('user_id'),
    ],

    where('c.token = ${token}', { token }),

    whereInGroup,

    orderBy(kind === 'loss' ? 'score asc' : 'score desc nulls last'),
    limit(limitValue)
  )

  return await pg.map(query, [], (r) => ({
    userId: r.user_id,
    score: parseFloat(r.score),
  }))
}
