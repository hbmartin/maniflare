import type { RowPosition } from './api/market-row'

// What Home shows above the Markets list (decision Q22).

/** A Market in Home's Needs you section. */
export type NeedsYouMarket = {
  id: string
  slug: string
  creatorUsername: string
  question: string
  closeTime: number
  /** The Members holding shares in an outcome that hasn't settled. */
  waiting: number
  /** The Member's Position, for a market of theirs that closes soon. */
  position?: RowPosition
}

/**
 * What waits on the Member: their closed Markets that nobody has resolved,
 * and their Positions in Markets that close within NEEDS_YOU_CLOSING_DAYS.
 */
export type NeedsYou = { toResolve: NeedsYouMarket[]; closingSoon: NeedsYouMarket[] }

export const NEEDS_YOU_CLOSING_DAYS = 7

/** Your line's sparkline covers this many days. */
export const HISTORY_DAYS = 14

/** Each list of Needs you shows at most this many Markets. */
export const NEEDS_YOU_LIMIT = 10

/**
 * Home's Your line, and the Get started checklist's progress. The period
 * figures are Betting profit, since the start of the Member's day and week.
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
