import { isEqual } from 'lodash'

import {
  fetchContractBetDataAndValidate,
  getMakerIdsFromBetResult,
  getUserBalancesAndMetrics,
} from 'api/helpers/bets'
import { onCreateBets } from 'api/on-create-bet'
import { Answer } from 'common/answer'
import { LimitBet } from 'common/bet'
import { MS_PER_DAY } from 'common/loans'
import { MarketContract, isMultiCpmm } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { isCpmmDegenerateStateError } from 'common/calculate-cpmm'
import { getCpmmMultiSellBetInfo, getCpmmSellBetInfo } from 'common/sell-bet'
import { floatingLesserEqual } from 'common/util/math'
import { randomString } from 'common/util/random'
import { trackPublicAuditBetEvent } from 'shared/audit-events'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { NO_OP_SQL } from 'shared/db/statements'
import {
  getLoanTrackingRows,
  upsertLoanTrackingQuery,
} from 'shared/helpers/user-contract-loans'
import {
  createSupabaseDirectClient,
  type SupabaseDirectClient,
} from 'shared/supabase/init'
import { log } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'
import { executeBetResults } from './place-bet'

const calculateSellResult = (
  contract: MarketContract,
  answers: Answer[] | undefined,
  unfilledBets: LimitBet[],
  balanceByUserId: Record<string, number>,
  answerId: string | undefined,
  outcome: 'YES' | 'NO',
  shares: number | undefined,
  contractMetric: ContractMetric
) => {
  const { mechanism } = contract
  const { totalShares: sharesByOutcome } = contractMetric
  // Include both free loans and margin loans in total loan amount
  const loanAmount =
    (contractMetric.loan ?? 0) + (contractMetric.marginLoan ?? 0)

  const maxShares = sharesByOutcome[outcome]
  const sharesToSell = shares ?? maxShares

  // A dust or floating-point-negative position (e.g. -4.44e-16) is not a real
  // holding; feeding it into the sum-to-one arbitrage produces a NaN probability.
  if (!maxShares || floatingLesserEqual(maxShares, 0))
    throw new APIError(403, `You don't have any ${outcome} shares to sell.`)

  if (!floatingLesserEqual(sharesToSell, maxShares))
    throw new APIError(400, `You can only sell up to ${maxShares} shares.`)

  const soldShares = Math.min(sharesToSell, maxShares)

  if (floatingLesserEqual(soldShares, 0))
    throw new APIError(400, `Must sell a positive number of ${outcome} shares.`)
  const saleFrac = soldShares / maxShares
  let loanPaid = saleFrac * loanAmount
  if (!isFinite(loanPaid)) loanPaid = 0

  let answer
  if (
    mechanism === 'cpmm-1' ||
    (isMultiCpmm(contract) && !contract.shouldAnswersSumToOne)
  ) {
    if (answerId) {
      answer = answers?.find((a) => a.id === answerId)
      if (!answer) {
        throw new APIError(400, 'Could not find answer ' + answerId)
      }
      if (answer.resolution) {
        throw new APIError(403, 'Answer is resolved and cannot be bet on')
      }
    }
    return {
      otherBetResults: [],
      ...getCpmmSellBetInfo(
        soldShares,
        outcome,
        contract,
        unfilledBets,
        balanceByUserId,
        loanPaid,
        answer
      ),
    }
  } else {
    if (!answers) throw new APIError(404, 'Should have fetched answers...')

    const answer = answers.find((a) => a.id === answerId)
    if (!answer) throw new APIError(404, 'Answer not found')
    if (answers.length < 2)
      throw new APIError(
        403,
        'Cannot bet until at least two answers are added.'
      )

    let multiSellInfo
    try {
      multiSellInfo = getCpmmMultiSellBetInfo(
        contract,
        answers,
        answer,
        soldShares,
        outcome,
        undefined,
        unfilledBets,
        balanceByUserId,
        loanPaid
      )
    } catch (e) {
      // On a NaN-probability failure in the sum-to-one arbitrage, log the full
      // read-time pool state for diagnosis, then rethrow unchanged.
      if (isCpmmDegenerateStateError(e)) {
        log.error('Sell arbitrage failed on degenerate pool state', {
          contractId: contract.id,
          mechanism: contract.mechanism,
          answerId,
          outcome,
          requestedShares: shares,
          soldShares,
          maxShares,
          userTotalShares: sharesByOutcome,
          unfilledBetCount: unfilledBets.length,
          error: e.message,
          answers: answers.map((a) => ({
            id: a.id,
            poolYes: a.poolYes,
            poolNo: a.poolNo,
            prob: a.prob,
            resolution: a.resolution,
            totalLiquidity: a.totalLiquidity,
            degenerate:
              !(a.poolYes > 0) ||
              !(a.poolNo > 0) ||
              !isFinite(a.poolYes) ||
              !isFinite(a.poolNo),
          })),
        })
      }
      throw e
    }

    return {
      newP: 0.5,
      ...multiSellInfo,
    }
  }
}

