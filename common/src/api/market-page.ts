/** A Member shown by face on the market page: their avatar and name. */
export type MarketFace = {
  id: string
  username: string
  name: string
  /** Undefined for a Member with no photo, who is shown by initials. */
  avatarUrl?: string
}

/**
 * The earliest Member whose first Bet on a resolved Market was on the winning
 * side: YES or NO on a yes/no market, YES on the winning answer otherwise.
 */
export type FirstCaller = MarketFace & {
  outcome: 'YES' | 'NO'
  /** The answer bet on, on a multiple-choice market. */
  answerId?: string
  /** The Chance when they bet, before their Bet moved it. */
  prob: number
  time: number
}

/** The Member whose Position on a resolved Market made the most. */
export type BiggestWinner = MarketFace & { profit: number }

/**
 * What the market page shows beyond the Market itself, read in one batch:
 * whether any of its Bets came through the API, and once it resolved, its
 * first caller and biggest winner.
 */
export type MarketPageDetails = {
  hasApiBets: boolean
  // Members holding shares in an outcome that hasn't settled: who is waiting
  // on the market's resolution.
  waitingHolders: number
  firstCaller?: FirstCaller
  biggestWinner?: BiggestWinner
}
