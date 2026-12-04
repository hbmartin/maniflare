import { convertBet } from 'common/db/convert'
import { APIParams } from 'common/api/schema'
import { Bet, LimitBet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { ContractMetric } from 'common/contract-metric'
import { buildArray } from 'common/util/array'
import { removeUndefinedProps } from 'common/util/object'
import { bulkUpdateUserMetricsWithNewBetsOnly } from 'shared/helpers/user-contract-metrics'
import { pgp, SupabaseDirectClient } from 'shared/supabase/init'
import { chunkedSql } from 'shared/db/write'
import { bulkInsert, bulkInsertQuery, insert } from 'shared/supabase/utils'
import type { Insert } from 'common/db/types'
import { broadcastOrders } from 'shared/websockets/helpers'
import {
  from,
  join,
  limit,
  orderBy,
  renderSql,
  select,
  where,
} from './sql-builder'

export const getBetsDirect = async (
  pg: SupabaseDirectClient,
  ids: string[]
) => {
  return await pg.map(
    `select * from contract_bets where bet_id in ($1:list)`,
    [ids],
    convertBet
  )
}

export const getBetsWithFilter = async (
  pg: SupabaseDirectClient,
  options: APIParams<'bets'>
) => {
  const {
    contractId,
    userId,
    filterRedemptions,
    afterTime,
    beforeTime,
    commentRepliesOnly,
    answerId,
    includeZeroShareRedemptions,
    order,
    limit: limitValue,
    kinds,
    count,
    points,
    minAmount,
    excludeApi,
  } = options

  const conditions = buildArray(
    !contractId && [
      join('contracts on contracts.id = contract_bets.contract_id'),
      where('contracts.visibility = ${visibility}', { visibility: 'public' }),
    ],

    contractId &&
      (Array.isArray(contractId)
        ? where('contract_id in (${contractId:list})', { contractId })
        : where('contract_id = ${contractId}', { contractId })),

    userId && where('user_id = ${userId}', { userId }),

    // Only a limit order has these flags; a market bet's are null.
    kinds == 'open-limit' &&
      where(
        `contract_bets.is_filled = false and contract_bets.is_cancelled = false`
      ),

    afterTime !== undefined &&
      where('contract_bets.created_time > ${afterTime}', {
        afterTime: afterTime,
      }),

    beforeTime !== undefined &&
      where('contract_bets.created_time < ${beforeTime}', {
        beforeTime: beforeTime,
      }),

    commentRepliesOnly && [
      // Kept as its own condition: it is the predicate of the partial index
      // contract_bets_comment_replies.
      where(`contract_bets.data->>'replyToCommentId' is not null`),
      // The id comes from the bet request, so it can name a comment anywhere.
      // A bet replies to a comment only on its own market, or on the sibling:
      // comments are kept on the mana market, and a bet on the cash market
      // beside it replies to one there. on-create-bet counts a reply by the
      // same rule.
      where(
        `exists (
          select 1 from contract_comments reply_comment
          where reply_comment.comment_id = contract_bets.data->>'replyToCommentId'
          and (
            reply_comment.contract_id = contract_bets.contract_id
            or reply_comment.contract_id = (
              select bet_market.data->>'siblingContractId'
              from contracts bet_market
              where bet_market.id = contract_bets.contract_id
            )
          )
        )`
      ),
    ],

    answerId !== undefined && where('answer_id = ${answerId}', { answerId }),

    // A bet's flags are null in its JSON when absent.
    filterRedemptions && where('coalesce(is_redemption, 0) = 0'),

    !includeZeroShareRedemptions &&
      where(
        `(shares != 0 or coalesce(is_redemption, 0) = 0 or coalesce(loan_amount, 0) != 0)`
      ),

    excludeApi && where(`coalesce(contract_bets.is_api, 0) = 0`),

    minAmount !== undefined &&
      where(`abs(contract_bets.amount) >= ${minAmount}`, {
        minAmount,
      })
  )
  const selection = count
    ? select('count(*) as count')
    : points
    ? select(
        'contract_bets.created_time, contract_bets.prob_before, contract_bets.prob_after, contract_bets.answer_id'
      )
    : select('contract_bets.*')

  const ordering = points
    ? // Intentionally order by random bet_id so limited points queries
      // sample across the full history; callers sort by createdTime later.
      orderBy('contract_bets.bet_id')
    : !count &&
      orderBy(
        `contract_bets.created_time ${order ? order.toLowerCase() : 'desc'}`
      )

  const query = renderSql(
    selection,
    from('contract_bets'),
    ...conditions,
    ordering,
    limitValue && limit(limitValue)
  )
  // console.log('getBetsWithFilter query:\n', query)

  return await pg.map(query, {}, convertBet)
}

export const getBetsRepliedToComment = async (
  pg: SupabaseDirectClient,
  comment: ContractComment,
  contractId: string,
  siblingContractId?: string
) => {
  return await pg.map(
    `select * from contract_bets
    where data->>'replyToCommentId' = $1
    and created_time>=$2
    and (contract_id = $3 or contract_id = $4)`,
    [comment.id, comment.createdTime, contractId, siblingContractId],
    convertBet
  )
}

export const insertBet = async (
  bet: Omit<Bet, 'id'>,
  pg: SupabaseDirectClient,
  contractMetrics: ContractMetric[]
) => {
  const [updatedMetrics, insertedBet] = await Promise.all([
    bulkUpdateUserMetricsWithNewBetsOnly(pg, [bet], contractMetrics, true),
    insert(pg, 'contract_bets', betToRow(bet)),
  ])
  return { updatedMetrics, insertedBet }
}

export const insertZeroAmountLimitBet = async (
  bet: Bet,
  pg: SupabaseDirectClient
) => {
  return await insert(pg, 'contract_bets', betToRow(bet))
}

export const bulkInsertBets = async (
  pg: SupabaseDirectClient,
  bets: Bet[],
  contractMetrics: ContractMetric[]
) => {
  const [updatedMetrics, insertedBets] = await Promise.all([
    bulkUpdateUserMetricsWithNewBetsOnly(pg, bets, contractMetrics, true),
    bulkInsert(pg, 'contract_bets', bets.map(betToRow)),
  ])
  return { updatedMetrics, insertedBets }
}
export const bulkInsertBetsQuery = (bets: Bet[]) => {
  return bulkInsertQuery('contract_bets', bets.map(betToRow), false)
}

// user_id and the other bet columns are generated from data.
const betToRow = (bet: Bet | Omit<Bet, 'id'>): Insert<'contract_bets'> =>
  removeUndefinedProps({
    contract_id: bet.contractId,
    expires_at: bet.expiresAt ?? null,
    bet_id: 'id' in bet ? bet.id : undefined,
    created_time: bet.createdTime,
    data: removeUndefinedProps(bet) as Bet,
  })

export const cancelLimitOrdersQuery = (limitOrders: LimitBet[]) => {
  if (!limitOrders.length) return { query: 'select 1 where false', bets: [] }
  // Statements for multi, each under D1's statement limit.
  return {
    query: chunkedSql(
      `update contract_bets
    set data = json_set(data, '$.isCancelled', json('true'))
    where bet_id in (`,
      limitOrders.map((l) => pgp.as.format('$1', [l.id])),
      ',',
      ')'
    ),
    bets: limitOrders.map((b) => ({ ...b, isCancelled: true })),
  }
}

export const cancelLimitOrders = async (
  pg: SupabaseDirectClient,
  limitOrders: LimitBet[],
  options?: {
    // Pass false inside a transaction that may be retried, and broadcast the
    // returned orders once it has committed (see AnswerWriteOptions).
    broadcast?: boolean
  }
) => {
  if (limitOrders.length === 0) return []
  const { query, bets } = cancelLimitOrdersQuery(limitOrders)
  await pg.multi(query)
  if (options?.broadcast !== false) broadcastOrders(bets)
  return bets
}
