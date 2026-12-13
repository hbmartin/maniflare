export type PortfolioMetrics = {
  investmentValue: number
  cashInvestmentValue: number
  balance: number
  cashBalance: number
  spiceBalance: number
  totalDeposits: number
  totalCashDeposits: number
  loanTotal: number
  timestamp: number
  profit?: number
  userId: string
}
export type LivePortfolioMetrics = PortfolioMetrics & {
  dailyProfit: number
}

// The most rows Daily Profit lists: the day's biggest gains and losses, half
// each. The server computes this many per user and trims to a smaller limit.
export const DAILY_CHANGES_MAX_LIMIT = 24
