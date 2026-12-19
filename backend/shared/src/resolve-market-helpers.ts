import { convertTxn } from 'common/db/convert'
import { APIError } from 'common/api/utils'
import { alreadyResolvedAnswerError, priceInputs } from 'common/api/answer-resolution'
import { Answer } from 'common/answer'
import { HOUSE_LIQUIDITY_PROVIDER_ID } from 'common/antes'
import { calculateUpdatedMetricsForContracts } from 'common/calculate-metrics'
import { getProbability } from 'common/calculate'
import { Contract, CPMMMultiContract, isMultiCpmm, MarketContract } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { LiquidityProvision } from 'common/liquidity-provision'
import { getPayouts, groupPayoutsByUser, Payout } from 'common/payouts'
import { LOAN_DAILY_INTEREST_RATE, MS_PER_DAY } from 'common/loans'
import { assertManaMarket } from './helpers/mana-market'
import { getLoanTrackingForContract } from './helpers/user-contract-loans'
import { CancelUniqueBettorBonusTxn, Txn } from 'common/txn'
import { User } from 'common/user'
import { sumExactlyIfPossible } from 'common/util/math'
import { removeUndefinedProps } from 'common/util/object'
import { groupBy, keyBy, mapValues, omit, sum, sumBy } from 'lodash'
import { trackPublicEvent } from 'shared/analytics'
import { recordContractEdit } from 'shared/record-contract-edit'
import { getResolutionEditKey } from 'shared/resolution-edit-key'
import { createContractResolvedNotifications } from './create-notification'
import { bulkUpdateContractMetricsQuery } from './helpers/user-contract-metrics'
import { afterCommand } from './coordinator/commands'
import { NO_OP_SQL } from './db/statements'
import { partialAnswerToRow } from './supabase/answers'
import { marketRevisionQuery, nextMarketRevision } from './market-revision'
import { createSupabaseDirectClient, SupabaseTransaction } from './supabase/init'
import {
  broadcastUserUpdates,
  bulkIncrementBalancesQuery,
  projectBalances,
  UserUpdate,
} from './supabase/users'
import { bulkInsertQuery, bulkUpdateQuery, updateDataQuery } from './supabase/utils'
import { insertTxnQuery, newTxn, TxnData, txnToRow } from './txn/run-txn'
import { getContractAndMetricsAndLiquidities, log } from './utils'
import {
  broadcastUpdatedAnswers,
  broadcastUpdatedContract,
  broadcastUpdatedMetrics,
} from './websockets/helpers'

export type ResolutionParams = {
  outcome: string
  probabilityInt?: number
  answerId?: string
  value?: number
  resolutions?: { [key: string]: number }
}

// The least liquidity payout a resolution notice tells its provider of.
const LIQUIDITY_PAYOUT_NOTICE_MIN = 0.001

