import { getFreeLoanAvailable } from '../get-free-loan-available'
import { getMarketLoanMax } from '../get-market-loan-max'
import { getNextLoanAmount } from '../get-next-loan-amount'
import { getTotalLoanAmount } from '../get-total-loan-amount'
import type { Handlers } from './types'

// What a User could borrow and what they owe. Taking and repaying loans moves
// mana, so it waits for the write coordinator (Phase 3).
export const loansHandlers: Handlers = {
  'get-total-loan-amount': getTotalLoanAmount,
  'get-next-loan-amount': getNextLoanAmount,
  'get-free-loan-available': getFreeLoanAvailable,
  'get-market-loan-max': getMarketLoanMax,
}
