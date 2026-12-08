import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { nowMs } from './helpers'

// One row per scheduled job: its runs, lease and last failure.
export const schedulerInfo = sqliteTable(
  'scheduler_info',
  {
    id: integer('id').primaryKey(),
    jobName: text('job_name').notNull(),
    lastStartTime: integer('last_start_time'),
    /** When the last run that succeeded ended. */
    lastEndTime: integer('last_end_time'),
    /** The scheduled time last dispatched, so a firing runs a job once. */
    lastSlot: integer('last_slot'),
    /** A run holds the job until then, so runs never overlap. */
    leaseUntil: integer('lease_until'),
    /**
     * Who holds the lease: a Workflow instance's id, so a retry of that
     * instance takes it back; null for an inline run.
     */
    leaseOwner: text('lease_owner'),
    leaseAttempt: text('lease_attempt'),
    lastError: text('last_error'),
    lastErrorTime: integer('last_error_time'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [uniqueIndex('scheduler_info_job_name_key').on(t.jobName)]
)

// A run and its award plan are inserted together, even for an empty plan.
export const bountyRuns = sqliteTable('bounty_runs', {
  id: text('id').primaryKey(),
  startedAt: integer('started_at').notNull(),
})

export const scheduledBountyAwards = sqliteTable(
  'scheduled_bounty_awards',
  {
    runId: text('run_id')
      .notNull()
      .references(() => bountyRuns.id, { onDelete: 'cascade' }),
    contractId: text('contract_id').notNull(),
    commentId: text('comment_id').notNull(),
    fromUserId: text('from_user_id').notNull(),
    toUserId: text('to_user_id').notNull(),
    amount: real('amount').notNull(),
    txnId: text('txn_id'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.contractId, t.commentId] })]
)

// A queued email's claim. retry_at is when another delivery may claim it:
// a short lease after a claim, a cooldown after a definite refusal. It is
// null once a send has started, sealing the email against duplicates.
export const queuedEmailDeliveries = sqliteTable(
  'queued_email_deliveries',
  {
    id: text('id').primaryKey(),
    claimToken: text('claim_token').notNull(),
    retryAt: integer('retry_at'),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('queued_email_deliveries_expires_at').on(t.expiresAt)]
)

// Admin kill switch for trading, keyed by token ('MANA').
export const systemTradingStatus = sqliteTable('system_trading_status', {
  token: text('token').primaryKey(),
  status: integer('status', { mode: 'boolean' }).notNull(),
})

export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
    userId: text('user_id').notNull(),
    contractId: text('contract_id'),
    commentId: text('comment_id'),
    betId: text('bet_id'),
    data: text('data', { mode: 'json' }).$type<Record<string, any>>(),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  // New in the port: unresolve looks up a market's latest 'resolve market'.
  (t) => [index('audit_events_contract_name').on(t.contractId, t.name)]
)

export const platformCalibration = sqliteTable('platform_calibration', {
  id: integer('id').primaryKey(),
  data: text('data', { mode: 'json' }).$type<Record<string, any>>().notNull(),
  createdTime: integer('created_time').notNull().default(nowMs()),
})

// Always empty. The D1 facade's tx.assert() inserts ok = 0 here to abort an
// atomic batch when an invariant is violated.
export const assertions = sqliteTable(
  '_assertions',
  {
    ok: integer('ok').notNull(),
  },
  () => [check('assertions_ok', sql`ok = 1`)]
)
