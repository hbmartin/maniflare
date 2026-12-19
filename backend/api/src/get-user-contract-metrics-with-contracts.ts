import { convertContract, withTableAnswers } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { calculateUpdatedMetricsForContracts } from 'common/calculate-metrics'
import { MarketContract } from 'common/contract'
import { ContractMetric, isSummary } from 'common/contract-metric'
import { Dictionary, groupBy, keyBy, mapValues, pick } from 'lodash'
import { getContractPrivacyWhereSQLFilter } from 'shared/supabase/contracts'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { prefixedContractColumnsToSelect } from 'shared/utils'
import { APIHandler } from './helpers/endpoint'
import { MULTI_CPMM_MECHANISMS_SQL } from 'common/contract'

export const getUserContractMetricsWithContracts: APIHandler<
  'get-user-contract-metrics-with-contracts'
> = async (props, auth) => {
  const { userId, limit, offset = 0, perAnswer = false, order } = props
  const visibilitySQL = getContractPrivacyWhereSQLFilter(auth.uid, 'c.id')
  const pg = createSupabaseDirectClient()
  const metricFilterSQL = `(c.mechanism not in ${MULTI_CPMM_MECHANISMS_SQL} OR ucm.answer_id is not null)`
  const rankedOrderBySQL =
    order === 'profit' ? `total_profit DESC` : `last_bet_time DESC NULLS LAST`
  const ranked = await pg.map(
    `SELECT
        c.id as contract_id,
        sum(ucm.profit) as total_profit,
        max(ucm.data ->> 'lastBetTime') as last_bet_time
      FROM contracts c
      JOIN user_contract_metrics ucm ON c.id = ucm.contract_id
      WHERE ${visibilitySQL}
        AND ucm.user_id = $1
        AND ${metricFilterSQL}
      GROUP BY c.id
      ORDER BY ${rankedOrderBySQL}
      LIMIT $3 OFFSET $2`,
    [userId, offset, limit],
    (r: { contract_id: string }) => r.contract_id
  )
  if (ranked.length === 0) return { metricsByContract: {}, contracts: [] }
  // The markets, their answers and the positions in one batch, as of one
  // moment: the prices that value a position are those its shares were
  // bought at or after, and a multiple-choice market's answers, with their
  // resolutions, come from their table, not the copy kept for lists, which
  // can be older than both.
  const [contractRows, answerRows, metricRows] = (await pg.multi(
    `select ${prefixedContractColumnsToSelect} from contracts c
     where c.id in ($2:list);
     select * from answers where contract_id in ($2:list);
     SELECT ucm.data FROM user_contract_metrics ucm
     JOIN contracts c ON c.id = ucm.contract_id
     WHERE ucm.user_id = $1
       AND ucm.contract_id in ($2:list)
       AND ${metricFilterSQL}`,
    [userId, ranked]
  )) as [Row<'contracts'>[], Row<'answers'>[], { data: ContractMetric }[]]
  const contractsById = keyBy(
    withTableAnswers(
      contractRows.map((r) => convertContract<MarketContract>(r)),
      answerRows
    ),
    'id'
  )
  const metricsById = groupBy(
    metricRows.map((r) => r.data),
    (m) => m.contractId
  )
  const results = ranked
    .filter((id) => contractsById[id])
    .map((id) => ({
      contract: contractsById[id],
      metrics: metricsById[id] ?? [],
    }))

  const { metricsByContract: allMetrics } = calculateUpdatedMetricsForContracts(results)
  const metricsByContract = mapValues(allMetrics, (metrics) =>
    perAnswer ? metrics : metrics.filter((m) => isSummary(m))
  ) as Dictionary<ContractMetric[]>

  const contracts = results.map((r) =>
    pick(r.contract, [
      'id',
      'question',
      'creatorName',
      'creatorUsername',
      'creatorId',
      'slug',
      'resolutionTime',
      'closeTime',
      'token',
      'mechanism',
      'outcomeType',
      'isResolved',
      'resolution',
      'resolutions',
      'answers',
      'volume24Hours',
      'totalLiquidity',
      'probChanges',
      'prob',
      'pool',
      'p',
      'min',
      'max',
      'isLogScale',
      'unit',
    ])
  )

  return {
    metricsByContract,
    // NOTE: this only returns the currently used contract props to save on bandwidth
    contracts: contracts as MarketContract[],
  }
}
