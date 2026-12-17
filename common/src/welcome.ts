// The welcome page a new Member sees once, after picking a username
// (decision Q29).

/** The busiest open yes-or-no Market: the welcome page's example and first bet. */
export type WelcomeMarket = {
  id: string
  slug: string
  creatorUsername: string
  question: string
  /** Its Chance now, 0 to 1. */
  prob: number
  /** How many Members have bet on it. */
  traders: number
}

export type Welcome = {
  /** The Mana the Member's Invitation started them with. */
  startingMana: number
  /** Null when no yes-or-no Market is open. */
  market: WelcomeMarket | null
}

/** "Lately", for the busiest Market: the Members who bet on it in this many days. */
export const WELCOME_BUSY_DAYS = 7

/** The first bet's amounts, the first chosen to begin with. */
export const WELCOME_BET_AMOUNTS = [10, 25, 50] as const
