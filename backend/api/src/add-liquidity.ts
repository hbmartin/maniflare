import { getNewLiquidityProvision } from 'common/add-liquidity'
import { Answer } from 'common/answer'
import {
  Contract,
  convertsToCpmmMulti2,
  CPMM_MULTI_2_CONVERSION_UPDATE,
  CPMMContract,
  INDEPENDENT_LIQUIDITY_EARMARK_ENABLED,
  isMultiCpmm,
  MultiContract,
  usesLpUnits,
} from 'common/contract'
import { SUBSIDY_FEE } from 'common/economy'
import { getAddLiquidityFields } from 'common/liquidity-units'
import {
  marketKeepsLpUnits,
  readPendingReconciliation,
  writePendingReconciliation,
} from 'shared/helpers/liquidity-shares'
import { assertManaMarket } from 'shared/helpers/mana-market'
import { addSubsidyToOpenAnswers } from 'shared/supabase/answers'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { insertLiquidity } from 'shared/supabase/liquidity'
import { updateData } from 'shared/supabase/utils'
import { runTxn } from 'shared/txn/run-txn'
import { getContract, getUser } from 'shared/utils'
import { broadcastUpdatedAnswers, broadcastUpdatedContract } from 'shared/websockets/helpers'
import { APIError, type APIHandler } from './helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { onCreateLiquidityProvision } from './on-update-liquidity-provision'
import { advanceMarketRevision } from 'shared/market-revision'

export const addLiquidity: APIHandler<'market/:contractId/add-liquidity'> =
  onlyUsersWhoCanPerformAction('addLiquidity', async ({ contractId, amount, answerId }, auth) => {
    return addContractLiquidity(contractId, amount, auth.uid, answerId)
  })

