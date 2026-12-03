import {
  fetchContractBetDataAndValidate,
  getRoundedLimitProb,
} from 'api/helpers/bets'
import { onCreateBets } from 'api/on-create-bet'
import { executeBetResults } from 'api/place-bet'
import { ValidatedAPIParams } from 'common/api/schema'
import {
  CPMM_MULTI_2_UNPRICED_ERROR,
  cpmmMultiTradeMissesSumToOne,
  poolsAfterResults,
} from 'common/calculate-cpmm-arbitrage'
import { getNewMultiCpmmBetsInfo } from 'common/new-bet'
import { isMultiCpmm } from 'common/contract'
import * as crypto from 'crypto'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'

export const placeMultiBet: APIHandler<'multi-bet'> = async (props, auth) =>
  placeMultiBetMain(props, auth.uid, auth.creds.kind === 'key')

/**
 * Buys several answers of a multi-choice Market at once. Runs in the write
 * coordinator: reads, then every leg, committed in one batch.
 */
export const placeMultiBetMain = async (
  body: ValidatedAPIParams<'multi-bet'>,
  uid: string,
  isApi: boolean
) => {
  const pg = createSupabaseDirectClient()
  const {
    user,
    contract,
    creator,
    answers,
    unfilledBets,
    balanceByUserId,
    contractMetrics,
  } = await fetchContractBetDataAndValidate(
    pg,
    { ...body, outcome: 'YES' },
    uid,
    isApi
  )

  if (!isMultiCpmm(contract) || !('shouldAnswersSumToOne' in contract)) {
    throw new APIError(400, 'Contract type/mechanism not supported')
  }
  if (!answers) throw new APIError(404, 'Answers not found')

  const { shouldAnswersSumToOne } = contract
  const { answerIds, limitProb, expiresAt, deterministic } = body
  if (expiresAt && expiresAt < Date.now())
    throw new APIError(403, 'Bet cannot expire in the past.')

  const betOnAnswers = answers.filter((a) => answerIds.includes(a.id))
  if (!betOnAnswers.length) throw new APIError(404, 'Answers not found')
  // cpmm-multi-2's basket solve fails its own verification on about 1% of
  // fuzzed baskets: where a large order rests on an answer outside the basket,
  // the cost jumps past the bet amount at the order's price, which its search
  // can't land in. It also takes 2-4x as long as cpmm-multi-1's (about 70ms at
  // 10 answers). Single-answer bets don't use it, and the site only sends
  // multi-answer bets on numeric markets, which are never cpmm-multi-2.
  if (contract.mechanism === 'cpmm-multi-2' && betOnAnswers.length > 1)
    throw new APIError(
      400,
      "Buying several answers at once isn't available on this market yet."
    )
  if (betOnAnswers.some((a) => a.resolution))
    throw new APIError(403, 'Answer is resolved and cannot be bet on')
  if (shouldAnswersSumToOne && answers.length < 2)
    throw new APIError(403, 'Cannot bet until at least two answers are added.')

  const roundedLimitProb = getRoundedLimitProb(limitProb)

  const newBetResults = getNewMultiCpmmBetsInfo(
    contract,
    answers,
    betOnAnswers,
    'YES',
    body.amount,
    roundedLimitProb,
    unfilledBets,
    balanceByUserId,
    expiresAt
  )

  // executeBetResults checks single-answer trades only, so check what all
  // the results leave before writing any of them.
  if (
    contract.mechanism === 'cpmm-multi-2' &&
    shouldAnswersSumToOne &&
    cpmmMultiTradeMissesSumToOne(
      contract.answers,
      poolsAfterResults(newBetResults)
    )
  )
    throw new APIError(403, CPMM_MULTI_2_UNPRICED_ERROR)

  log(`Calculated new bet information for ${user.username} - auth ${uid}.`)
  const betGroupId = crypto.randomBytes(12).toString('hex')
  const result = await pg.tx((tx) =>
    executeBetResults(
      tx,
      newBetResults,
      contract,
      user,
      creator,
      isApi,
      contractMetrics,
      { betGroupId, deterministic, multi: 'bet' }
    )
  )

  return {
    result: result.legs.map(({ newBet, betId }) => ({
      ...newBet,
      betId,
      betGroupId,
    })),
    continue: () => onCreateBets({ ...result, reloadMetrics: true }),
  }
}
