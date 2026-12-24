import { groupBy, keyBy } from 'lodash'

import type { MarketRowDetails, RowFace, RowPosition } from 'common/api/market-row'
import {
  calculateProfitMetricsAtProbOrCancel,
  calculateUpdatedMetricsForContracts,
} from 'common/calculate-metrics'
import { type Contract, isMultiCpmm } from 'common/contract'
import { type ContractMetric, getMaxSharesOutcome, isSummary } from 'common/contract-metric'
import { convertContract, convertContractMetric, withTableAnswers } from 'common/db/convert'
import { getContractPrivacyWhereSQLFilter } from 'shared/supabase/contracts'
import { privateUserBlocksSql } from 'shared/supabase/search-contracts'
import { from, renderSql, select, where } from 'shared/supabase/sql-builder'
import { DEFAULT_AVATAR_URL, type PrivateUser } from 'common/user'
import { floatingEqual } from 'common/util/math'
import type { SupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect } from 'shared/utils'

// A row shows at most this many of its latest bettors.
const MAX_ROW_FACES = 3

/**
 * The latest bettors of the markets in $1, up to MAX_ROW_FACES each, newest
 * first. The subquery reads user_contract_metrics_latest_bettors backwards
 * (its last column, the rowid, breaks ties) and stops after a few rows.
 */
export const LATEST_BETTORS_SQL = `select m.contract_id, m.total_shares_yes as yes,
    m.total_shares_no as no, u.id as user_id, u.username,
    u.data ->> '$.name' as name, u.data ->> '$.avatarUrl' as avatar_url
  from contracts c
  join user_contract_metrics m on m.id in (
    select l.id from user_contract_metrics l
    where l.contract_id = c.id and l.answer_id is null
    order by l.data ->> '$.lastBetTime' desc, l.id desc
    limit ${MAX_ROW_FACES}
  )
  join users u on u.id = m.user_id
  where c.id in ($1:list)
  order by m.contract_id, m.data ->> '$.lastBetTime' desc, m.id desc`

type FaceRow = {
  contract_id: string
  user_id: string
  name: string | null
  username: string
  avatar_url: string | null
}

/**
 * Markets for a page of rows, each with what its row shows (MarketRowDetails),
 * for `userId`. One D1 batch, so the Markets, the caller's Positions and the
 * other Members' come from one moment: a page costs one read, not one a row.
 */
export async function readMarketRows(
  pg: SupabaseDirectClient,
  ids: string[],
  userId: string,
  browse?: { privateUser?: PrivateUser }
) {
  // An IDs refresh has no preceding search. Recheck eligibility when
  // hydrating a page too, in case a Market changed since selection.
  const markets = browse
    ? renderSql(
        select(contractColumnsToSelect),
        from('contracts'),
        where('contracts.id in ($1:list)', [ids]),
        where('contracts.deleted = false'),
        where(getContractPrivacyWhereSQLFilter(userId, 'contracts.id')),
        privateUserBlocksSql(browse.privateUser)
      )
    : `select ${contractColumnsToSelect} from contracts where id in ($1:list)`
  const [contractRows, answerRows, metricRows, bettorRows, commentRows, seenRows, winnerRows] =
    await pg.multi(
      [
        markets,
        `select * from answers where contract_id in ($1:list)`,
        `select data, loan, margin_loan from user_contract_metrics
        where user_id = $2 and contract_id in ($1:list)`,
        // Each market's latest bettors, by their last bet. Each market reads
        // its top few from user_contract_metrics_latest_bettors, newest
        // first, rather than ranking every Member who ever bet on it.
        LATEST_BETTORS_SQL,
        `select contract_id, count(*) as count from contract_comments
        where contract_id in ($1:list)
          and coalesce(data ->> '$.hidden', 0) = 0
          and coalesce(data ->> '$.deleted', 0) = 0
        group by contract_id`,
        `select contract_id from user_contract_views
        where user_id = $2 and contract_id in ($1:list) and page_views > 0`,
        // A resolved market's biggest winner: the Member whose Position made the most.
        `select x.contract_id, x.profit, u.id as user_id, u.username,
          u.data ->> '$.name' as name, u.data ->> '$.avatarUrl' as avatar_url
        from (
          select m.contract_id, m.user_id, m.profit,
            row_number() over (partition by m.contract_id order by m.profit desc, m.user_id) as rank
          from user_contract_metrics m
          join contracts c on c.id = m.contract_id
          where m.contract_id in ($1:list) and m.answer_id is null
            and c.resolution_time is not null and m.profit > 0
        ) x
        join users u on u.id = x.user_id
        where x.rank = 1`,
      ].join(';\n'),
      [ids, userId]
    )

  const contracts: Contract[] = withTableAnswers(contractRows.map(convertContract), answerRows)
  const metricsByContract = groupBy(
    metricRows.map(convertContractMetric),
    (m: ContractMetric) => m.contractId
  )
  const bettorsByContract = groupBy(
    bettorRows as (FaceRow & { yes: number | null; no: number | null })[],
    (r) => r.contract_id
  )
  const comments = Object.fromEntries(
    (commentRows as { contract_id: string; count: number }[]).map((r) => [r.contract_id, r.count])
  )
  const seen = new Set((seenRows as { contract_id: string }[]).map((r) => r.contract_id))
  const winners = keyBy(winnerRows as (FaceRow & { profit: number })[], (r) => r.contract_id)

  const details = contracts.map((contract): MarketRowDetails => {
    const binary = contract.outcomeType === 'BINARY'
    const position = rowPosition(contract, metricsByContract[contract.id] ?? [])
    const winner = winners[contract.id]
    return {
      id: contract.id,
      comments: comments[contract.id] ?? 0,
      seen: seen.has(contract.id) || contract.creatorId === userId,
      bettors: (bettorsByContract[contract.id] ?? []).map((r) => ({
        ...face(r),
        ...(binary && sideOf(r.yes ?? 0, r.no ?? 0)),
      })),
      ...(position && { position }),
      ...(winner && { winner: { ...face(winner), profit: winner.profit } }),
    }
  })
  const heldIds = contracts
    .filter((c) => metricsByContract[c.id]?.some((m) => isSummary(m) && m.hasShares))
    .map((c) => c.id)
  return { contracts, details, heldIds }
}

