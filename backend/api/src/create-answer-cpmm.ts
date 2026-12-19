import { groupBy, sortBy, sumBy, uniq } from 'lodash'

import { followContractInternal } from 'api/follow-contract'
import { getUnfilledBets } from 'api/helpers/bets'
import { Answer, getMaximumAnswers } from 'common/answer'
import { getCpmmInitialLiquidity } from 'common/antes'
import { Bet, getNewBetId, LimitBet } from 'common/bet'
import {
  AddAnswerRefusal,
  addAnswerToCpmmMulti2Pools,
  getCpmmLiquidity,
  getCpmmProbability,
} from 'common/calculate-cpmm'
import { Contract, CPMMMultiContract, isMultiCpmm, Visibility } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { convertBet } from 'common/db/convert'
import { noFees } from 'common/fees'
import { getAnswerCostFromLiquidity } from 'common/tier'
import { User } from 'common/user'
import { filterDefined } from 'common/util/array'
import { formatMoneyPrecise } from 'common/util/format'
import { floatingEqual } from 'common/util/math'
import { removeUndefinedProps } from 'common/util/object'
import { randomString } from 'common/util/random'
import { createNewAnswerOnContractNotification } from 'shared/create-notification'
import { getUserRole } from 'shared/helpers/auth'
import {
  getNewAnswerLiquidityIssue,
  insertLiquidityAdjustments,
} from 'shared/helpers/liquidity-shares'
import {
  bulkUpdateContractMetricsQuery,
  bulkUpdateUserMetricsWithNewBetsOnly,
  getContractMetrics,
} from 'shared/helpers/user-contract-metrics'
import { answerToRow, partialAnswerToRow } from 'shared/supabase/answers'
import { bulkInsertBetsQuery, cancelLimitOrdersQuery } from 'shared/supabase/bets'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
  SupabaseTransaction,
} from 'shared/supabase/init'
import { insertLiquidity } from 'shared/supabase/liquidity'
import {
  broadcastUserUpdates,
  bulkIncrementBalancesQuery,
  projectBalances,
  UserUpdate,
} from 'shared/supabase/users'
import { bulkInsertQuery, bulkUpdateQuery, updateDataQuery } from 'shared/supabase/utils'
import { getContract, getContractSupabase, getUser, log } from 'shared/utils'
import {
  broadcastNewAnswer,
  broadcastOrders,
  broadcastUpdatedAnswers,
  broadcastUpdatedContract,
  broadcastUpdatedMetrics,
  broadcastUpdatedUser,
} from 'shared/websockets/helpers'
import { APIError, APIHandler } from './helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { redeemShares } from './redeem-shares'
import { marketRevisionQuery, nextMarketRevision } from 'shared/market-revision'

// (GPnn labels cite machine-checked proofs: https://github.com/evand/manifold-math/tree/main/cpmm-multi-2/proofs)
export const createAnswerCPMM: APIHandler<'market/:contractId/answer'> =
  onlyUsersWhoCanPerformAction('createAnswer', async (props, auth) => {
    const { contractId, text } = props
    return await createAnswerCpmmFull(contractId, text, auth.uid)
  })
const createAnswerCpmmFull = async (contractId: string, text: string, userId: string) => {
  log('Received ' + contractId + ' ' + text)
  const contract = await verifyContract(contractId, userId)
  return await createAnswerCpmmMain(contract, text, userId)
}

const verifyContract = async (contractId: string, creatorId: string) => {
  const contract = await getContractSupabase(contractId)
  if (!contract) throw new APIError(404, 'Market not found')
  if (contract.token !== 'MANA') {
    throw new APIError(403, 'Answers can only be added to mana markets')
  }
  if (!isMultiCpmm(contract))
    throw new APIError(403, 'Answers can only be added to multiple choice markets')
  if (contract.outcomeType === 'NUMBER')
    throw new APIError(403, "Answers can't be added to numeric markets")

  const { closeTime } = contract
  if (closeTime && Date.now() > closeTime) throw new APIError(403, 'This market is closed')

  const addAnswersMode = contract.addAnswersMode

  if (!addAnswersMode || addAnswersMode === 'DISABLED') {
    throw new APIError(400, 'Adding answers is disabled')
  }

  if (
    contract.addAnswersMode === 'ONLY_CREATOR' &&
    contract.creatorId !== creatorId &&
    (await getUserRole(createSupabaseDirectClient(), creatorId)) !== 'admin'
  ) {
    throw new APIError(403, "Only the market's creator or an Admin can add an answer")
  }

  return contract
}