export const resolveMarketHelper = async (
  unresolvedContract: MarketContract,
  resolver: User,
  creator: User,
  { value, resolutions, probabilityInt, outcome, answerId }: ResolutionParams,
  // Synchronous diagnostic observer for acquisition, transaction and post-commit
  // stages. It does not control reservation release or retries.
  onTransactionState?: (state: 'started' | 'committed') => void,
  // The caller's last check, on this transaction's read of the contract and
  // before anything is written: throw to resolve nothing. The F1 resolver uses
  // it so another answer resolved after its snapshot stops a podium payout.
  assertResolvable?: (contract: MarketContract, tx: SupabaseTransaction) => void | Promise<void>
) => {
  const pg = createSupabaseDirectClient()

  // In the write coordinator: every read, then the writes in one batch.
  const {
    resolvedContract,
    updatedContractMetrics,
    notifiedPayouts,
    updatedContractAttrs,
    userUpdates,
    answerUpdates,
    revision,
  } = await pg.tx(async (tx) => {
    onTransactionState?.('started')
    const { closeTime, id: contractId } = unresolvedContract
    const {
      contract: c,
      liquidities,
      contractMetrics,
    } = await getContractAndMetricsAndLiquidities(tx, unresolvedContract, answerId)
    assertManaMarket(c)
    const isIndieMC = isMultiCpmm(c) && !c.shouldAnswersSumToOne
    // Written with the resolution, and sent with each of its broadcasts.
    const revision = nextMarketRevision(c)

    unresolvedContract = c as MarketContract
    // Re-check the answer against this transaction's read of the contract:
    // the caller validated it against a snapshot taken outside the transaction.
    // An answer already resolved says what it was resolved to, even once the
    // whole market has, so a resolver racing another can show what stands.
    const answer = answerId && isIndieMC ? c.answers.find((a) => a.id === answerId) : undefined
    if (answer?.resolution) throw alreadyResolvedAnswerError(answer)
    if (unresolvedContract.isResolved) {
      throw new APIError(403, 'This market has already resolved')
    }
    if (answerId && isIndieMC) {
      if (!answer) throw new APIError(403, `${answerId} is not a valid answer ID`)
      if (answer.resolutionTime) throw new APIError(403, `${answerId} answer is already resolved`)
    }
    await assertResolvable?.(unresolvedContract, tx)

    const resolutionTime = Date.now()
    const newCloseTime = closeTime ? Math.min(closeTime, resolutionTime) : closeTime

    // Fetch loan tracking data for loan deduction calculation
    const loanTracking = await getLoanTrackingForContract(tx, contractId, answerId)

    const {
      resolutionProbability,
      payouts: basePayouts,
      traderPayouts,
      liquidityPayouts,
      withheldLiquidityRefund,
    } = getPayoutInfo(
      outcome,
      unresolvedContract,
      resolutions,
      probabilityInt,
      answerId,
      contractMetrics,
      liquidities,
      loanTracking
    )
    // Expected now and then: an answer listed after a subsidy had drizzled
    // into the older ones is cancelled. A large amount, or many in a row on
    // one market, is someone trying to be refunded a subsidy that the other
    // answers also pay out.
    if (withheldLiquidityRefund) {
      log.warn('Cancelled answer held less than its liquidity refunds', {
        contractId,
        answerId,
        resolverId: resolver.id,
        withheldLiquidityRefund,
      })
    }

    const payouts = basePayouts.filter((p) => p.payout !== 0)
    // Keep MKT resolution prob for consistency's sake
    const probBeforeResolution =
      outcome === 'MKT'
        ? resolutionProbability
        : unresolvedContract.mechanism === 'cpmm-1'
          ? unresolvedContract.prob
          : unresolvedContract.answers.find((a) => a.id === answerId)?.prob
    const newProb = outcome === 'YES' ? 1 : outcome === 'NO' ? 0 : probBeforeResolution
    let updatedContractAttrs: Partial<Contract> & { id: string } = removeUndefinedProps({
      id: unresolvedContract.id,
      isResolved: true,
      resolution: outcome,
      resolutionValue: value,
      resolutionTime,
      closeTime: newCloseTime,
      prob: newProb,
      resolutionProbability: probBeforeResolution,
      resolutions,
      resolverId: resolver.id,
      subsidyPool: 0,
      lastUpdatedTime: newCloseTime,
    })
    let updateAnswerAttrs: Partial<Answer> | undefined

    if (isMultiCpmm(unresolvedContract) && answerId) {
      // Only resolve the contract if all other answers are resolved.
      const allOtherAnswers = unresolvedContract.answers.filter((a) => a.id !== answerId)
      const allOtherAnswersResolved = allOtherAnswers.every((a) => a.resolution)

      const marketCancelled =
        allOtherAnswers.every((a) => a.resolution === 'CANCEL') && outcome === 'CANCEL'
      const finalResolution = marketCancelled ? 'CANCEL' : 'MKT'
      // Decrement contract's subsidyPool by this answer's share (divide by UNRESOLVED answers)
      const unresolvedAnswers = unresolvedContract.answers.filter((a) => !a.resolutionTime)
      const numUnresolved = unresolvedAnswers.length || 1
      const subsidyPoolShare = (unresolvedContract.subsidyPool ?? 0) / numUnresolved
      const newContractSubsidyPool = (unresolvedContract.subsidyPool ?? 0) - subsidyPoolShare
      if (allOtherAnswersResolved) {
        updatedContractAttrs = {
          ...updatedContractAttrs,
          resolution: finalResolution,
        }
      } else {
        // Only update subsidyPool when not fully resolved
        updatedContractAttrs = removeUndefinedProps({
          id: unresolvedContract.id,
          subsidyPool: newContractSubsidyPool,
        })
      }
      updateAnswerAttrs = removeUndefinedProps({
        resolution: outcome,
        resolutionTime,
        resolutionProbability: probBeforeResolution,
        prob: newProb,
        resolverId: resolver.id,
        resolutionRevision: nextResolutionRevision(
          unresolvedContract.answers.find((a) => a.id === answerId)
        ),
      }) as Partial<Answer>
      // We have to update the denormalized answer data on the contract for the updateContractMetrics call
      updatedContractAttrs = {
        ...updatedContractAttrs,
        answers: unresolvedContract.answers.map((a) =>
          a.id === answerId
            ? {
                ...a,
                ...updateAnswerAttrs,
              }
            : a
        ),
      } as Partial<CPMMMultiContract> & { id: string }
    } else if (isMultiCpmm(unresolvedContract) && updatedContractAttrs.isResolved) {
      updateAnswerAttrs = removeUndefinedProps({
        resolutionTime,
        resolverId: resolver.id,
      }) as Partial<Answer>
      // We have to update the denormalized answer data on the contract for the updateContractMetrics call
      updatedContractAttrs = {
        ...updatedContractAttrs,
        answers: unresolvedContract.answers.map((a) => ({
          ...a,
          ...updateAnswerAttrs,
          prob: resolutions ? (resolutions[a.id] ?? 0) / 100 : a.prob,
          resolutionProbability: a.prob,
          resolutionRevision: nextResolutionRevision(a),
        })),
      } as Partial<CPMMMultiContract> & { id: string }
    }

    const resolvedContract = {
      ...unresolvedContract,
      ...updatedContractAttrs,
    } as MarketContract

    // handle exploit where users can get negative payouts
    const negPayoutThreshold = resolvedContract.uniqueBettorCount < 100 ? -10 : -1000

    const userPayouts = groupPayoutsByUser(payouts)
    log('user payouts', { userPayouts })

    const negativePayouts = Object.values(userPayouts).filter((p) => p < negPayoutThreshold)

    log('negative payouts', { negativePayouts })

    // What the resolution writes on each answer. The pools aren't among them:
    // a resolution leaves them as they are.
    const answerUpdates: (Partial<Answer> & { id: string })[] =
      updateAnswerAttrs && answerId
        ? [
            removeUndefinedProps({
              id: answerId,
              ...updateAnswerAttrs,
              subsidyPool: 0,
            }),
          ]
        : updateAnswerAttrs && isMultiCpmm(resolvedContract)
          ? resolvedContract.answers.map((a) =>
              removeUndefinedProps({
                id: a.id,
                ...updateAnswerAttrs,
                prob: a.prob,
                // What an answer resolved before keeps: with its new
                // revision, an update says its whole resolution.
                resolution: a.resolution,
                resolutionProbability: a.resolutionProbability,
                resolutionRevision: a.resolutionRevision,
                subsidyPool: 0,
              })
            )
          : []
    // What a page is sent of each: that, and the pools and p its price is
    // computed from, so it never holds a new price with older pools.
    const answersById = isMultiCpmm(resolvedContract) ? keyBy(resolvedContract.answers, 'id') : {}
    const answerBroadcasts = answerUpdates.map((update) => {
      const answer = answersById[update.id]
      return answer ? { ...update, ...priceInputs(answer) } : update
    })
    const { metricsByContract } = calculateUpdatedMetricsForContracts(
      [{ contract: resolvedContract, metrics: contractMetrics }],
      isIndieMC
    )
    const updatedContractMetrics = metricsByContract[resolvedContract.id] ?? []
    const { balanceUpdatesQuery, insertTxnsQuery, balanceUpdates } = getPayUsersQueries(
      payouts,
      contractId,
      answerId,
      resolutionTime
    )
    const payoutUpdates = await projectBalances(tx, balanceUpdates)
    if (outcome === 'CANCEL' && !resolver.role) {
      checkForNegativeBalancesAndPayouts(payoutUpdates, balanceUpdates)
    }

    // TODO: we may want to support clawing back trader bonuses on MC markets too
    const undoBonus =
      !answerId && outcome === 'CANCEL'
        ? await getUndoUniqueBettorRewardsTxn(tx, resolvedContract)
        : undefined
    const undoBonusDeltas = undoBonus
      ? [
          {
            id: undoBonus.fromId,
            balance: -undoBonus.amount,
            totalDeposits: -undoBonus.amount,
          },
        ]
      : []
    // The balances once this resolution applies, to announce.
    const userUpdates = undoBonus
      ? await projectBalances(tx, [...balanceUpdates, ...undoBonusDeltas])
      : payoutUpdates

    // The market as this resolution found it, under this resolution's key and
    // in its transaction, so the record exists exactly when the resolution
    // does. It holds the pending subsidy the resolution took (the market's
    // pool and the answers open to share it, each answer's own), which is
    // what unresolving it puts back. The last read checks the key is free,
    // and the insert aborts the batch if another resolution holds it.
    await recordContractEdit(
      unresolvedContract,
      resolver.id,
      Object.keys(updatedContractAttrs ?? {}),
      getResolutionEditKey(answerId, resolutionTime),
      tx
    )

    log('updating contract & processing payouts', { updatedContractAttrs })
    await tx.multi(
      [
        bulkUpdateQuery('answers', ['id'], answerUpdates.map(partialAnswerToRow)),
        balanceUpdatesQuery,
        insertTxnsQuery,
        bulkIncrementBalancesQuery(undoBonusDeltas),
        undoBonus ? insertTxnQuery(undoBonus) : NO_OP_SQL,
        // The answers go to their own rows; the copy of them in the
        // market's data is denormalize-answers' alone.
        updateDataQuery(
          'contracts',
          'id',
          omit(updatedContractAttrs, 'answers') as Partial<Contract> & { id: string },
          { returning: false }
        ),
        bulkUpdateContractMetricsQuery(updatedContractMetrics),
        marketRevisionQuery(contractId, revision),
      ].join(';\n')
    )
    if (undoBonus) log(`Cancel Bonus txn for user: ${undoBonus.fromId} completed: ${undoBonus.id}`)

    // Who is told of their payout: everyone paid, but a provider whose
    // liquidity payout is under Ṁ0.001 is told of none of it, on any market,
    // binary ones included (as the owner wants: before LP shares, a binary
    // market left out only a whole winning pool under Ṁ0.001, and told a
    // provider of a smaller part of a larger one). Payouts that small are
    // paid now, and left out of the notice.
    const notifiedPayouts = [
      ...liquidityPayouts
        .filter((p) => p.payout >= LIQUIDITY_PAYOUT_NOTICE_MIN)
        .map((p) => ({ ...p, deposit: p.payout })),
      ...traderPayouts,
    ]

    return {
      resolvedContract,
      notifiedPayouts,
      updatedContractAttrs,
      userUpdates,
      updatedContractMetrics,
      answerUpdates: answerBroadcasts,
      revision,
    }
  })

  onTransactionState?.('committed')
  if (answerUpdates.length > 0)
    broadcastUpdatedAnswers(resolvedContract.id, answerUpdates, revision)
  // Not the market's answers, which the resolution read before an edit could
  // commit: each answer's update above says what the resolution changed.
  broadcastUpdatedContract(
    resolvedContract.visibility,
    omit(updatedContractAttrs, 'answers') as Partial<Contract> & { id: string },
    revision
  )
  broadcastUserUpdates(userUpdates)
  broadcastUpdatedMetrics(updatedContractMetrics)
  // Announced once the command is done, outside the write coordinator.
  afterCommand(async () => {
    const userPayoutsWithoutLoans = groupPayoutsByUser(notifiedPayouts)

    await trackPublicEvent(resolver.id, 'resolve market', {
      resolution: outcome,
      contractId: resolvedContract.id,
    })

    const userIdToContractMetric = keyBy(
      updatedContractMetrics.filter((m) =>
        answerId ? m.answerId === answerId : m.answerId == null
      ),
      'userId'
    )
    await createContractResolvedNotifications(
      resolvedContract,
      resolver,
      creator,
      outcome,
      probabilityInt,
      value,
      answerId,
      {
        userIdToContractMetric,
        userPayouts: userPayoutsWithoutLoans,
        creatorPayout: 0,
        resolutionProbability: resolvedContract.resolutionProbability,
        resolutions,
      }
    )
  })

  // The resolved answer's revision, when one answer was resolved: a resolver
  // racing another tells by it which of what it hears of the answer is newer.
  const resolutionRevision = answerUpdates.find((a) => a.id === answerId)?.resolutionRevision
  return { contract: resolvedContract, resolutionRevision, userUpdates }
}

