import { IMPORTANCE_MINUTE_INTERVAL } from 'shared/importance-score'
import { CREATOR_UPDATE_FREQUENCY } from 'shared/update-creator-metrics-core'

// The scheduled jobs: when each runs, and how.
//
// Schedules are croner patterns with seconds first. A pattern that names an
// hour, day, month or weekday keeps the instance timezone's clock (croner
// runs it once on DST changes: a time skipped in spring runs an hour later,
// a time repeated in autumn runs the first time). A pattern that names none
// is an interval and keeps UTC, so it runs straight through DST changes.
//
// `inline` jobs run in the minute's cron invocation. `workflow` jobs, the
// long ones, each run as a Workflow instance, with retries.

export type JobMode = 'inline' | 'workflow'
export type JobSpec = { schedule: string; mode: JobMode; description: string }

export const JOBS = {
  'expire-limit-orders': {
    schedule: '0 * * * * *',
    mode: 'inline',
    description: 'Cancels limit orders past their expiry.',
  },
  'poll-poll-resolutions': {
    schedule: '0 * * * * *',
    mode: 'inline',
    description: 'Resolves polls that have closed.',
  },
  'denormalize-answers': {
    schedule: '0 * * * * *',
    mode: 'inline',
    description: "Copies answers' probabilities onto their markets.",
  },
  'finish-deactivations': {
    schedule: '0 * * * * *',
    mode: 'inline',
    description: 'Retries revoking sessions and websockets of Deactivated users.',
  },
  'backfill-balance-history': {
    schedule: '0 */5 * * * *',
    mode: 'workflow',
    description: 'Reconstructs pre-cutover Balance history for the Club Leaderboard.',
  },
  'update-user-portfolio-histories': {
    schedule: '30 * * * * *',
    mode: 'inline',
    description: "Records recently active users' portfolio values.",
  },
  'score-contracts': {
    schedule: `0 */${IMPORTANCE_MINUTE_INTERVAL} * * * *`,
    mode: 'inline',
    description: "Updates markets' importance scores.",
  },
  'drizzle-liquidity': {
    schedule: '0 */7 * * * *',
    mode: 'inline',
    description: 'Moves pending liquidity into markets.',
  },
  'auto-leagues-cycle': {
    schedule: '0 */10 * * * *',
    mode: 'inline',
    description: 'Ends league seasons and starts the next.',
  },
  'update-league': {
    schedule: '0 */15 * * * *',
    mode: 'workflow',
    description: "Recomputes league members' standings.",
  },
  'update-contract-metrics': {
    schedule: '0 */21 * * * *',
    mode: 'inline',
    description: "Updates recently traded markets' metrics.",
  },
  'group-importance-score': {
    schedule: '0 6 * * * *',
    mode: 'inline',
    description: "Updates topics' importance scores.",
  },
  'send-contract-movement-notifications': {
    schedule: '0 12 * * * *',
    mode: 'inline',
    description: 'Notifies followers of markets that moved.',
  },
  'auto-award-bounty': {
    schedule: '0 55 * * * *',
    mode: 'inline',
    description: 'Pays out bounties that have ended.',
  },
  'update-creator-metrics': {
    schedule: `0 ${CREATOR_UPDATE_FREQUENCY} * * * *`,
    mode: 'inline',
    description: "Updates market creators' trader counts.",
  },
  'send-market-close-emails': {
    schedule: '0 0 * * * *',
    mode: 'inline',
    description: 'Tells creators their markets have closed.',
  },
  'unban-users': {
    schedule: '0 0 * * * *',
    mode: 'inline',
    description: 'Lifts bans that have ended.',
  },
  'reset-betting-streaks': {
    schedule: '0 0 0 * * *',
    mode: 'inline',
    description: 'Ends the betting streaks of users who skipped a day.',
  },
  'reset-quests-stats': {
    schedule: '0 0 0 * * *',
    mode: 'inline',
    description: 'Starts a new day of quests.',
  },
  'reset-weekly-quests-stats': {
    schedule: '0 0 0 * * 1',
    mode: 'inline',
    description: 'Starts a new week of quests on Monday.',
  },
  'clean-old-notifications': {
    schedule: '0 30 1 * * *',
    mode: 'inline',
    description: 'Deletes old notifications, finished bounty runs and email digests.',
  },
  'update-user-metric-periods': {
    schedule: '0 0 2 * * *',
    mode: 'workflow',
    description: "Updates users' daily, weekly and monthly profits.",
  },
  'refresh-achievements': {
    schedule: '0 30 2 * * *',
    mode: 'workflow',
    description: 'Rebuilds the achievement rankings.',
  },
  'downsample-portfolio-history': {
    schedule: '0 50 4 * * *',
    mode: 'workflow',
    description: 'Thins out old portfolio history.',
  },
  'update-contract-metrics-full': {
    schedule: '0 30 5 * * *',
    mode: 'workflow',
    description: "Updates every market's metrics.",
  },
  'send-unseen-notifications': {
    schedule: '0 0 13 * * *',
    mode: 'workflow',
    description: 'Emails users about markets that moved while they were away.',
  },
  'recover-movement-digests': {
    schedule: '0 7,22,37,52 * * * *',
    mode: 'inline',
    description:
      'Republishes eligible pending movement digests or sends them without an email queue.',
  },
} satisfies Record<string, JobSpec>

export type JobName = keyof typeof JOBS

export const JOB_NAMES = Object.keys(JOBS) as JobName[]

export const isJobName = (name: string): name is JobName =>
  Object.prototype.hasOwnProperty.call(JOBS, name)

/** A Workflow instance id: one per job and scheduled time. */
export const jobInstanceId = (job: JobName, slot: number | 'manual') =>
  slot === 'manual' ? `${job}-manual-${Date.now()}` : `${job}-${slot}`
