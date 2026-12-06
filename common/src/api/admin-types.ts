/** A scheduled job, and how its runs have gone. */
export type JobStatus = {
  name: string
  /** A croner pattern, seconds first. */
  schedule: string
  mode: 'inline' | 'workflow'
  description: string
  lastStartTime: number | null
  /** When the last successful run ended. */
  lastEndTime: number | null
  lastError: string | null
  lastErrorTime: number | null
  /** A run holds the job's lease now. */
  running: boolean
}

/** Counts over the last day, week and month. */
export type PeriodCounts = { day: number; week: number; month: number }

export type InstanceStats = {
  users: number
  /** Users who traded or commented in the period. */
  activeUsers: PeriodCounts
  newUsers: PeriodCounts
  marketsCreated: PeriodCounts
  bets: PeriodCounts
  comments: PeriodCounts
  /** Mana traded (bought or sold) in the period. */
  volume: PeriodCounts
  pendingInvitations: number
  /** Mana in users' balances. */
  totalBalance: number
}