/** An answer's resolution revision once it is resolved or unresolved again. */
export const nextResolutionRevision = (answer: Pick<Answer, 'resolutionRevision'> | undefined) =>
  (answer?.resolutionRevision ?? 0) + 1

const getPayoutInfo = (
  outcome: string | undefined,
  unresolvedContract: Contract,
  resolutions: { [key: string]: number } | undefined,
  probabilityInt: number | undefined,
  answerId: string | undefined,
  contractMetrics: ContractMetric[],
  liquidities: LiquidityProvision[],
  loanTracking?: {
    user_id: string
    contract_id: string
    answer_id: string | null
    loan_day_integral: number
    last_loan_update_time: number
  }[]
) => {
  // A partial resolution with no percentage pays out at the chance shown,
  // as getPayouts does; it is recorded too, so what the market shows is what
  // it paid out with.
  const resolutionProbability =
    probabilityInt !== undefined
      ? probabilityInt / 100
      : outcome === 'MKT'
        ? currentChance(unresolvedContract, answerId)
        : undefined

  const resolutionProbs = resolutions
    ? (() => {
        const total = sum(Object.values(resolutions))
        return mapValues(resolutions, (p) => p / total)
      })()
    : undefined

  // Calculate loan payouts with interest from loan tracking data
  const loanPayouts = getLoanPayoutsWithInterest(contractMetrics, loanTracking ?? [], answerId)

  // Calculate payouts using contract metrics instead of bets
  const { traderPayouts, liquidityPayouts, withheldLiquidityRefund } = getPayouts(
    outcome,
    unresolvedContract,
    contractMetrics,
    liquidities,
    resolutionProbs,
    resolutionProbability,
    answerId
  )

  const payoutsWithoutLoans = [
    ...liquidityPayouts.map((p) => ({ ...p, deposit: p.payout })),
    ...traderPayouts,
  ]

  const payouts = [...payoutsWithoutLoans, ...loanPayouts].filter((p) => p.payout !== 0)

  return {
    payoutsWithoutLoans,
    contractMetrics,
    resolutionProbs,
    resolutionProbability,
    payouts,
    traderPayouts,
    liquidityPayouts,
    withheldLiquidityRefund,
  }
}

