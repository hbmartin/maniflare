import { convertAnswer } from 'common/db/convert'
import { APIError, type APIHandler } from './helpers/endpoint'
import { assertCanTrade } from './helpers/bets'
import { Bet, getNewBetId } from 'common/bet'
import { computeRebalance } from 'common/rebalance'
import { ContractMetric } from 'common/contract-metric'
import { MarketContract, isMultiCpmm } from 'common/contract'
import { noFees } from 'common/fees'
import { calculateLoanWithInterest } from 'common/loans'
import { EPSILON } from 'common/util/math'
import { removeUndefinedProps } from 'common/util/object'
import { randomString } from 'common/util/random'
import { keyBy, sumBy } from 'lodash'
import { insertTxnQuery, newTxn } from 'shared/txn/run-txn'
import {
  getLoanTrackingRows,
  upsertLoanTrackingQuery,
  LoanTrackingRow,
} from 'shared/helpers/user-contract-loans'
import {
  bulkUpdateContractMetricsQuery,
  bulkUpdateUserMetricsWithNewBetsOnly,
} from 'shared/helpers/user-contract-metrics'
import { bulkInsertBetsQuery } from 'shared/supabase/bets'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  broadcastUserUpdates,
  bulkIncrementBalancesQuery,
  projectBalances,
} from 'shared/supabase/users'
import { getContract, log } from 'shared/utils'
import {
  broadcastNewBets,
  broadcastUpdatedMetrics,
} from 'shared/websockets/helpers'

export const rebalancePosition: APIHandler<
  'market/:contractId/rebalance'
> = async (props, auth) => {
  const { contractId } = props
  const userId = auth.uid
  const pg = createSupabaseDirectClient()

  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found.')
  if (!isMultiCpmm(contract) || !contract.shouldAnswersSumToOne) {
    throw new APIError(
      400,
      'Rebalance is only supported on sum-to-one multi-choice markets.'
    )
  }
  await assertCanTrade(pg, userId, contract, auth.creds.kind === 'key')

  // In the write coordinator: reads, then the rebalance in one batch.
  const { result } = await rebalanceInTransaction(
    pg,
    userId,
    contract as MarketContract
  )
  return result
}

