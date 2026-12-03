import {
  groupBy,
  isEqual,
  keyBy,
  mapValues,
  maxBy,
  sumBy,
  uniqBy,
} from 'lodash'

import {
  fetchContractBetDataAndValidate,
  getMakerIdsFromBetResult,
  getRoundedLimitProb,
  getUniqueBettorBonus,
  getUserBalancesAndMetrics,
  updateMakers,
} from 'api/helpers/bets'
import { onCreateBets } from 'api/on-create-bet'
import { Answer, answerP } from 'common/answer'
import { ValidatedAPIParams } from 'common/api/schema'
import { Bet, getNewBetId, LimitBet, maker } from 'common/bet'
import {
  CPMM_MULTI_2_UNPRICED_ERROR,
  cpmmMultiTradeMissesSumToOne,
} from 'common/calculate-cpmm-arbitrage'
import {
  CpmmState,
  getCpmmProbability,
  isDrainedPool,
} from 'common/calculate-cpmm'
import {
  CPMM_MIN_POOL_QTY,
  MarketContract,
  isMultiCpmm,
} from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { FLAT_TRADE_FEE } from 'common/fees'
import {
  BetInfo,
  CandidateBet,
  getBinaryCpmmBetInfo,
  getNewMultiCpmmBetInfo,
} from 'common/new-bet'
import { UniqueBettorBonusTxn } from 'common/txn'
import { User } from 'common/user'
import { filterDefined } from 'common/util/array'
import { EPSILON, floatingEqual } from 'common/util/math'
import { removeUndefinedProps } from 'common/util/object'
import { NO_OP_SQL } from 'shared/db/statements'
import {
  bulkUpdateContractMetricsQuery,
  bulkUpdateUserMetricsWithNewBetsOnly,
} from 'shared/helpers/user-contract-metrics'
import { partialAnswerToRow } from 'shared/supabase/answers'
import {
  bulkInsertBetsQuery,
  cancelLimitOrdersQuery,
} from 'shared/supabase/bets'
import {
  createSupabaseDirectClient,
  SupabaseTransaction,
} from 'shared/supabase/init'
import {
  BalanceDelta,
  bulkIncrementBalancesQuery,
  incrementStreakQuery,
  projectBalances,
  UserUpdate,
} from 'shared/supabase/users'
import { bulkUpdateQuery, updateDataQuery } from 'shared/supabase/utils'
import { insertTxnQuery } from 'shared/txn/run-txn'
import { log } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'
import { redeemShares } from './redeem-shares'

export const placeBet: APIHandler<'bet'> = async (props, auth) => {
  const isApi = auth.creds.kind === 'key'
  if (props.dryRun) return await dryRunBet(props, auth.uid, isApi)
  return await placeBetMain(props, auth.uid, isApi)
}

/** What a bet would do now, without placing it. */
const dryRunBet = async (
  props: ValidatedAPIParams<'bet'>,
  uid: string,
  isApi: boolean
) => {
  const { contract, answers, unfilledBets, balanceByUserId } =
    await fetchContractBetDataAndValidate(
      createSupabaseDirectClient(),
      props,
      uid,
      isApi
    )
  const { newBet } = calculateBetResult(
    props,
    contract,
    answers,
    unfilledBets,
    balanceByUserId
  )
  return { ...newBet, betId: 'dry-run' }
}

/**
 * Places a bet. Runs in the write coordinator: it reads the market, the
 * open orders and the balances, computes the trade, and commits it in one
 * batch, with no other trade in between.
 */