// Websocket messages for the writes made inside the transaction, sent once it
// has committed.
type PendingBroadcasts = {
  // The creator's balance and deposits after the answer fee.
  creator?: Partial<User> & { id: string }
  newAnswer?: Answer
  // One entry per message, sent in that order: the client applies the first
  // update it finds for an answer in a message, so two updates to Other must
  // not be merged into one.
  answerUpdates: (Partial<Answer> & { id: string })[][]
  cancelledOrders: LimitBet[]
  // Balances and metrics of the Other holders whose positions
  // convertOtherAnswerShares refined and redeemed (empty when none were).
  userUpdates: UserUpdate[]
  metrics: ContractMetric[]
  // The contract's totalLiquidity after the answer fee was added to it.
  contract?: {
    visibility: Visibility
    update: Partial<Contract> & { id: string }
  }
  // The market revision written with all of it, sent with each message on
  // the market's topics.
  revision?: number
}

// The creator's balance first; then the answer, its prices and the cancelled
// orders in write order; then the Other holders' positions, which refer to
// the new answer; then the contract's liquidity.
const sendPendingBroadcasts = (contractId: string, pending: PendingBroadcasts) => {
  if (pending.creator) broadcastUpdatedUser(pending.creator)
  const { revision } = pending
  if (pending.newAnswer) broadcastNewAnswer(pending.newAnswer, revision)
  for (const updates of pending.answerUpdates) {
    broadcastUpdatedAnswers(contractId, updates, revision)
  }
  broadcastOrders(pending.cancelledOrders)
  broadcastUserUpdates(pending.userUpdates)
  broadcastUpdatedMetrics(pending.metrics)
  if (pending.contract) {
    broadcastUpdatedContract(pending.contract.visibility, pending.contract.update, revision)
  }
}

// The writes an answer split makes to a Market whose answers sum to one.
type AnswerSplit = {
  newAnswer: Answer
  // The listed answers' and Other's new pools.
  poolUpdates: (Partial<Answer> & { id: string })[]
  // Other as the split leaves it, sent after the pools.
  other: Answer
  ordersToCancel: LimitBet[]
  conversion: OtherAnswerConversion
}

