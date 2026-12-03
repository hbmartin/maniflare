import { convertBet } from 'common/db/convert'
import { getUnfilledBetsAndUserBalances } from 'api/helpers/bets'
import { onCreateBets } from 'api/on-create-bet'
import { executeBetResults } from 'api/place-bet'
import {
  cpmmMultiTradeMissesSumToOne,
  poolsAfterResults,
} from 'common/calculate-cpmm-arbitrage'
import { isSummary } from 'common/contract-metric'
import { isMultiCpmm } from 'common/contract'
import { getCpmmMultiSellSharesInfo } from 'common/sell-bet'
import * as crypto from 'crypto'
import { groupBy, keyBy, mapValues, sumBy } from 'lodash'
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
  const { contractId, answerIds, deterministic } = props
  const { uid } = auth
  const isApi = auth.creds.kind === 'key'
  const pg = createSupabaseDirectClient()

  const user = await getUser(uid)
  if (!user) throw new APIError(401, 'Your account was not found')

  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found')
  const { closeTime, isResolved } = contract
  if (closeTime && Date.now() > closeTime)
    throw new APIError(403, 'Trading is closed.')
  if (isResolved) throw new APIError(403, 'Market is resolved.')
  if (contract.creatorBannedFromBetting && uid === contract.creatorId) {
    throw new APIError(
      403,
      'You have blocked yourself from betting on this market. Contact a moderator if you need this reversed.'
    )
  }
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

  const answersToSell = contract.answers.filter((a) => answerIds.includes(a.id))
  if (!answersToSell) throw new APIError(404, 'Answers not found')

  const unfilledBetsAndBalances = await Promise.all(
    answersToSell.map((answer) =>
      getUnfilledBetsAndUserBalances(pg, contract, uid, answer.id)
    )
  )
  const unfilledBets = unfilledBetsAndBalances.flatMap((b) => b.unfilledBets)
  let balancesByUserId: Record<string, number> = {}
  unfilledBetsAndBalances.forEach((b) => {
    balancesByUserId = { ...balancesByUserId, ...b.balanceByUserId }
  })
  const allMyMetrics = await getContractMetrics(
    pg,
    [uid],
    contractId,
    contract.answers.map((a) => a.id),
    true
  )
  const contractMetrics = [
    ...(unfilledBetsAndBalances.flatMap((b) => b.contractMetrics) ?? []),
    ...allMyMetrics,
  ]

  const userBets = await pg.map(
    `select * from contract_bets
      where user_id = $1 and contract_id = $2 and answer_id in ($3:list)`,
    [uid, contractId, answersToSell.map((a) => a.id)],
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
  const minShares = Math.min(...Object.values(sharesByAnswerId))

  if (minShares === 0)
    throw new APIError(
      400,
      `You specified an answer to sell in which you have 0 shares.`
    )

  const betResults = getCpmmMultiSellSharesInfo(
    contract,
    nonRedemptionBetsByAnswerId,
    unfilledBets,
    balancesByUserId,
    loanAmountByAnswerId
  )
  // A cpmm-multi-2 sale this solve can't price leaves the probabilities
  // missing summing to one, as one beside an answer bought up on an
  // all-but-empty pool can. Refuse it before writing anything:
  // executeNewBetResult checks single-answer trades only.
  if (
    contract.mechanism === 'cpmm-multi-2' &&
    cpmmMultiTradeMissesSumToOne(
      contract.answers,
      poolsAfterResults(betResults)
    )
  )
    throw new APIError(
      403,
      "This sale can't be priced accurately at these odds. Try selling each answer on its own."
    )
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