export const placeBetMain = async (
  body: ValidatedAPIParams<'bet'>,
  uid: string,
  isApi: boolean
) => {
  const startTime = Date.now()
  const { replyToCommentId, deterministic, answerId, silent } = body
  const pg = createSupabaseDirectClient()
  const { user, contract, creator, answers, unfilledBets, balanceByUserId } =
    await fetchContractBetDataAndValidate(pg, body, uid, isApi)
  const betResult = calculateBetResult(
    body,
    contract,
    answers,
    unfilledBets,
    balanceByUserId
  )
  const { newBet } = betResult
  if (!newBet.amount && !newBet.orderAmount && !newBet.shares) {
    throw new APIError(400, 'Betting allowed only between 1-99%.')
  }
  // The metrics of the bettor and of the makers whose orders it fills.
  const { contractMetrics } = await getUserBalancesAndMetrics(
    pg,
    [uid, ...getMakerIdsFromBetResult(betResult)],
    contract,
    answerId
  )
  const betGroupId =
    isMultiCpmm(contract) && contract.shouldAnswersSumToOne
      ? getNewBetId()
      : undefined

  const result = await pg.tx((tx) =>
    executeBetResults(
      tx,
      [betResult],
      contract,
      user,
      creator,
      isApi,
      contractMetrics,
      {
        replyToCommentId,
        betGroupId,
        deterministic,
        silent: isApi ? undefined : silent,
      }
    )
  )
  log(`Place bet took ${Date.now() - startTime}ms.`)

  return {
    result: { ...newBet, betId: result.betId, betGroupId },
    continue: () => onCreateBets(result),
  }
}

export const calculateBetResult = (
  body: ValidatedAPIParams<'bet'>,
  contract: MarketContract,
  answers: Answer[] | undefined,
  unfilledBets: LimitBet[],
  balanceByUserId: Record<string, number>
) => {
  const { amount, expiresMillisAfter } = body
  const { outcomeType, mechanism } = contract

  if (mechanism == 'cpmm-1') {
    // eslint-disable-next-line prefer-const
    let { outcome, limitProb, expiresAt } = body
    if (expiresAt && expiresAt < Date.now())
      throw new APIError(400, 'Bet cannot expire in the past.')

    if (limitProb !== undefined && outcomeType === 'BINARY') {
      const isRounded = floatingEqual(
        Math.round(limitProb * 100),
        limitProb * 100
      )
      if (!isRounded)
        throw new APIError(
          400,
          'limitProb must be in increments of 0.01 (i.e. whole percentage points)'
        )

      limitProb = Math.round(limitProb * 100) / 100
    }

    return getBinaryCpmmBetInfo(
      contract,
      outcome,
      amount,
      limitProb,
      unfilledBets,
      balanceByUserId,
      expiresAt,
      expiresMillisAfter
    )
  } else if (isMultiCpmm(contract)) {
    const { shouldAnswersSumToOne } = contract
    if (!body.answerId || !answers) {
      throw new APIError(400, 'answerId must be specified for multi bets')
    }

    const { answerId, outcome, limitProb, expiresAt } = body
    if (expiresAt && expiresAt < Date.now())
      throw new APIError(403, 'Bet cannot expire in the past.')
    const answer = answers.find((a) => a.id === answerId)
    if (!answer) throw new APIError(404, 'Answer not found')
    if (answer.resolution)
      throw new APIError(403, 'Answer is resolved and cannot be bet on')
    if (shouldAnswersSumToOne && answers.length < 2)
      throw new APIError(
        403,
        'Cannot bet until at least two answers are added.'
      )

    const roundedLimitProb = getRoundedLimitProb(limitProb)

    return getNewMultiCpmmBetInfo(
      contract,
      answers,
      answer,
      outcome,
      amount,
      roundedLimitProb,
      unfilledBets,
      balanceByUserId,
      expiresAt,
      expiresMillisAfter
    )
  } else {
    throw new APIError(
      400,
      'Contract type/mechanism not supported (or is no longer)'
    )
  }
}

export type NewBetResult = BetInfo & {
  makers?: maker[]
  ordersToCancel?: LimitBet[]
  otherBetResults?: {
    answer: Answer
    bet: CandidateBet<Bet>
    cpmmState: CpmmState
    makers: maker[]
    ordersToCancel: LimitBet[]
  }[]
}
export type ExecuteBetOptions = {
  replyToCommentId?: string
  betGroupId?: string
  deterministic?: boolean
  silent?: boolean
  /**
   * The legs of one multi-answer trade: a buy, which can earn the creator's
   * new-trader bonus once, or a sale, which earns none.
   */
  multi?: 'bet' | 'sell'
}

type AnswerUpdate = {
  id: string
  poolYes: number
  poolNo: number
  prob: number
  volume: number
}