const createAnswerCpmmMain = async (
  contract: Awaited<ReturnType<typeof verifyContract>>,
  text: string,
  creatorId: string
) => {
  const { shouldAnswersSumToOne } = contract
  const id = randomString()

  // In the write coordinator: every read, then the writes in one batch.
  const pg = createSupabaseDirectClient()
  const { newAnswer, user, pending } = await pg.tx(async (tx) => {
    const pending: PendingBroadcasts = {
      answerUpdates: [],
      cancelledOrders: [],
      userUpdates: [],
      metrics: [],
    }
    // The market as it is now: a liquidity add can have converted a
    // cpmm-multi-1 market to cpmm-multi-2 since verifyContract read it, and
    // the mechanism picks the split.
    const current = (await getContract(tx, contract.id)) as CPMMMultiContract | undefined
    if (!current) throw new APIError(404, 'Market not found')
    if (current.resolution || current.resolutionTime)
      throw new APIError(403, 'This market has already resolved')
    if (current.closeTime && Date.now() > current.closeTime)
      throw new APIError(403, 'This market is closed')
    const { answers, mechanism } = current
    // Every multiple choice Market opens as cpmm-multi-2
    // (CPMM_MULTI_2_CREATION_ENABLED), and only it splits Other losslessly.
    if (shouldAnswersSumToOne && mechanism !== 'cpmm-multi-2')
      throw new APIError(
        403,
        "Answers can't be added to this market: it uses an older kind of multiple choice market."
      )

    // The answer's cost, from the market and its answers as they are now: a
    // withdrawal or another answer changes it, and the cost is what goes into
    // the pools and what the answer's LP shares are priced for.
    const answerCost = getAnswerCostFromLiquidity(current.totalLiquidity, answers.length)

    const user = await getUser(creatorId, tx)
    if (!user) throw new APIError(401, "We couldn't find you. Sign in again.")
    if (user.balance < answerCost)
      throw new APIError(
        403,
        `Your balance is too low: adding an answer costs ${formatMoneyPrecise(answerCost)}`,
        { needed: answerCost, balance: user.balance }
      )

    const unresolvedAnswers = answers.filter((a) => !a.resolution)
    const maxAnswers = getMaximumAnswers(shouldAnswersSumToOne)
    if (unresolvedAnswers.length >= maxAnswers) {
      throw new APIError(
        403,
        `Cannot add an answer: Maximum number (${maxAnswers}) of open answers reached.`
      )
    }

    const createdTime = Date.now()
    const listed: Answer = removeUndefinedProps({
      id,
      index: answers.length,
      contractId: contract.id,
      createdTime,
      userId: user.id,
      text,
      isOther: false,
      poolYes: answerCost,
      poolNo: answerCost,
      p: 0.5, // balanced pool at p=0.5; v2 lossless split sets per-answer p (PR2 late add-on)
      prob: 0.5,
      totalLiquidity: answerCost,
      subsidyPool: 0,
      probChanges: { day: 0, week: 0, month: 0 },
      volume: 0,
    })

    const split = shouldAnswersSumToOne
      ? await planAnswerSplitV2(tx, current, listed, answerCost)
      : undefined
    const newAnswer = split?.newAnswer ?? listed
    const answersAfter = split
      ? sortBy(
          [
            ...answers.map((a) =>
              a.id === split.other.id
                ? split.other
                : {
                    ...a,
                    ...split.poolUpdates.find((u) => u.id === a.id),
                  }
            ),
            newAnswer,
          ],
          'index'
        )
      : [...answers, newAnswer]
    const totalLiquidity = current.totalLiquidity + answerCost
    // On a market that keeps LP shares, the LP shares the answer's liquidity
    // is issued: at what the pools are worth as the split leaves them, less
    // the answer's own riskless Ṁ(answerCost) in every outcome
    // (getNewAnswerLiquidityIssue). Elsewhere main's row, at par.
    const priced = await getNewAnswerLiquidityIssue(
      tx,
      { ...current, answers: answersAfter, totalLiquidity },
      user.id,
      answerCost,
      newAnswer.id
    )

    const deltas = [
      { id: user.id, balance: -answerCost, totalDeposits: -answerCost },
      ...(split?.conversion.balanceUpdates ?? []),
    ]
    // The last read: the balances once this applies.
    const userUpdates = await projectBalances(tx, deltas)
    const { query: cancelQuery, bets: cancelledOrders } = cancelLimitOrdersQuery(
      split?.ordersToCancel ?? []
    )
    pending.revision = nextMarketRevision(current)
    await tx.multi(
      [
        bulkIncrementBalancesQuery(deltas),
        bulkInsertQuery('answers', [answerToRow(newAnswer)], false),
        bulkUpdateQuery(
          'answers',
          ['id'],
          [
            ...(split?.poolUpdates ?? []),
            ...(split
              ? [
                  {
                    id: split.other.id,
                    index: split.other.index,
                    totalLiquidity: split.other.totalLiquidity,
                  },
                ]
              : []),
          ].map(partialAnswerToRow)
        ),
        cancelQuery,
        bulkInsertBetsQuery(split?.conversion.bets ?? []),
        ...(split?.conversion.metrics ?? []).map((m) => bulkUpdateContractMetricsQuery(m)),
        updateDataQuery(
          'contracts',
          'id',
          { id: contract.id, totalLiquidity },
          { returning: false }
        ),
        marketRevisionQuery(contract.id, pending.revision),
      ].join(';\n')
    )
    await insertLiquidityAdjustments(tx, current, priced)
    await insertLiquidity(tx, {
      ...getCpmmInitialLiquidity(user.id, current, answerCost, createdTime, newAnswer.id),
      ...(priced ? { shares: priced.shares } : {}),
    })

    pending.creator = userUpdates.find((u) => u.id === user.id)
    pending.userUpdates = userUpdates.filter((u) => u.id !== user.id)
    pending.newAnswer = newAnswer
    if (split) {
      pending.answerUpdates.push(split.poolUpdates, [split.other])
      pending.cancelledOrders = cancelledOrders as LimitBet[]
      pending.metrics = split.conversion.metrics.flat()
    }
    pending.contract = {
      visibility: current.visibility,
      update: { id: contract.id, totalLiquidity },
    }
    return { newAnswer, user, pending }
  })
  sendPendingBroadcasts(contract.id, pending)

  const continuation = async () => {
    await createNewAnswerOnContractNotification(newAnswer.id, user, text, contract)
    const pg = createSupabaseDirectClient()
    await followContractInternal(pg, contract.id, true, creatorId)
  }
  return { result: { newAnswerId: newAnswer.id }, continue: continuation }
}