type LoanTrackingData = {
  user_id: string
  contract_id: string
  answer_id: string | null
  loan_day_integral: number
  last_loan_update_time: number
}

const getLoanPayoutsWithInterest = (
  contractMetrics: ContractMetric[],
  loanTracking: LoanTrackingData[],
  answerId?: string
): Payout[] => {
  const now = Date.now()
  // Include metrics with either free loans or margin loans
  const metricsWithLoans = contractMetrics
    .filter((metric) => (metric.loan ?? 0) > 0 || (metric.marginLoan ?? 0) > 0)
    .filter((metric) => (answerId ? metric.answerId === answerId : true))

  const trackingByKey = keyBy(loanTracking, (t) => `${t.user_id}-${t.answer_id ?? ''}`)

  const metricsByUser = groupBy(metricsWithLoans, (metric) => metric.userId)

  const loansByUser = mapValues(metricsByUser, (metrics) =>
    sumBy(metrics, (metric) => {
      const freeLoan = metric.loan ?? 0
      const marginLoan = metric.marginLoan ?? 0

      if (freeLoan === 0 && marginLoan === 0) return 0

      const key = `${metric.userId}-${metric.answerId ?? ''}`
      const tracking = trackingByKey[key]

      // Free loan (loan field) - never has interest
      const freeLoanDeduction = -freeLoan

      // Margin loan (marginLoan field) - has interest
      let marginLoanDeduction = -marginLoan
      if (marginLoan > 0 && tracking) {
        // Finalize the integral up to now
        const daysSinceLastUpdate = (now - tracking.last_loan_update_time) / MS_PER_DAY
        const finalIntegral = tracking.loan_day_integral + marginLoan * daysSinceLastUpdate

        // Calculate interest only on margin loan
        const interest = finalIntegral * LOAN_DAILY_INTEREST_RATE
        marginLoanDeduction = -(marginLoan + interest)
      }

      return freeLoanDeduction + marginLoanDeduction
    })
  )

  return Object.entries(loansByUser).map(([userId, payout]) => ({
    userId,
    payout,
  }))
}

