import { addObjects } from 'common/util/object'

const TAKER_FEE_CONSTANT = 0
export const getTakerFee = (shares: number, prob: number) => {
  return TAKER_FEE_CONSTANT * prob * (1 - prob) * shares
}

export const getFeesSplit = (totalFees: number) => {
  return {
    creatorFee: 0,
    platformFee: totalFees,
    liquidityFee: 0,
  }
}

export const FLAT_TRADE_FEE = 0
export const FLAT_COMMENT_FEE = 1

export type Fees = {
  creatorFee: number
  platformFee: number
  liquidityFee: number
}

export const noFees: Fees = {
  creatorFee: 0,
  platformFee: 0,
  liquidityFee: 0,
}

export const getFeeTotal = (fees: Fees) => {
  return fees.creatorFee + fees.platformFee + fees.liquidityFee
}

export const sumAllFees = (fees: Fees[]) => {
  let totalFees = noFees
  fees.forEach((totalFee) => (totalFees = addObjects(totalFees, totalFee)))
  return getFeeTotal(totalFees)
}
