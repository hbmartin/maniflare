import { claimFreeLoan } from '../claim-free-loan'
import { getFreeLoanAvailable } from '../get-free-loan-available'
import { getMarketLoanMax } from '../get-market-loan-max'
import { getNextLoanAmount } from '../get-next-loan-amount'
import { getTotalLoanAmount } from '../get-total-loan-amount'
import { rebalancePosition } from '../rebalance-position'
import { repayLoan } from '../repay-loan'
import type { Handlers } from './types'

// Loans: what a User could borrow and what they owe, and taking and repaying
// them. Taking and repaying move mana, so they run in the write coordinator
// (see ../coordinator.ts), as does rebalancing a position, which repays the
// loan on the shares it redeems.
export const loansHandlers: Handlers = {
  'get-total-loan-amount': getTotalLoanAmount,
  'get-next-loan-amount': getNextLoanAmount,
  'get-free-loan-available': getFreeLoanAvailable,
  'get-market-loan-max': getMarketLoanMax,
  'claim-free-loan': claimFreeLoan,
  'repay-loan': repayLoan,
  'market/:contractId/rebalance': rebalancePosition,
}
