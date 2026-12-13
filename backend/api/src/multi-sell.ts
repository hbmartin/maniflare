import { convertBet } from 'common/db/convert'
import {
  assertCanTrade,
  getUnfilledBetsAndUserBalances,
} from 'api/helpers/bets'
import { onCreateBets } from 'api/on-create-bet'
import { executeBetResults } from 'api/place-bet'
import {
  assertMultiSellPools,
  MultiSellPricingError,
  poolsAfterResults,
} from 'common/calculate-cpmm-arbitrage'
import { isSummary } from 'common/contract-metric'
import { isMultiCpmm } from 'common/contract'
import { getCpmmMultiSellSharesInfo } from 'common/sell-bet'
import * as crypto from 'crypto'
import { floatingGreater } from 'common/util/math'
import { groupBy, keyBy, mapValues, pick, sumBy, uniq } from 'lodash'
import { NO_OP_SQL } from 'shared/db/statements'
import { getContractMetrics } from 'shared/helpers/user-contract-metrics'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getContract, getUser, log } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'
import { marginLoanTrackingQuery } from './sell-shares'

/**
 * Sells shares in several answers of a sums-to-one Market at once. Runs in
 * the write coordinator: reads, then every leg, committed in one batch.
 */
export const multiSell: APIHandler<'multi-sell'> = async (props, auth) => {
  const { contractId, answerIds, deterministic, requireAllAnswers } = props
  const { uid } = auth
  const isApi = auth.creds.kind === 'key'
  const pg = createSupabaseDirectClient()

  const user = await getUser(uid)
  if (!user) throw new APIError(401, 'Your account was not found')

  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found')
  await assertCanTrade(pg, uid, contract, isApi)
  if (!isMultiCpmm(contract) || !('shouldAnswersSumToOne' in contract))
    throw new APIError(400, 'Contract type/mechanism not supported')
  // Selling every answer at once redeems full sets at M$1 each, which is
  // only sound when the answers are constrained to sum to one. On an
  // independent market the answer probabilities can add up to less than 1,
  // so this would pay out more than the shares are worth. Sell answers on
  // independent markets one at a time via /market/:contractId/sell instead.
  if (!contract.shouldAnswersSumToOne)
    throw new APIError(
      400,
      'Multi-sell is only supported on markets whose answers sum to one. Sell each answer individually instead.'
    )

  const answersRequested = contract.answers.filter((a) =>
    answerIds.includes(a.id)
  )
  if (answersRequested.length !== uniq(answerIds).length)
    throw new APIError(400, 'Some of those answers are not in this market')

  // The whole book, not just the sold answers' orders: the sale buys YES in
  // every other answer and NO in all of them, so it moves every pool and
  // fills orders resting on any answer, as sell-shares does.
  const {
    unfilledBets,
    balanceByUserId: balancesByUserId,
    contractMetrics: makerMetrics,
  } = await getUnfilledBetsAndUserBalances(pg, contract, uid)
  const allMyMetrics = await getContractMetrics(
    pg,
    [uid],
    contractId,
    contract.answers.map((a) => a.id),
    true
  )
  const contractMetrics = [...makerMetrics, ...allMyMetrics]

  const userBets = await pg.map(
    `select * from contract_bets
      where user_id = $1 and contract_id = $2 and answer_id in ($3:list)`,
    [uid, contractId, answersRequested.map((a) => a.id)],
    convertBet
  )

  const loanAmountByAnswerId = mapValues(
    keyBy(
      allMyMetrics.filter((m) => !isSummary(m)),
      'answerId'
    ),
    // Include both free loans and margin loans
    (m) => (m.loan ?? 0) + (m.marginLoan ?? 0)
  )

  const nonRedemptionBetsByAnswerId = groupBy(
    userBets.filter((bet) => bet.shares !== 0),
    (bet) => bet.answerId
  )
  const sharesByAnswerId = mapValues(nonRedemptionBetsByAnswerId, (bets) =>
    sumBy(bets, (b) => b.shares)
  )
  // A quote includes only saleable answers. Require every quoted answer to
  // remain saleable so a stale quote cannot settle a different set of answers.
  const answersToSell = answersRequested.filter((answer) =>
    floatingGreater(sharesByAnswerId[answer.id] ?? 0, 0)
  )
  if (requireAllAnswers && answersToSell.length !== answersRequested.length)
    throw new APIError(
      409,
      'Your positions changed. Refresh the market and review a new quote.'
    )
  // API callers can include positive rounding dust, which is skipped. A
  // missing or nonpositive holding still invalidates the request.
  if (answersRequested.some((answer) => !(sharesByAnswerId[answer.id] > 0)))
    throw new APIError(400, 'You have no shares in one of those answers.')
  if (!answersToSell.length)
    throw new APIError(400, 'You have no shares to sell in those answers.')
  const betsToSellByAnswerId = pick(
    nonRedemptionBetsByAnswerId,
    answersToSell.map((a) => a.id)
  )

  const unpriceable = () =>
    new APIError(
      403,
      "This sale can't be priced accurately at these odds. Try selling each answer on its own."
    )
  let betResults: ReturnType<typeof getCpmmMultiSellSharesInfo>
  try {
    betResults = getCpmmMultiSellSharesInfo(
      contract,
      betsToSellByAnswerId,
      unfilledBets,
      balancesByUserId,
      loanAmountByAnswerId
    )
    assertMultiSellPools(contract.answers, poolsAfterResults(betResults))
  } catch (e) {
    if (e instanceof MultiSellPricingError) {
      log.warn('Multi-sell legs would not back the sale', {
        contractId,
        error: e.message,
      })
      throw unpriceable()
    }
    throw e
  }
  log(`Calculated new bet information for ${user.username} - auth ${uid}.`)

  // Margin loans the sale repays: their loan tracking, read before writing.
  const loanTrackingQueries = await Promise.all(
    answersToSell.map((answer) => {
      const metric = allMyMetrics.find((m) => m.answerId === answer.id)
      const answerBetResult = betResults.find(
        (br) => br.newBet.answerId === answer.id
      )
      if (!metric || !answerBetResult) return NO_OP_SQL
      return marginLoanTrackingQuery(
        pg,
        uid,
        contractId,
        answer.id,
        metric,
        -(answerBetResult.newBet.loanAmount ?? 0)
      )
    })
  )

  const betGroupId = crypto.randomBytes(12).toString('hex')
  const result = await pg.tx(async (tx) => {
    const result = await executeBetResults(
      tx,
      betResults,
      contract,
      user,
      undefined, // creator - not needed for sells (no unique bettor bonus)
      isApi,
      contractMetrics,
      { betGroupId, deterministic, multi: 'sell' }
    )
    await tx.multi(loanTrackingQueries.join(';\n'))
    return result
  })

  return {
    result: result.legs.map(({ newBet, betId }) => ({
      ...newBet,
      betId,
      betGroupId,
    })),
    continue: () => onCreateBets({ ...result, reloadMetrics: true }),
  }
}