// The creator's new-trader bonuses on a Market that is cancelled, taken
// back: the txn that does it, or none if there were none.
async function getUndoUniqueBettorRewardsTxn(pg: SupabaseTransaction, contract: Contract) {
  const bonusTxnsOnThisContract = await pg.map<Txn>(
    `select * from txns where category = 'UNIQUE_BETTOR_BONUS'
      and to_id = $1
      and data ->> '$.data.contractId' = $2`,
    [contract.creatorId, contract.id],
    convertTxn
  )

  log('total bonusTxnsOnThisContract ' + bonusTxnsOnThisContract.length)
  const totalBonusAmount = sumBy(bonusTxnsOnThisContract, (txn) => txn.amount)
  log('totalBonusAmount to be withdrawn ' + totalBonusAmount)

  if (totalBonusAmount === 0) {
    log('No bonus to cancel')
    return undefined
  }

  return newTxn({
    fromId: contract.creatorId,
    fromType: 'USER',
    toId: HOUSE_LIQUIDITY_PROVIDER_ID,
    toType: 'BANK',
    amount: totalBonusAmount,
    token: 'M$',
    category: 'CANCEL_UNIQUE_BETTOR_BONUS',
    data: {
      contractId: contract.id,
    },
  } as Omit<CancelUniqueBettorBonusTxn, 'id' | 'createdTime'>)
}