export const addContractLiquidity = async (
  contractId: string,
  amount: number,
  userId: string,
  // When set, subsidize a single answer (its own binary CPMM) rather than the whole market.
  answerId?: string
) => {
  // In the write coordinator: every read, then the transfer and the writes,
  // in one batch.
  const pg = createSupabaseDirectClient()
  return await pg.tx(async (tx) => {
    const contract = await getContract(tx, contractId)
    if (!contract) throw new APIError(404, 'Market not found')
    assertManaMarket(contract)

    const token = contract.token ?? 'MANA'
    // Block adding liquidity when trading for the relevant token is disabled site-wide
    const systemStatus = await tx.oneOrNone(
      `select status from system_trading_status where token = $1`,
      [token]
    )
    // No row (a fresh instance) means trading is on.
    if (systemStatus && !systemStatus.status) {
      throw new APIError(403, `Betting with ${token} is currently disabled.`)
    }

    // isMultiCpmm covers both cpmm-multi-1 and cpmm-multi-2; the subsidy lands in
    // subsidyPool (on an independent market, its open answers') + an LP-provision
    // row, and the drizzle job injects it into the pools (losslessly via the V2
    // float-p add for cpmm-multi-2; see 2b.6).
    // Only markets of neither kind reach this, so the message needn't name cpmm-multi-2.
    if (contract.mechanism !== 'cpmm-1' && !isMultiCpmm(contract))
      throw new APIError(403, "Liquidity can't be added to this kind of market")

    // A resolved market has paid out its pools and pending subsidy, and would
    // strand this subsidy. Resolving the whole market leaves each answer's
    // resolution unset, so the answer's own guard below can't see it.
    if (contract.resolution || contract.resolutionTime)
      throw new APIError(403, 'This market has already resolved')

    // Per-answer subsidy: only meaningful for multi-choice CPMM (each answer is its own binary
    // pool). Validate the answer belongs to this contract before we move any mana.
    let answer: Answer | undefined
    if (answerId !== undefined) {
      if (!isMultiCpmm(contract))
        throw new APIError(403, 'answerId is only supported for multiple-choice CPMM markets')
      // A cpmm-multi-2 answer takes the subsidy losslessly by floating its own p.
      // A cpmm-multi-1 answer is pinned at p = 0.5, so the drizzle would throw
      // most of a subsidy away on an answer far from 50% (80% of its value at
      // 10%). Only allow it where it's lossless: cpmm-multi-2 markets, or ones
      // this add converts to cpmm-multi-2.
      if (contract.mechanism !== 'cpmm-multi-2' && !convertsToCpmmMulti2(contract))
        throw new APIError(
          403,
          "Liquidity can't be added to a single answer on this market: it was created before multiple choice markets supported it."
        )
      answer = contract.answers.find((a) => a.id === answerId)
      if (!answer) throw new APIError(404, 'Answer not found on this market')
      // A resolved answer has paid out its pools and subsidy, and never pays
      // out again, so a subsidy added to it would be lost.
      if (answer.resolution) throw new APIError(403, 'This answer is already resolved')
    }

    const { closeTime } = contract
    if (closeTime && Date.now() > closeTime) throw new APIError(403, 'This market is closed')

    if (!isFinite(amount)) throw new APIError(400, 'Invalid amount')

    const user = await getUser(userId, tx)
    if (!user) throw new APIError(401, "We couldn't find you. Sign in again.")
    if (user.userDeleted) throw new APIError(403, 'Your profile has been deleted')

    if (user.balance < amount) throw new APIError(403, 'Insufficient balance')

    const subsidyAmount = (1 - SUBSIDY_FEE) * amount

    // Lazy v1 -> v2 conversion: an explicit user addLiquidity is THE conversion trigger for a
    // cpmm-multi-1 market (the scheduler drizzle never converts — it must not flip fill semantics
    // under resting orders; see migration policy). Conversion is lossless in state: a cpmm-multi-1
    // market IS a cpmm-multi-2 market with every answer p = 0.5, so flipping the mechanism string is
    // the whole migration. p is nullable-defaulting-0.5 on read, and the first v2 drizzle deepen
    // persists each answer's concrete floated p. The mechanism flip is the API-visible version event
    // that switches reads/bets/drizzle to the v2 (lossless + reversible-fill) path. Gated behind its
    // own kill switch, separate from v2 creation, so it stays inert until deliberately enabled.
    const shouldConvertToV2 = convertsToCpmmMulti2(contract)
    // The market as this add leaves it.
    const kind = {
      mechanism: shouldConvertToV2 ? 'cpmm-multi-2' : contract.mechanism,
      shouldAnswersSumToOne:
        'shouldAnswersSumToOne' in contract ? contract.shouldAnswersSumToOne : undefined,
    }

    // On a market that can keep LP shares, before anything of this add is
    // counted: pending the rows say they own beyond what a bucket holds is
    // brought down to it, so this deposit is its provider's own whole
    // (reconcileOwnPending); and whether the market keeps LP shares, which
    // decides how the add is recorded.
    const lpUnits = usesLpUnits(kind)
    const keepsUnits = lpUnits && (await marketKeepsLpUnits(tx, contractId))
    const reconciliation = lpUnits ? await readPendingReconciliation(tx, contractId) : []

    // The last read: the balances, before the transfer is staged.
    await runTxn(tx, {
      fromId: userId,
      amount: amount,
      toId: contractId,
      toType: 'CONTRACT',
      category: 'ADD_SUBSIDY',
      token: 'M$',
      fromType: 'USER',
    })
    await writePendingReconciliation(tx, contractId, reconciliation)

    const market = contract as CPMMContract | MultiContract
    const contractUpdate: Partial<Contract> & { id: string } = {
      id: contractId,
      totalLiquidity: market.totalLiquidity + subsidyAmount,
      ...(shouldConvertToV2 ? CPMM_MULTI_2_CONVERSION_UPDATE : {}),
    }
    let updatedAnswers: Answer[] = []
    // The answers a whole-market add on an independent market went to.
    let answerIds: string[] | undefined
    if (answer) {
      // Per-answer: the subsidy lands in THAT answer's subsidyPool (drizzleAnswer deepens it
      // losslessly), and in its totalLiquidity, as addHouseSubsidyToAnswer does; the market's
      // totalLiquidity still tracks the whole market's subsidy. Both columns are nullable: a
      // null counts as 0, or the sum would be null and the add lost.
      const updated = {
        ...answer,
        totalLiquidity: (answer.totalLiquidity ?? 0) + subsidyAmount,
        subsidyPool: (answer.subsidyPool ?? 0) + subsidyAmount,
      }
      await tx.none(
        `update answers set total_liquidity = $1, subsidy_pool = $2
        where id = $3`,
        [updated.totalLiquidity, updated.subsidyPool, updated.id]
      )
      updatedAnswers = [updated]
    } else if (
      INDEPENDENT_LIQUIDITY_EARMARK_ENABLED &&
      isMultiCpmm(contract) &&
      !contract.shouldAnswersSumToOne
    ) {
      // An independent market's answers take the subsidy now, in equal shares
      // among those open, as their own pending subsidy: an answer added later
      // gets none of it, and a cancelled answer refunds exactly its share.
      updatedAnswers = await addSubsidyToOpenAnswers(tx, contract.answers, subsidyAmount)
      // Resolving the last open answer resolves the market.
      if (updatedAnswers.length === 0) throw new APIError(403, 'This market has already resolved')
      answerIds = updatedAnswers.map((a) => a.id)
    } else {
      contractUpdate.subsidyPool = (market.subsidyPool ?? 0) + subsidyAmount
    }
    await updateData(tx, 'contracts', 'id', contractUpdate)

    // On a market that keeps LP shares, the add is the provider's own
    // pending liquidity, with no shares yet: the drizzle issues them part by
    // part as it deploys it, at what the pools are worth then
    // (getAddLiquidityFields). Nothing is priced now. Otherwise main's row,
    // counted at par.
    const liquidity = await insertLiquidity(tx, {
      ...getNewLiquidityProvision(userId, subsidyAmount, contract, answerId, answerIds),
      ...getAddLiquidityFields(kind, subsidyAmount, keepsUnits),
    })
    const revision = await advanceMarketRevision(tx, contract)

    return {
      result: liquidity,
      continue: async () => {
        broadcastUpdatedContract(contract.visibility, contractUpdate, revision)
        // Only what the add changed: the answers' new pending subsidy.
        // Without it, open pages count the subsidy as active until a reload.
        if (updatedAnswers.length > 0)
          broadcastUpdatedAnswers(
            contractId,
            updatedAnswers.map(({ id, subsidyPool, totalLiquidity }) => ({
              id,
              subsidyPool,
              totalLiquidity,
            })),
            revision
          )
        await onCreateLiquidityProvision(liquidity)
      },
    }
  })
}
