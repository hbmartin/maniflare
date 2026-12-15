import { rankVersusPositionUsers } from 'common/versus-positions'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// Counts and rankings of the positions on a market, for its positions table
// and leaderboard.

export const getPositionCounts: APIHandler<'market/:id/position-counts'> = async ({ id }) => {
  const rows = await createSupabaseDirectClient().manyOrNone<{
    answer_id: string | null
    market_total: number
    total: number
    yes: number
    no: number
    profit: number
    loss: number
  }>(
    `with metrics as (
       select user_id, answer_id, has_shares, has_yes_shares, has_no_shares, profit
       from user_contract_metrics
       where contract_id = $1
     )
     select answer_id,
       (select count(distinct user_id) from metrics where has_shares = 1) as market_total,
       coalesce(sum(has_shares = 1), 0) as total,
       coalesce(sum(has_shares = 1 and has_yes_shares = 1), 0) as yes,
       coalesce(sum(has_shares = 1 and has_no_shares = 1), 0) as no,
       coalesce(sum(profit > 0), 0) as profit,
       coalesce(sum(profit < 0), 0) as loss
     from metrics
     group by answer_id`,
    [id]
  )
  const summary = rows.find((r) => r.answer_id === null)
  const answers: {
    [answerId: string]: { total: number; yes: number; no: number }
  } = {}
  for (const { answer_id, total, yes, no } of rows)
    if (answer_id !== null) answers[answer_id] = { total, yes, no }
  return {
    // Multiple-choice shares live on answer rows, with one User able to
    // hold more than one answer. Summary rows still provide profit and loss.
    total: rows[0]?.market_total ?? 0,
    yes: summary?.yes ?? 0,
    no: summary?.no ?? 0,
    profit: summary?.profit ?? 0,
    loss: summary?.loss ?? 0,
    answers,
  }
}

export const getProfitRank: APIHandler<'market/:id/profit-rank'> = async ({ id, profit }) => {
  const { rank } = await createSupabaseDirectClient().one<{ rank: number }>(
    `select count(*) + 1 as rank from user_contract_metrics
     where contract_id = $1 and answer_id is null and profit > $2`,
    [id, profit]
  )
  return { rank }
}

export const getVersusPositions: APIHandler<'market/:id/versus-positions'> = async ({
  id,
  mainAnswerId,
  otherAnswerId,
}) => {
  const rows = await createSupabaseDirectClient().manyOrNone(
    `select user_id, answer_id, total_shares_yes, total_shares_no
     from user_contract_metrics
     where contract_id = $1 and has_shares = 1 and answer_id in ($2, $3)
     order by user_id, answer_id`,
    [id, mainAnswerId, otherAnswerId]
  )
  return rankVersusPositionUsers(rows, mainAnswerId, otherAnswerId)
}

export const getHeldMarketIds: APIHandler<'get-held-market-ids'> = async ({
  userId,
  contractIds,
}) => readHeldMarketIds(userId, contractIds)

export const readHeldMarketIds = (userId: string, contractIds: string[]) =>
  createSupabaseDirectClient().map(
    `select contract_id from user_contract_metrics
     where user_id = $1 and has_shares = 1 and answer_id is null
       and contract_id in ($2:list)`,
    [userId, contractIds],
    (r) => r.contract_id as string
  )
