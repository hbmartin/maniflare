export type PortfolioMetrics = {
  investmentValue: number
  balance: number
  totalDeposits: number
  loanTotal: number
  timestamp: number
  profit?: number
  userId: string
}
export type LivePortfolioMetrics = PortfolioMetrics & {
  dailyProfit: number
  /** Balance, plus open Position values, minus Loans (GLOSSARY.md). */
  netWorth: number
  /** Net worth minus all Mana received other than from Bets. */
  bettingProfit: number
  /** The Mana the Member's Invitation started them with. */
  startingMana: number
  /** Net worth minus starting Mana. */
  totalGain: number
}

// The most rows Daily Profit lists: the day's biggest gains and losses, half
// each. The server computes this many per user and trims to a smaller limit.
export const DAILY_CHANGES_MAX_LIMIT = 24
