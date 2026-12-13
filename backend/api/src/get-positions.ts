import { APIError, type APIHandler } from './helpers/endpoint'

import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { buildArray } from 'common/util/array'
import {
  from,
  limit,
  orderBy,
  renderSql,
  select,
  where,
} from 'shared/supabase/sql-builder'
import { ValidatedAPIParams } from 'common/api/schema'
import { convertContractMetric } from 'common/db/convert'

export const getPositions: APIHandler<'market/:id/positions'> = async (
  props,
  _
) => {
  const { id: contractId } = props

  if (contractId === 'U3zLgOZkGUE7cvG98961') {
    throw new APIError(404, `We're done with whales vs minnows, sorry!`)
  }
  const pg = createSupabaseDirectClient()

  return await getOrderedContractMetricRowsForContractId(pg, contractId, props)
}

const getOrderedContractMetricRowsForContractId = async (
  pg: SupabaseDirectClient,
  contractId: string,
  options: ValidatedAPIParams<'market/:id/positions'>
) => {
  const {
    userId,
    userIds,
    top,
    bottom,
    offset,
    answerId,
    order = 'profit',
    summaryOnly,
  } = options
  if (answerId && summaryOnly) {
    throw new APIError(400, 'Cannot use both answerId and summaryOnly')
  }
  const sharedConditions = buildArray(
    select(`data, loan, margin_loan,
      (select username from users where id = user_contract_metrics.user_id) as current_username`),
    from('user_contract_metrics'),
    where('contract_id = ${contractId}', { contractId }),
    userId && where('user_id = ${userId}', { userId }),
    userIds && where('user_id in ($1:list)', [userIds]),
    answerId && where('answer_id = ${answerId}', { answerId }),
    summaryOnly && where('answer_id is null')
  )

  if (userId || userIds) {
    return pg.map(renderSql(...sharedConditions), [], convertContractMetric)
  }
  // SQLite needs a limit for an offset; -1 is none.
  const page = (n: number | undefined) =>
    (n !== undefined || offset > 0) && limit(n ?? -1, offset)

  const query1 = renderSql(
    ...sharedConditions,
    order === 'profit' && where(`profit > 0`),
    order === 'profit' && orderBy(`profit desc nulls last`),
    order === 'shares' && where('has_yes_shares = true'),
    order === 'shares' && orderBy(`total_shares_yes desc nulls last`),
    page(top)
  )

  const query2 = renderSql(
    ...sharedConditions,
    order === 'profit' && where(`profit < 0`),
    order === 'profit' && orderBy(`profit asc nulls last`),
    order === 'shares' && where('has_no_shares = true'),
    order === 'shares' && orderBy(`total_shares_no desc nulls last`),
    page(bottom)
  )

  const [positiveResults, negativeResults] = await Promise.all([
    pg.map(query1, [], convertContractMetric),
    pg.map(query2, [], convertContractMetric),
  ])

  return [...positiveResults, ...negativeResults]
}