/**
 * Sells shares, or an Admin sells them for a User. Runs in the write
 * coordinator: reads, then the sale, committed in one batch.
 */
export const sellShares: APIHandler<'market/:contractId/sell'> = async (
  props,
  auth
) => {
  const {
    contractId,
    shares,
    outcome,
    answerId,
    deterministic,
    sellForUserId,
  } = props
  if (sellForUserId) throwErrorIfNotAdmin(auth)
  const uid = sellForUserId || auth.uid
  const isApi = auth.creds.kind === 'key'
  const pg = createSupabaseDirectClient()
  const oppositeOutcome = outcome === 'YES' ? 'NO' : 'YES'
  const {
    user,
    contract,
    answers,
    balanceByUserId,
    unfilledBets,
    contractMetrics: fetchedMetrics,
  } = await fetchContractBetDataAndValidate(
    pg,
    { ...props, amount: undefined, outcome: oppositeOutcome },
    uid,
    isApi,
    !!sellForUserId
  )
  const ownMetric = fetchedMetrics.find(
    (m) => m.answerId == answerId && m.userId === uid
  )
  if (!ownMetric)
    throw new APIError(403, `You don't have any ${outcome} shares to sell.`)
  const firstResult = calculateSellResult(
    contract,
    answers,
    unfilledBets,
    balanceByUserId,
    answerId,
    outcome,
    shares,
    ownMetric
  )
  // The metrics of the seller and of the makers whose orders the sale fills.
  const { contractMetrics } = await getUserBalancesAndMetrics(
    pg,
    [uid, ...getMakerIdsFromBetResult(firstResult)],
    contract,
    answerId
  )
  const userMetric = contractMetrics.find(
    (m) => m.answerId == answerId && m.userId === uid
  )
  if (!userMetric)
    throw new APIError(403, `You don't have any ${outcome} shares to sell.`)
  const newBetResult = isEqual(userMetric, ownMetric)
    ? firstResult
    : calculateSellResult(
        contract,
        answers,
        unfilledBets,
        balanceByUserId,
        answerId,
        outcome,
        shares,
        userMetric
      )
  log(`Calculated sale information for ${user.username} - auth ${uid}.`)

  const loanTrackingQuery = await marginLoanTrackingQuery(
    pg,
    uid,
    contractId,
    answerId,
    userMetric,
    -(newBetResult.newBet.loanAmount ?? 0)
  )

  const result = await pg.tx(async (tx) => {
    const betResult = await executeBetResults(
      tx,
      [newBetResult],
      contract,
      user,
      undefined, // creator - not needed for sells (no unique bettor bonus)
      isApi,
      contractMetrics,
      { betGroupId: randomString(12), deterministic }
    )
    await tx.multi(loanTrackingQuery)
    return betResult
  })

  const { newBet, betId } = result
  if (sellForUserId) {
    trackPublicAuditBetEvent(
      auth.uid,
      'admin_sell_shares',
      props.contractId,
      betId,
      {
        sellForUserId,
      }
    )
  }

  return {
    result: { ...newBet, betId },
    continue: () => onCreateBets(result),
  }
}

/**
 * The loan tracking a sale changes when it repays part of a margin loan:
 * the loan-day integral, finalized to now and cut by the share repaid.
 */
export const marginLoanTrackingQuery = async (
  pg: SupabaseDirectClient,
  uid: string,
  contractId: string,
  answerId: string | undefined,
  metric: ContractMetric,
  loanRepayment: number
) => {
  const marginLoanBefore = metric.marginLoan ?? 0
  if (marginLoanBefore <= 0 || loanRepayment <= 0) return NO_OP_SQL
  // How much of the repayment went to the margin loan (proportional split)
  const totalLoanBefore = (metric.loan ?? 0) + marginLoanBefore
  const marginLoanRepaid = (loanRepayment * marginLoanBefore) / totalLoanBefore
  if (marginLoanRepaid <= 0) return NO_OP_SQL

  const now = Date.now()
  const loanTracking = await getLoanTrackingRows(pg, uid, [contractId])
  const tracking = loanTracking.find(
    (t) => (t.answer_id ?? '') === (answerId ?? '')
  )
  // Finalize the integral up to now
  const lastUpdate = tracking?.last_loan_update_time ?? now
  const finalIntegral =
    (tracking?.loan_day_integral ?? 0) +
    (marginLoanBefore * (now - lastUpdate)) / MS_PER_DAY
  // Reduce integral proportionally based on repayment
  const repaymentRatio = Math.min(1, marginLoanRepaid / marginLoanBefore)
  const newIntegral = finalIntegral * (1 - repaymentRatio)
  log(
    `Updating loan tracking for ${uid} on ${contractId}: integral ${
      tracking?.loan_day_integral ?? 0
    } -> ${newIntegral}`
  )
  return upsertLoanTrackingQuery([
    {
      user_id: uid,
      contract_id: contractId,
      answer_id: answerId ?? null,
      loan_day_integral: Math.max(0, newIntegral),
      last_loan_update_time: now,
    },
  ])
}