const getPayUsersQueries = (
  payouts: Payout[],
  contractId: string,
  answerId: string | undefined,
  // Of the resolution paying out, recorded on each payout so that unresolving
  // it takes back these payouts and no others.
  resolutionTime?: number
) => {
  const mergedPayouts = checkAndMergePayouts(payouts)
  const payoutStartTime = Date.now()

  const balanceUpdates: {
    id: string
    balance?: number
    totalDeposits?: number
  }[] = []
  const txns: TxnData[] = []

  for (const { userId, payout, deposit } of mergedPayouts) {
    balanceUpdates.push({
      id: userId,
      balance: payout,
      totalDeposits: deposit ?? 0,
    })

    txns.push({
      category: 'CONTRACT_RESOLUTION_PAYOUT',
      fromType: 'CONTRACT',
      fromId: contractId,
      toType: 'USER',
      toId: userId,
      amount: payout,
      token: 'M$',
      data: removeUndefinedProps({
        deposit: deposit ?? 0,
        payoutStartTime,
        answerId,
        resolutionTime,
      }),
      description: 'Contract payout for resolution: ' + contractId,
    })
  }

  const balanceUpdatesQuery = bulkIncrementBalancesQuery(balanceUpdates)
  const insertTxnsQuery = bulkInsertQuery('txns', txns.map(txnToRow), false)

  return { balanceUpdatesQuery, insertTxnsQuery, balanceUpdates }
}

const checkAndMergePayouts = (payouts: Payout[]) => {
  for (const { payout, deposit } of payouts) {
    if (!isFinite(payout)) {
      throw new Error('Payout is not finite: ' + payout)
    }
    if (deposit !== undefined && !isFinite(deposit)) {
      throw new Error('Deposit is not finite: ' + deposit)
    }
  }

  // Each user's payouts added up exactly (sumExactlyIfPossible), so that a
  // large trading payout or loan, or a cancellation's large rows, can't
  // round away a small change in what else they are paid: the sum is off
  // by half an ulp of itself at most.
  const groupedPayouts = groupBy(payouts, 'userId')
  return Object.values(
    mapValues(groupedPayouts, (payouts, userId) => ({
      userId,
      payout: sumExactlyIfPossible(payouts.map((p) => p.payout)),
      deposit: sumExactlyIfPossible(payouts.map((p) => p.deposit ?? 0)),
    }))
  ).filter((p) => p!.payout !== 0 || p!.deposit !== 0)
}

export const checkForNegativeBalancesAndPayouts = (
  userUpdates: UserUpdate[],
  balanceDeltas: {
    id: string
    balance?: number
  }[]
) => {
  const negativeBalanceUsers = userUpdates.filter(
    (user) => user.balance !== undefined && user.balance < 0
  )
  // Only throw error if the balance update itself is below -1000
  const significantNegativeUpdatesOnNegativeBalanceUsers = negativeBalanceUsers.filter((user) => {
    const delta = balanceDeltas.find((d) => d.id === user.id)
    return delta && delta.balance !== undefined && delta.balance < -1000
  })

  if (significantNegativeUpdatesOnNegativeBalanceUsers.length > 0) {
    throw new APIError(
      400,
      'Resolving this way would leave some members with large negative balances. Ask a Mod for help resolving this market.'
    )
  }
}

// The chance a market, or an independent answer of one, shows now.
const currentChance = (contract: Contract, answerId: string | undefined) => {
  if (contract.mechanism === 'cpmm-1') return getProbability(contract)
  if (isMultiCpmm(contract) && !contract.shouldAnswersSumToOne && answerId)
    return contract.answers.find((a) => a.id === answerId)?.prob
  return undefined
}