// A probability as a percentage, with the decimals that tell it from 0% or
// 100%: one, or two significant ones of its distance from the nearer edge. A
// level something has to get above is rounded up and one it has to get below
// down. Only a few ulps of the product are taken as rounding (98.9 held as
// 98.89999999999999 stays 98.9), so a level a hair above 1.1% shows as 1.2%.
const percent = (prob: number, round?: 'up' | 'down') => {
  const value = prob * 100
  const edge = Math.min(value, 100 - value)
  const decimals = edge >= 1 || !(edge > 0) ? 1 : Math.min(10, Math.ceil(-Math.log10(edge)) + 1)
  const scale = 10 ** decimals
  const steps =
    round === 'up'
      ? Math.ceil(value * scale * (1 - 4 * Number.EPSILON))
      : round === 'down'
        ? Math.floor(value * scale * (1 + 4 * Number.EPSILON))
        : Math.round(value * scale)
  return (steps / scale).toFixed(decimals).replace(/\.?0+$/, '') + '%'
}

// What stopped addAnswerToCpmmMulti2Pools, for the person adding the answer.
// It refuses only where the prices have no room for a new answer to open at
// any price: Other is too low to give one, and the listed answers can't. The
// level Other needs is worked out for the sets the split's search stopped at,
// on the pools as they are, so it's what Other needs give or take a few
// percent of it: "about".
export const addAnswerRefusalMessage = (refusal: AddAnswerRefusal, answers: Answer[]) => {
  if (refusal.cause === 'pools')
    return "Can't add an answer: one of this market's answers has too little or too much liquidity to set its chance."
  if (refusal.cause === 'precision')
    return "Can't add an answer: this market's liquidity is too large or too small to split without rounding errors."
  const otherIs = percent(refusal.otherProb)
  if (refusal.cause === 'other-pool')
    return `Can't add an answer: Other holds too few NO shares to be split at its chance of ${otherIs}.`
  const { otherProbNeeded, answerId, answerProb, answerProbNeeded } = refusal
  const otherNeeds = percent(otherProbNeeded, 'up')
  // Where one answer holds nearly all of the price, it's what a trader sees
  // in the way: name it, with the price it has to come down to.
  const favourite =
    answerProb !== undefined && answerProb >= 0.9
      ? answers.find((a) => a.id === answerId)
      : undefined
  if (
    favourite &&
    answerProb !== undefined &&
    answerProbNeeded !== undefined &&
    answerProbNeeded > 0
  ) {
    const text = favourite.text.length > 60 ? favourite.text.slice(0, 57) + '...' : favourite.text
    return `Can't add an answer while "${text}" is at ${percent(
      answerProb
    )}. There's no room for a new answer to open: Other is at ${otherIs} and needs about ${otherNeeds}, which takes "${text}" down to about ${percent(
      answerProbNeeded,
      'down'
    )}.`
  }
  return `Can't add an answer while Other is at ${otherIs}. It needs about ${otherNeeds}: the listed answers can't give up enough of their chances to make room for a new one.`
}