const rebalanceInTransaction = async (
  pg: ReturnType<typeof createSupabaseDirectClient>,
  userId: string,
  contract: MarketContract
) => {
  return pg.tx(async (tx) => {
    const contractId = contract.id
    const [metricRows, answerRows, userRows] = await tx.multi(
      `select data, margin_loan, loan from user_contract_metrics
         where contract_id = $1 and user_id = $2;
       select * from answers where contract_id = $1 order by "index";
       select balance from users where id = $2;`,
      [contractId, userId]
    )
    const contractMetrics: ContractMetric[] = metricRows.map(
      (r: {
        data: ContractMetric
        loan: number | null
        margin_loan: number | null
      }) => ({
        ...r.data,
        loan: r.loan ?? r.data.loan ?? 0,
        marginLoan: r.margin_loan ?? r.data.marginLoan ?? 0,
      })
    )
    const answers = answerRows.map(convertAnswer)
    if (answers.length < 2) {
      throw new APIError(400, 'Market has fewer than two answers.')
    }
    if (userRows.length === 0) {
      throw new APIError(404, 'User not found.')
    }
    // Markets here are in mana only.
    const preBalance = Number(userRows[0].balance)

    const answerIds = answers.map((a) => a.id)
    const perAnswerMetrics = contractMetrics.filter((m) => m.answerId != null)
    const metricByAnswer = Object.fromEntries(
      perAnswerMetrics.map((m) => [m.answerId!, m])
    )
    const yesShares: Record<string, number> = {}
    const noShares: Record<string, number> = {}
    for (const id of answerIds) {
      const m = metricByAnswer[id]
      yesShares[id] = m?.totalShares['YES'] ?? 0
      noShares[id] = m?.totalShares['NO'] ?? 0
    }

    const rebalance = computeRebalance({ answerIds, yesShares, noShares })
    const { minShares, cashRedeemed, yesDelta, noDelta } = rebalance

    const hasAnyDelta = answerIds.some(
      (id) => yesDelta[id] !== 0 || noDelta[id] !== 0
    )
    if (!hasAnyDelta) {
      log(`rebalance-position no-op for ${userId} on ${contractId}`)
      return {
        result: {
          cashRedeemed: 0,
          minShares: 0,
          betCount: 0,
          loanPaid: 0,
          interestPaid: 0,
        },
      }
    }

    const now = Date.now()

    const trackingByAnswer = keyBy(
      await getLoanTrackingRows(tx, userId, [contractId]),
      (row) => row.answer_id ?? ''
    )
    const freeLoanPaid = sumBy(perAnswerMetrics, (metric) => metric.loan ?? 0)
    const marginLoans = perAnswerMetrics
      .filter((metric) => (metric.marginLoan ?? 0) > 0)
      .map((metric) =>
        calculateLoanWithInterest(
          metric,
          trackingByAnswer[metric.answerId!],
          now
        )
      )
    const marginPrincipalPaid = sumBy(marginLoans, 'principal')
    const interestPaid = sumBy(marginLoans, (loan) =>
      Math.max(0, loan.interest)
    )
    const loanPaid = freeLoanPaid + marginPrincipalPaid
    const repayment = loanPaid + interestPaid

    if (repayment > 0 && preBalance + cashRedeemed + EPSILON < repayment) {
      throw new APIError(
        403,
        'Insufficient balance to cover loan repayment on rebalance.'
      )
    }

    const loanTrackingUpdates: Omit<LoanTrackingRow, 'id'>[] = marginLoans.map(
      (loan) => ({
        user_id: userId,
        contract_id: contractId,
        answer_id: loan.answerId ?? null,
        loan_day_integral: 0,
        last_loan_update_time: now,
      })
    )

    const betGroupId = randomString(12)
    const answersById = Object.fromEntries(answers.map((a) => [a.id, a]))
    const bets: Bet[] = []
    for (const id of answerIds) {
      const answer = answersById[id]
      const p = answer.prob
      if (noDelta[id] !== 0) {
        bets.push(
          removeUndefinedProps({
            id: getNewBetId(),
            userId,
            contractId,
            answerId: id,
            createdTime: now,
            amount: noDelta[id] * (1 - p),
            shares: noDelta[id],
            outcome: 'NO',
            probBefore: p,
            probAfter: p,
            fees: noFees,
            isRedemption: true,
            isRebalance: true,
            visibility: contract.visibility,
            betGroupId,
          }) as Bet
        )
      }
      if (yesDelta[id] !== 0) {
        bets.push(
          removeUndefinedProps({
            id: getNewBetId(),
            userId,
            contractId,
            answerId: id,
            createdTime: now,
            amount: yesDelta[id] * p,
            shares: yesDelta[id],
            outcome: 'YES',
            probBefore: p,
            probAfter: p,
            fees: noFees,
            isRedemption: true,
            isRebalance: true,
            visibility: contract.visibility,
            betGroupId,
          }) as Bet
        )
      }
    }

    const updatedMetrics = (
      await bulkUpdateUserMetricsWithNewBetsOnly(
        tx,
        bets,
        contractMetrics,
        false
      )
    ).map((metric) => ({ ...metric, loan: 0, marginLoan: 0 }))
    const balanceUpdate = { id: userId, balance: cashRedeemed - repayment }
    const userUpdates = await projectBalances(tx, [balanceUpdate])

    await tx.runStatements([
      bulkIncrementBalancesQuery([balanceUpdate]),
      bulkInsertBetsQuery(bets),
      bulkUpdateContractMetricsQuery(updatedMetrics),
      upsertLoanTrackingQuery(loanTrackingUpdates),
      ...(repayment > 0
        ? [
            insertTxnQuery(
              newTxn({
                fromId: userId,
                fromType: 'USER',
                toId: 'BANK',
                toType: 'BANK',
                amount: repayment,
                token: 'M$',
                category: 'LOAN_PAYMENT',
                data: {
                  contractId,
                  amountRepaid: repayment,
                  marginRepaid: marginPrincipalPaid + interestPaid,
                  freeLoanRepaid: freeLoanPaid,
                  interestRepaid: interestPaid,
                },
              })
            ),
          ]
        : []),
    ])
    tx.afterCommit(() => {
      broadcastUserUpdates(userUpdates)
      broadcastUpdatedMetrics(updatedMetrics)
      broadcastNewBets(contractId, contract.visibility, bets)
    })

    log(
      `rebalance-position ${userId} on ${contractId}: redeemed ${minShares} shares for ${cashRedeemed} ${contract.token}, loan repaid ${loanPaid} plus ${interestPaid} interest, ${bets.length} synthetic bets`
    )

    return {
      result: {
        cashRedeemed,
        minShares,
        betCount: bets.length,
        loanPaid,
        interestPaid,
      },
    }
  })
}
