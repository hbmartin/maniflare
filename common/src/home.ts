// What Home shows above the Markets list (decision Q22).

/** A closed Market the Member created, waiting for them to resolve it. */
export type MarketToResolve = {
  slug: string
  creatorUsername: string
  question: string
  /** The Members holding shares in an outcome that hasn't settled. */
  waiting: number
}

/** Your line's sparkline covers this many days. */
export const HISTORY_DAYS = 14

/**
 * Home's Your line, the Get started checklist's progress and the Market the
 * greeting asks the Member to resolve. The period figures are Betting
 * profit, since the start of the Member's day and week.
 */
export type HomeSummary = {
  netWorth: number
  today: number
  thisWeek: number
  /** Days in a row with a bet, and whether today's bet is in. */
  streak: number
  streakToday: boolean
  /** Where the Member's Net worth ranks in the Club (1 is the top), of `members`. */
  rank?: number
  members?: number
  /** Net worth at the end of each of the last HISTORY_DAYS days, oldest first, then now. */
  history?: number[]
  /** The last to close of the Member's own Markets that nobody has resolved. */
  toResolve?: MarketToResolve
  /**
   * Whether each step is done; null for a step the Member can't take: one
   * an active ban blocks, or Invite when the Invitation policy doesn't let
   * them invite.
   */
  checklist: {
    bet: boolean | null
    comment: boolean | null
    create: boolean | null
    invite: boolean | null
  }
}