// cpmm-multi-2: split "Other" into the new answer and a new Other with
// addAnswerToCpmmMulti2Pools, which keeps every share in the pools (so each
// liquidity provider's share of them is unchanged) and puts the fee for the
// answer into the new answer's pool. The new answer opens at half of what
// Other has, or 2% if that's more (newAnswerOpeningProb), out of Other while
// Other can spare it, and otherwise partly out of the listed answers; lower
// where the pools can't back that, and not at all (a 403 that says why,
// nothing charged) where they have no room for it at any price.
// Users' own positions in Other are refined the same way by
// convertOtherAnswerShares. Reads only: returns the writes.
async function planAnswerSplitV2(
  tx: SupabaseTransaction,
  contract: CPMMMultiContract,
  newAnswer: Answer,
  answerCost: number
): Promise<AnswerSplit> {
  const { answers } = contract
  const otherAnswer = answers.find((a) => a.isOther)
  if (!otherAnswer) {
    throw new APIError(500, '"Other" answer not found, and is required for adding new answers.')
  }

  const split = addAnswerToCpmmMulti2Pools(
    Object.fromEntries(
      answers.map((a) => [a.id, { pool: { YES: a.poolYes, NO: a.poolNo }, p: a.p }])
    ),
    otherAnswer.id,
    newAnswer.id,
    answerCost
  )
  if (split.refusal) throw new APIError(403, addAnswerRefusalMessage(split.refusal, answers))
  const { pools } = split
  const poolFields = (answerId: string) => {
    const { pool, p } = pools[answerId]
    return {
      poolYes: pool.YES,
      poolNo: pool.NO,
      p,
      prob: getCpmmProbability(pool, p),
    }
  }

  const n = answers.length
  const opened: Answer = {
    ...newAnswer,
    ...poolFields(newAnswer.id),
    index: n - 1,
    totalLiquidity: getCpmmLiquidity(pools[newAnswer.id].pool, pools[newAnswer.id].p),
    subsidyPool: 0,
  }
  const poolUpdates = answers.map((a) => ({ id: a.id, ...poolFields(a.id) }))
  const other: Answer = {
    ...otherAnswer,
    ...poolFields(otherAnswer.id),
    index: n,
    totalLiquidity: getCpmmLiquidity(pools[otherAnswer.id].pool, pools[otherAnswer.id].p),
  }

  // Other's resting limit orders were priced against the old Other. Listed
  // answers keep theirs while their prices hold. Where they give some of their
  // price to the new answer (addAnswerToCpmmMulti2Pools), the YES orders their
  // new prices have passed are cancelled rather than left crossed. Every
  // listed answer gives price once Other is below 3%, so the market's order
  // book is read once rather than once per answer.
  const unfilledBetsByAnswer = groupBy(
    await getUnfilledBets(tx, contract.id),
    (bet) => bet.answerId
  )
  const ordersToCancel = [...(unfilledBetsByAnswer[otherAnswer.id] ?? [])]
  for (const a of answers) {
    if (a.isOther) continue
    const prob = poolFields(a.id).prob
    const was = getCpmmProbability({ YES: a.poolYes, NO: a.poolNo }, a.p)
    if (floatingEqual(prob, was)) continue
    const orders = unfilledBetsByAnswer[a.id] ?? []
    ordersToCancel.push(...orders.filter((bet) => bet.outcome === 'YES' && bet.limitProb > prob))
  }

  const answersAfter = [
    ...answers.map((a) => (a.id === other.id ? other : { ...a, ...poolFields(a.id) })),
    opened,
  ]
  const conversion = await convertOtherAnswerShares(tx, contract, answersAfter, opened.id)
  return { newAnswer: opened, poolUpdates, other, ordersToCancel, conversion }
}

type OtherAnswerConversion = {
  // The new positions' rows, then the redemptions of the sets they complete.
  bets: Bet[]
  // The holders' metrics, written in order: after the new positions, then
  // after the redemptions.
  metrics: ContractMetric[][]
  balanceUpdates: { id: string; balance?: number }[]
}

