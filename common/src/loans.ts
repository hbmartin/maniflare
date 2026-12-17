import { sumBy } from 'lodash'
import { PortfolioMetrics } from './portfolio-metrics'
import { ContractMetric } from './contract-metric'
import { startOfDayMs } from 'common/streak-snapshot'

export type LoanTrackingRow = {
  id?: number
  user_id: string
  contract_id: string
  answer_id: string | null
  loan_day_integral: number
  last_loan_update_time: number
}

const MAX_LOAN_NET_WORTH_PERCENT = 1.0 // 100% max total for all loans (free + margin)
const DAILY_LOAN_NET_WORTH_PERCENT = 0.1 // 10% max per day for general loans
export const MAX_MARKET_LOAN_NET_WORTH_PERCENT = 0.05 // 5% of net worth per market
export const LOAN_DAILY_INTEREST_RATE = 0.0003 // 0.03% per day (margin loans only)
export const FREE_LOAN_POSITION_PERCENT = 0.01 // 1% of position value for daily free loan
export const MS_PER_DAY = 24 * 60 * 60 * 1000
export const MIN_TRADERS_FOR_MARKET_LOAN = 10
export const MIN_AGE_HOURS_FOR_MARKET_LOAN = 24

/** The start of the day in the instance timezone: free loans reset then. */
export const getInstanceMidnight = (date: Date = new Date()): Date => new Date(startOfDayMs(date))

/**
 * When the next day starts in the instance timezone: the next free loan's
 * earliest time. 36 hours past today's start is always within tomorrow,
 * which is 23 to 25 hours long.
 */
export const nextInstanceMidnightMs = (now: Date, timeZone: string): number =>
  startOfDayMs(new Date(startOfDayMs(now, timeZone) + 36 * 60 * 60 * 1000), timeZone)

/**
 * Check if user can claim daily free loan (hasn't claimed since today's
 * start in the instance timezone).
 */
export const canClaimDailyFreeLoan = (
  lastClaimTime: number | null | undefined,
  now: Date = new Date()
): boolean => {
  if (!lastClaimTime) return true
  return new Date(lastClaimTime) < getInstanceMidnight(now)
}

/**
 * Calculate free loan available for a single position.
 * Free loan = min(X% of payout value, cost basis/invested amount)
 */
export const calculatePositionFreeLoan = (
  positionPayout: number,
  invested: number,
  freeLoanRate: number = FREE_LOAN_POSITION_PERCENT
): number => {
  if (positionPayout <= 0 || invested <= 0) return 0
  return Math.min(positionPayout * freeLoanRate, invested)
}

/**
 * Calculate total free loan available across all eligible positions.
 */
export const calculateTotalFreeLoanAvailable = (
  metrics: Array<{ payout: number; invested: number }>,
  freeLoanRate: number = FREE_LOAN_POSITION_PERCENT
): number => {
  return sumBy(metrics, (m) => calculatePositionFreeLoan(m.payout, m.invested, freeLoanRate))
}

export type MarketLoanEligibility = {
  eligible: boolean
  reason?: string
}

/**
 * Check if a market is eligible for new loans.
 * Criteria:
 * - Market must be listed (visibility = 'public')
 * - Market must be ranked (isRanked != false)
 * - Market must have > 10 traders
 * - Market must have existed for 24+ hours
 */
export const isMarketEligibleForLoan = (market: {
  visibility: string
  isRanked?: boolean
  uniqueBettorCount: number
  createdTime: number
}): MarketLoanEligibility => {
  const now = Date.now()
  const ageHours = (now - market.createdTime) / (1000 * 60 * 60)

  if (market.visibility !== 'public') {
    return { eligible: false, reason: 'Market must be listed (public)' }
  }

  if (market.isRanked === false) {
    return { eligible: false, reason: 'Market must be ranked' }
  }

  if (market.uniqueBettorCount <= MIN_TRADERS_FOR_MARKET_LOAN) {
    return {
      eligible: false,
      reason: `Market must have more than ${MIN_TRADERS_FOR_MARKET_LOAN} traders`,
    }
  }

  if (ageHours < MIN_AGE_HOURS_FOR_MARKET_LOAN) {
    return {
      eligible: false,
      reason: `Market must be at least ${MIN_AGE_HOURS_FOR_MARKET_LOAN} hours old`,
    }
  }

  return { eligible: true }
}

const overLeveraged = (loanTotal: number, investmentValue: number) =>
  loanTotal / investmentValue >= 8

/**
 * Whether a user's bonusEligibility state permits taking loans. Super-banned
 * users ('ineligible') can't borrow. This is necessary but not sufficient:
 * callers must ALSO check user_bans independently (see claim-free-loan).
 */
export const canTakeLoans = (user: { bonusEligibility?: string | undefined }): boolean =>
  user.bonusEligibility !== 'ineligible'

export const isUserEligibleForLoan = (portfolio: PortfolioMetrics) => {
  const { investmentValue, loanTotal } = portfolio
  return investmentValue > 0 && !overLeveraged(loanTotal ?? 0, investmentValue)
}

export type LoanWithInterest = {
  contractId: string
  answerId: string | null
  principal: number
  interest: number
  total: number
  lastUpdateTime: number
}

/**
 * Calculate margin loan with accrued interest.
 * Only margin loans (marginLoan field) accrue interest.
 * Free loans (loan field) are interest-free forever.
 */
export const calculateLoanWithInterest = (
  metric: ContractMetric,
  tracking: LoanTrackingRow | undefined,
  now: number = Date.now()
): LoanWithInterest => {
  // Only margin loans accrue interest
  const principal = metric.marginLoan ?? 0
  if (principal === 0) {
    return {
      contractId: metric.contractId,
      answerId: metric.answerId,
      principal: 0,
      interest: 0,
      total: 0,
      lastUpdateTime: now,
    }
  }

  if (!tracking) {
    // Margin loan without tracking - treat as no interest yet
    return {
      contractId: metric.contractId,
      answerId: metric.answerId,
      principal,
      interest: 0,
      total: principal,
      lastUpdateTime: now,
    }
  }

  const daysSinceLastUpdate = (now - tracking.last_loan_update_time) / MS_PER_DAY
  const finalIntegral = tracking.loan_day_integral + principal * daysSinceLastUpdate
  const interest = finalIntegral * LOAN_DAILY_INTEREST_RATE

  return {
    contractId: metric.contractId,
    answerId: metric.answerId,
    principal,
    interest,
    total: principal + interest,
    lastUpdateTime: tracking.last_loan_update_time,
  }
}

/**
 * Calculate the maximum general loan amount based on equity.
 * Using equity (net worth minus loans) instead of net worth prevents
 * the compounding loop where borrowing increases borrowing capacity.
 */
export const calculateMaxGeneralLoanAmount = (
  equity: number,
  maxLoanPercent: number = MAX_LOAN_NET_WORTH_PERCENT
): number => {
  return equity * maxLoanPercent
}

/**
 * Calculate the daily loan limit based on equity.
 * Using equity ensures borrowing doesn't inflate the daily limit.
 */
export const calculateDailyLoanLimit = (equity: number): number => {
  return equity * DAILY_LOAN_NET_WORTH_PERCENT
}

/**
 * Calculate the maximum loan per market based on equity.
 * Using equity prevents per-market limits from growing with outstanding loans.
 */
export const calculateMarketLoanMax = (equity: number): number => {
  return equity * MAX_MARKET_LOAN_NET_WORTH_PERCENT
}