function face(row: FaceRow): RowFace {
  const avatarUrl = row.avatar_url && row.avatar_url !== DEFAULT_AVATAR_URL ? row.avatar_url : null
  return { id: row.user_id, name: row.name || row.username, ...(avatarUrl && { avatarUrl }) }
}

const sideOf = (yes: number, no: number) =>
  floatingEqual(yes, no) ? undefined : { side: yes > no ? ('YES' as const) : ('NO' as const) }

/**
 * The caller's Position in `contract`, from their metrics on it: at the
 * current Chance while the market is open, as resolution left it after.
 * Undefined when they hold nothing (or, once resolved, never bet). While a
 * multiple choice market is open, answers that have settled are left out:
 * their shares paid out and are no longer at stake.
 */
export function rowPosition(
  contract: Contract,
  metrics: ContractMetric[]
): RowPosition | undefined {
  const summary = metrics.find(isSummary)
  const settled = new Set(
    isMultiCpmm(contract) && !contract.isResolved
      ? contract.answers.filter((a) => a.resolutionTime).map((a) => a.id)
      : []
  )
  const answerMetrics = metrics.filter(
    (m) => !isSummary(m) && !(m.answerId && settled.has(m.answerId))
  )
  const held = isMultiCpmm(contract)
    ? answerMetrics.filter((m) => m.hasShares)
    : summary?.hasShares
      ? [summary]
      : []
  const side = (metric: ContractMetric) => {
    const outcome = getMaxSharesOutcome(metric)
    return outcome === 'YES' || outcome === 'NO' ? outcome : undefined
  }
  const words = (): Pick<RowPosition, 'outcome' | 'answer' | 'answerCount'> => {
    if (!isMultiCpmm(contract)) {
      const outcome = contract.outcomeType === 'BINARY' && held[0] ? side(held[0]) : undefined
      return outcome ? { outcome } : {}
    }
    if (held.length > 1) return { answerCount: held.length }
    const answer = held[0] && contract.answers.find((a) => a.id === held[0].answerId)
    if (!answer) return {}
    const outcome = side(held[0])
    return { answer: answer.text, ...(outcome && { outcome }) }
  }

  if (contract.isResolved) {
    if (!summary || floatingEqual(summary.totalAmountInvested ?? 0, 0)) return undefined
    return {
      value: summary.payout,
      profit: summary.profit,
      invested: summary.totalAmountInvested ?? 0,
      ...words(),
    }
  }
  if (!held.length) return undefined
  if (contract.mechanism === 'cpmm-1' && summary) {
    const live = calculateProfitMetricsAtProbOrCancel(contract.prob, summary)
    return { value: live.payout, profit: live.profit, ...words() }
  }
  if (isMultiCpmm(contract)) {
    const { metricsByContract } = calculateUpdatedMetricsForContracts([
      { contract, metrics: answerMetrics },
    ])
    const live = metricsByContract[contract.id]?.find(isSummary)
    if (!live) return undefined
    return { value: live.payout, profit: live.profit, ...words() }
  }
  return undefined
}
