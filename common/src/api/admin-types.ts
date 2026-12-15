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

/** How far back Admin → Analytics looks. */
export const ANALYTICS_PERIODS = ['day', 'week', 'month'] as const
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number]

/** Traffic to one API endpoint or page route, and how it went. */
export type RouteHealth = {
  name: string
  requests: number
  /** 4xx responses. */
  clientErrors: number
  /** 5xx responses. */
  serverErrors: number
  /** Time spent waiting on I/O, in milliseconds: the median and the 95th percentile. */
  p50Ms: number
  p95Ms: number
}

/**
 * What Workers Analytics Engine recorded over a period (ADR 0007), or why it
 * can't be read: the Analytics SQL binding is unbound (as in local
 * development) or its query failed.
 */
export type AnalyticsReport =
  | { available: false; reason: 'unbound' | 'failed'; message?: string }
  | {
      available: true
      period: AnalyticsPeriod
      /** Activity per hour (a day) or per UTC day (a week, a month), oldest first. */
      activity: { time: number; events: number; members: number; requests: number }[]
      /** The most recorded track() events, and how many members sent each. */
      events: { name: string; count: number; members: number }[]
      api: RouteHealth[]
      pages: RouteHealth[]
      jobs: {
        name: string
        runs: number
        failed: number
        deferred: number
        busy: number
        p95Ms: number
      }[]
      emails: { name: string; outcome: string; count: number }[]
      realtime: {
        connects: number
        refused: number
        closes: number
        subscribes: number
        broadcasts: number
        framesSent: number
        /** The most sockets open at once, from the minutely sweep. */
        peakSockets: number
      }
    }
