import { keyBy } from 'lodash'
import { getNewLiquidityProvision } from 'common/add-liquidity'
import { getCpmmInitialLiquidity } from 'common/antes'
import {
  BinaryContract,
  Contract,
  CPMMMultiContract,
  INDEPENDENT_LIQUIDITY_EARMARK_ENABLED,
  isMultiCpmm,
} from 'common/contract'
import { APIError } from 'common/api/utils'
import type { LiquidityProvision } from 'common/liquidity-provision'
import { withSubsidyOnOpenAnswers } from './supabase/answers'
import type { TxnData } from './txn/run-txn'

/**
 * A new Market's opening liquidity: the ante's provisions, and any subsidy
 * beyond the ante, which the Market (or each answer of an independent
 * multi-choice Market) holds as pending subsidy. Sets the totals on
 * `contract` before it is written, and returns the provisions and the
 * transfers to write with it.
 */
export function planAntes(
  providerId: string,
  contract: Contract,
  ante: number,
  totalMarketCost: number
) {
  const provisions: Omit<LiquidityProvision, 'id'>[] = []
  const txns: TxnData[] = [
    {
      fromId: providerId,
      fromType: 'USER',
      toId: contract.id,
      toType: 'CONTRACT',
      amount: ante,
      token: 'M$',
      category: 'CREATE_CONTRACT_ANTE',
    },
  ]
  // NOTE: these branches must cover cpmm-multi-2 as well as cpmm-multi-1 — the
  // ante LiquidityProvision row is what records the creator as the pool's LP, so
  // that resolution returns the pools' resolved value to them (without it the
  // ante is stranded). `isMultiCpmm` covers both mechanisms.
  if (isMultiCpmm(contract) && !contract.shouldAnswersSumToOne) {
    const { answers } = contract
    // Each answer's pool was seeded with an even share of the ante. Record
    // that, not the pool's geometric mean: the two agree for an answer that
    // opened at 50%, but the mean understates it for one that opened
    // elsewhere, and this amount is what a cancellation refunds.
    const answerAnte = ante / answers.length
    for (const answer of answers)
      provisions.push(
        getCpmmInitialLiquidity(
          providerId,
          contract,
          answerAnte,
          contract.createdTime,
          answer.id
        )
      )
  } else if (isMultiCpmm(contract) || contract.mechanism === 'cpmm-1') {
    provisions.push(
      getCpmmInitialLiquidity(
        providerId,
        contract as BinaryContract | CPMMMultiContract,
        ante,
        contract.createdTime
      )
    )
  }

  const drizzledAmount = totalMarketCost - ante
  if (
    drizzledAmount <= 0 ||
    !(contract.mechanism === 'cpmm-1' || isMultiCpmm(contract))
  )
    return { provisions, txns }

  txns.push({
    fromId: providerId,
    fromType: 'USER',
    toId: contract.id,
    toType: 'CONTRACT',
    amount: drizzledAmount,
    token: 'M$',
    category: 'ADD_SUBSIDY',
  })
  contract.totalLiquidity += drizzledAmount
  if (
    INDEPENDENT_LIQUIDITY_EARMARK_ENABLED &&
    isMultiCpmm(contract) &&
    !contract.shouldAnswersSumToOne
  ) {
    // The answers take it as their own pending subsidy, in equal shares,
    // as a later whole-market add does (addSubsidyToOpenAnswers). Pages take
    // the answers' pending subsidy off the market's total to show what is
    // active.
    const answers = withSubsidyOnOpenAnswers(contract.answers, drizzledAmount)
    if (answers.length === 0)
      throw new APIError(400, 'Multiple choice markets need an answer')
    const updatedById = keyBy(answers, 'id')
    contract.answers = contract.answers.map((a) => updatedById[a.id] ?? a)
    provisions.push(
      getNewLiquidityProvision(
        providerId,
        drizzledAmount,
        contract,
        undefined,
        answers.map((a) => a.id)
      )
    )
  } else {
    contract.subsidyPool = (contract.subsidyPool ?? 0) + drizzledAmount
    provisions.push(
      getNewLiquidityProvision(providerId, drizzledAmount, contract)
    )
  }
  return { provisions, txns }
}
