import { Contract, CPMMContract, isMultiCpmm, MultiContract } from './contract'
import { LiquidityProvision } from './liquidity-provision'
import { removeUndefinedProps } from './util/object'

/**
 * Whether Liquidity can be added to a whole market: one with pools that is
 * still open and public. The server refuses a closed market, and only a
 * public one takes adds in the liquidity modal. `isClosed` is the caller's,
 * so the page that tracks the close re-renders with it.
 */
export const canAddLiquidity = (
  contract: Contract,
  isClosed: boolean
): contract is CPMMContract | MultiContract =>
  (contract.mechanism === 'cpmm-1' || isMultiCpmm(contract)) &&
  !contract.isResolved &&
  !isClosed &&
  contract.visibility === 'public'

export const getNewLiquidityProvision = (
  userId: string,
  amount: number,
  contract: CPMMContract | MultiContract,
  answerId?: string,
  // The answers a whole-market provision on an independent multiple choice
  // market was split among.
  answerIds?: string[]
) => {
  let pool: { [outcome: string]: number } | undefined
  if (contract.mechanism === 'cpmm-1') {
    pool = contract.pool
  }

  const newLiquidityProvision: Omit<LiquidityProvision, 'id'> = removeUndefinedProps({
    userId: userId,
    contractId: contract.id,
    answerId,
    answerIds,
    amount,
    pool,
    createdTime: Date.now(),
  })

  return newLiquidityProvision
}