/**
 * Writes a trade: each leg's bets, the limit orders they fill or cancel,
 * redemptions, balances, metrics, the market and its answers, and any
 * new-trader bonus. Every leg is computed first and the writes are staged
 * together, so in the write coordinator the trade commits in one batch or
 * not at all. Reads (missing metrics, balances) happen before any write.
 */
export const executeBetResults = async (
  tx: SupabaseTransaction,
  legs: NewBetResult[],
  contract: MarketContract,
  user: User,
  creator: User | undefined,
  isApi: boolean,
  contractMetrics: ContractMetric[],
  opts: ExecuteBetOptions = {}
) => {
  const { replyToCommentId, betGroupId, silent, multi } = opts
  for (const leg of legs) assertLegWritable(leg, contract, !!multi)

  const apiFee = isApi ? FLAT_TRADE_FEE : 0
  const newBetOf = (bet: CandidateBet<Bet> | CandidateBet) =>
    removeUndefinedProps({
      id: getNewBetId(),
      userId: user.id,
      isApi,
      silent,
      replyToCommentId,
      betGroupId,
      ...bet,
    }) as Bet
  const answersById = keyBy(
    isMultiCpmm(contract) ? (contract.answers as Answer[]) : [],
    'id'
  )
  const answerUpdates = new Map<string, AnswerUpdate>()
  // Pools and probabilities as the last leg leaves them; volume adds up.
  const updateAnswer = (
    id: string,
    pool: CpmmState['pool'],
    amount: number
  ) => {
    const answer = answersById[id]
    if (!answer) throw new APIError(404, 'Answer not found')
    const volume = answerUpdates.get(id)?.volume ?? answer.volume
    answerUpdates.set(id, {
      id,
      poolYes: pool.YES,
      poolNo: pool.NO,
      // The answer's own p (cpmm-multi-2), so the denormalized `prob` matches
      // the read-path `probability`; p=0.5 for cpmm-multi-1.
      prob: getCpmmProbability(pool, answerP(answer)),
      volume: volume + Math.abs(amount),
    })
  }

  const legBets: Bet[] = [] // each leg's own bet, in order
  const restingOrders: Bet[] = [] // limit orders that filled nothing
  const takerBets: Bet[] = [] // bets that trade, including arbitrage
  const makersByTakerBetId: Record<string, maker[]> = {}
  const ordersToCancel: LimitBet[] = []
  const balanceDeltas: (BalanceDelta & { id: string })[] = []
  let cpmmUpdate: Partial<MarketContract> = {}

  for (const leg of legs) {
    const { newBet, otherBetResults, newPool, newP, newTotalLiquidity } = leg
    const bet = newBetOf(newBet)
    legBets.push(bet)
    // Just an unfilled limit order: nothing else changes.
    if (newBet.amount === 0) {
      restingOrders.push(bet)
      continue
    }
    takerBets.push(bet)
    makersByTakerBetId[bet.id] = leg.makers ?? []
    ordersToCancel.push(...filterDefined(leg.ordersToCancel ?? []))
    balanceDeltas.push({
      id: user.id,
      balance: -newBet.amount - apiFee + (newBet.loanAmount ?? 0),
    })
    for (const other of otherBetResults ?? []) {
      const otherBet = newBetOf(other.bet)
      delete otherBet.replyToCommentId
      delete otherBet.silent
      takerBets.push(otherBet)
      makersByTakerBetId[otherBet.id] = other.makers
      ordersToCancel.push(...other.ordersToCancel)
      updateAnswer(other.answer.id, other.cpmmState.pool, other.bet.amount)
    }
    if (newBet.answerId && newPool)
      updateAnswer(newBet.answerId, newPool, newBet.amount)
    if (contract.mechanism === 'cpmm-1')
      cpmmUpdate = {
        pool: newPool,
        p: newP,
        totalLiquidity: newTotalLiquidity,
        prob: newPool && newP ? getCpmmProbability(newPool, newP) : undefined,
      }
  }

  const legResults = legBets.map((bet, i) => ({
    newBet: legs[i].newBet,
    betId: bet.id,
  }))
  const makers = legs.flatMap((leg) => leg.makers ?? [])

  if (takerBets.length === 0) {
    await tx.multi(bulkInsertBetsQuery(restingOrders))
    log(`Inserted limit bet for ${user.username} - auth ${user.id}.`)
    return {
      contract,
      newBet: legs[0].newBet,
      betId: legBets[0].id,
      legs: legResults,
      makers,
      cancelledLimitOrders: [] as LimitBet[],
      fullBets: restingOrders,
      user,
      betGroupId,
      streakIncremented: false,
      updatedMetrics: [] as ContractMetric[],
      bonusTxn: undefined as UniqueBettorBonusTxn | undefined,
      userUpdates: undefined as UserUpdate[] | undefined,
      contractUpdate: undefined as
        | (Partial<MarketContract> & { id: string })
        | undefined,
      answerUpdates: undefined as AnswerUpdate[] | undefined,
      updatedMakers: [] as LimitBet[],
    }
  }

  // The creator's bonus for a new trader: on a sale there is none.
  const sumsToOne = isMultiCpmm(contract) && contract.shouldAnswersSumToOne
  const firstBet = takerBets[0]
  const bonus =
    multi !== 'sell' &&
    !contractMetrics.find(
      (m) =>
        m.userId === user.id && (sumsToOne || m.answerId == firstBet.answerId)
    )
      ? getUniqueBettorBonus(contract, user, firstBet, creator)
      : undefined
  if (bonus) balanceDeltas.push(bonus.balanceUpdate)

  const isUniqueBettor =
    multi !== 'sell' && !contractMetrics.some((m) => m.userId === user.id)
  const lastBetTime =
    maxBy(takerBets, (b) => b.createdTime)?.createdTime ?? Date.now()
  const contractUpdate: Partial<MarketContract> & { id: string } =
    removeUndefinedProps({
      id: contract.id,
      lastBetTime,
      volume: contract.volume + sumBy(takerBets, (b) => Math.abs(b.amount)),
      lastUpdatedTime: lastBetTime,
      uniqueBettorCount: contract.uniqueBettorCount + (isUniqueBettor ? 1 : 0),
      ...(contract.mechanism === 'cpmm-1'
        ? cpmmUpdate
        : isMultiCpmm(contract) &&
          answerUpdates.size > 0 &&
          contract.answers.length > 0
        ? {
            answers: contract.answers.map((answer) => {
              const update = answerUpdates.get(answer.id)
              return update ? { ...answer, ...update } : answer
            }),
          }
        : {}),
    })

  const updatedMetrics = await bulkUpdateUserMetricsWithNewBetsOnly(
    tx,
    takerBets,
    contractMetrics,
    false
  )
  const makerResults = await updateMakers(
    makersByTakerBetId,
    contract,
    updatedMetrics,
    tx
  )
  // Redemption bets for the bettor's full sets.
  const bettorRedemption = await redeemShares(
    tx,
    [user.id],
    contract,
    takerBets.filter((b) => legBets.includes(b)),
    makerResults.updatedMetrics,
    takerBets
  )

  const allDeltas = [
    ...balanceDeltas,
    ...makerResults.balanceUpdates,
    ...bettorRedemption.balanceUpdates,
  ]
  // Read before staging anything: the balances once this trade applies.
  const userUpdates = await projectBalances(tx, allDeltas)
  const changeById = mapValues(groupBy(allDeltas, 'id'), (deltas) =>
    sumBy(deltas, (d) => d.balance ?? 0)
  )
  for (const update of userUpdates) {
    // A balance this trade takes below zero. One already negative may rise.
    if (update.balance < -EPSILON && changeById[update.id] < 0)
      throw new APIError(
        403,
        update.id === user.id
          ? 'Insufficient balance.'
          : 'Maker has insufficient balance.'
      )
  }

  const insertedBets = [
    ...restingOrders,
    ...takerBets,
    ...makerResults.betsToInsert,
    ...bettorRedemption.betsToInsert,
  ]
  const newMetrics = bettorRedemption.updatedMetrics.filter((m) => {
    const existing = contractMetrics.find(
      (m2) =>
        m2.userId === m.userId &&
        m2.answerId === m.answerId &&
        m2.contractId === m.contractId
    )
    return !existing || !isEqual(existing, m)
  })
  const streak = incrementStreakQuery(user, firstBet.createdTime)
  const { query: cancelLimitsQuery, bets: cancelledLimitOrders } =
    cancelLimitOrdersQuery(uniqBy(ordersToCancel, 'id'))
  const startTime = Date.now()
  await tx.multi(
    [
      bulkIncrementBalancesQuery(allDeltas),
      streak.query,
      bulkInsertBetsQuery(insertedBets),
      bulkUpdateContractMetricsQuery(newMetrics),
      updateDataQuery('contracts', 'id', contractUpdate, { returning: false }),
      bulkUpdateQuery(
        'answers',
        ['id'],
        [...answerUpdates.values()].map(partialAnswerToRow)
      ),
      cancelLimitsQuery,
      makerResults.bulkUpdateLimitOrdersQuery,
      bonus ? insertTxnQuery(bonus.txn) : NO_OP_SQL,
    ].join(';\n')
  )
  log(`placeBet writes staged in ${Date.now() - startTime}ms`)

  return {
    contract,
    newBet: legs[0].newBet,
    betId: legBets[0].id,
    legs: legResults,
    makers,
    cancelledLimitOrders: cancelledLimitOrders as LimitBet[],
    fullBets: insertedBets,
    user,
    betGroupId,
    streakIncremented: streak.incremented,
    bonusTxn: bonus?.txn,
    updatedMetrics: bettorRedemption.updatedMetrics,
    answerUpdates: [...answerUpdates.values()] as AnswerUpdate[] | undefined,
    contractUpdate: contractUpdate as
      | (Partial<MarketContract> & { id: string })
      | undefined,
    userUpdates: userUpdates as UserUpdate[] | undefined,
    updatedMakers: makerResults.updatedMakers as LimitBet[],
  }
}