// Each holder of Other gets, for each YES share in it, one in the new answer,
// and each NO share in Other becomes a YES share in every listed answer.
// Reads only: returns the rows to write, and the balances of the sets the
// conversion completes, which are redeemed.
async function convertOtherAnswerShares(
  pgTrans: SupabaseDirectClient,
  contract: CPMMMultiContract,
  answers: Answer[],
  newAnswerId: string
): Promise<OtherAnswerConversion> {
  const now = Date.now()

  const contractId = answers[0].contractId
  const newAnswer = answers.find((a) => a.id === newAnswerId)!
  const otherAnswer = answers.find((a) => a.isOther)!

  const bets = await pgTrans.map(
    `select * from contract_bets where contract_id = $1 and answer_id = $2`,
    [contractId, otherAnswer.id],
    convertBet
  )

  const betsByUserId = groupBy(bets, (b) => b.userId)
  const newBets: Bet[] = []
  const redemption = (
    userId: string,
    answer: Answer,
    outcome: 'YES' | 'NO',
    shares: number
  ): Bet => ({
    id: getNewBetId(),
    contractId,
    userId,
    answerId: answer.id,
    outcome,
    shares,
    amount: 0,
    isCancelled: false,
    isFilled: true,
    loanAmount: 0,
    probBefore: answer.prob,
    probAfter: answer.prob,
    createdTime: now,
    fees: noFees,
    isRedemption: true,
    isApi: false,
  })

  const previousAnswers = answers.filter((a) => a.id !== newAnswer.id && a.id !== otherAnswer.id)
  for (const [userId, bets] of Object.entries(betsByUserId)) {
    const position = sumBy(bets, (b) => b.shares * (b.outcome === 'YES' ? 1 : -1))
    // Gain YES shares in new answer for each YES share in Other.
    if (!floatingEqual(position, 0) && position > 0)
      newBets.push(redemption(userId, newAnswer, 'YES', position))
  }
  for (const [userId, bets] of Object.entries(betsByUserId)) {
    const noPosition = sumBy(bets, (b) => b.shares * (b.outcome === 'YES' ? -1 : 1))
    // Convert NO shares in Other answer to YES shares in all other answers
    // (excluding the new answer).
    if (!floatingEqual(noPosition, 0) && noPosition > 0) {
      newBets.push(redemption(userId, otherAnswer, 'NO', -noPosition))
      for (const answer of previousAnswers)
        newBets.push(redemption(userId, answer, 'YES', noPosition))
    }
  }
  if (newBets.length === 0) return { bets: [], metrics: [], balanceUpdates: [] }

  const contractMetrics = await getContractMetrics(
    pgTrans,
    newBets.map((b) => b.userId),
    contractId,
    filterDefined(newBets.map((b) => b.answerId)),
    true
  )
  const updatedMetrics = await bulkUpdateUserMetricsWithNewBetsOnly(
    pgTrans,
    newBets,
    contractMetrics,
    false
  )

  // Redeem shares for users who may now have both YES and NO on the same
  // answers. This happens when a user had NO on Other AND NO on other
  // answers: the conversion gives them YES shares on previous answers,
  // creating YES+NO pairs that should redeem.
  const userIds = uniq(newBets.map((b) => b.userId))
  const {
    betsToInsert: redemptionBets,
    updatedMetrics: redemptionUpdatedMetrics,
    balanceUpdates,
  } = await redeemShares(pgTrans, userIds, contract, newBets, updatedMetrics)

  if (redemptionBets.length === 0)
    return { bets: newBets, metrics: [updatedMetrics], balanceUpdates: [] }
  log('Redeeming shares after convertOtherAnswerShares', {
    redemptionBetsCount: redemptionBets.length,
    balanceUpdatesCount: balanceUpdates.length,
  })
  return {
    bets: [...newBets, ...redemptionBets],
    metrics: [updatedMetrics, redemptionUpdatedMetrics],
    balanceUpdates,
  }
}
