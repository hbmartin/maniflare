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

/** The Invitation a Member joined on, as the Admin's Member page shows it. */
export type AdminMemberInvitation = {
  id: string
  email: string
  startingMana: number
  /** The role the Invitation gave, if any. */
  role: 'admin' | 'mod' | null
  createdTime: number
  acceptedTime: number | null
  /** Who made it; null for the Invitations INITIAL_ADMIN_EMAILS made. */
  invitedBy: { id: string; username: string } | null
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
 * How an email went where it was sent (deliverEmail): sent, written to the
 * logs, refused for good by the provider, sent or not (a timeout or an
 * unknown error), held back by the provider's rate limits, not sent for want
 * of the EMAIL binding, or not sent because it was no longer due (a digest
 * whose member left or unsubscribed).
 */
export const EMAIL_DELIVERY_OUTCOMES = [
  'sent',
  'logged',
  'refused',
  'unknown',
  'rate-limited',
  'unconfigured',
  'skipped',
] as const
/** What the email queue did with a message, apart from sending it. */
export const EMAIL_QUEUE_OUTCOMES = [
  'retried',
  'waiting',
  'dead-lettered',
  'expired',
  'duplicate',
] as const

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
      /**
       * Whether Analytics Engine kept a sample of the period's points: its
       * counts are then estimates, and a member with few points can be
       * missing from member counts and from their own report.
       */
      sampled: boolean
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
        p95Ms: number | null
      }[]
      /** Each email's outcomes: where it was sent, and in the queue. */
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