/** Refuses a leg the pools can't take or the math got wrong. */
const assertLegWritable = (
  leg: NewBetResult,
  contract: MarketContract,
  isMulti: boolean
) => {
  const { newBet, otherBetResults, newPool, newP } = leg
  const { mechanism } = contract
  if (
    mechanism == 'cpmm-1' &&
    (!newP ||
      !isFinite(newP) ||
      Math.min(...Object.values(newPool ?? {})) < CPMM_MIN_POOL_QTY)
  ) {
    throw new APIError(403, 'Trade too large for current liquidity pool.')
  }
  // A cpmm-multi-2 answer's p can sit as far from 0.5 as a binary market's, and a
  // big enough trade drains a pool side outright. Refuse it as a binary market
  // would, rather than let the answer write guard fail it with a 500. Not at
  // cpmm-1's CPMM_MIN_POOL_QTY: these pools open with far smaller sides.
  if (
    mechanism === 'cpmm-multi-2' &&
    [newPool, ...(otherBetResults ?? []).map((r) => r.cpmmState.pool)].some(
      (pool) => pool && isDrainedPool(pool)
    )
  ) {
    throw new APIError(403, 'Trade too large for current liquidity pool.')
  }
  // A single-answer cpmm-multi-2 trade the arbitrage couldn't price leaves the
  // probabilities missing summing to one, as one through an answer split off a
  // tiny Other can. Refuse it rather than write it. (A multi-answer trade
  // checks all its legs together before writing.)
  if (
    mechanism === 'cpmm-multi-2' &&
    isMultiCpmm(contract) &&
    contract.shouldAnswersSumToOne &&
    !isMulti &&
    newBet.answerId &&
    newPool &&
    cpmmMultiTradeMissesSumToOne(contract.answers, {
      [newBet.answerId]: newPool,
      ...Object.fromEntries(
        (otherBetResults ?? []).map((r) => [r.answer.id, r.cpmmState.pool])
      ),
    })
  ) {
    throw new APIError(403, CPMM_MULTI_2_UNPRICED_ERROR)
  }
  if (
    !isFinite(newBet.amount) ||
    !isFinite(newBet.shares) ||
    !isFinite(newBet.probAfter)
  ) {
    throw new APIError(
      500,
      'Bet calculation produced invalid number, please try again later.'
    )
  }
}
