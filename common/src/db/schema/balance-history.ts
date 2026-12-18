import { index, integer, real, sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core'
import { sql } from 'drizzle-orm'

// An exact Balance observation. A null Balance marks the start of an interval
// for which there is no reliable observation. id breaks ties within a ms.
export const memberBalanceHistory = sqliteTable(
  'member_balance_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: text('user_id').notNull(),
    effectiveTime: integer('effective_time').notNull(),
    balance: real('balance'),
    seed: integer('seed', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    index('member_balance_history_user_time').on(t.userId, t.effectiveTime, t.id),
    index('member_balance_history_seed')
      .on(t.userId)
      .where(sql`seed = 1`),
  ]
)

export const balanceHistoryState = sqliteTable('balance_history_state', {
  id: integer('id').primaryKey(),
  cutoverAt: integer('cutover_at'),
  lastTime: integer('last_time').notNull().default(0),
  framed: integer('framed', { mode: 'boolean' }).notNull().default(false),
  backfillReady: integer('backfill_ready', { mode: 'boolean' }).notNull().default(false),
  backfillCursor: text('backfill_cursor'),
})

export const balanceHistoryPending = sqliteTable('balance_history_pending', {
  userId: text('user_id').primaryKey(),
})

export const balanceHistoryFence = sqliteTable(
  'balance_history_fence',
  {
    source: integer('source').notNull(),
    sourceId: text('source_id').notNull(),
    userId: text('user_id'),
    effectiveTime: integer('effective_time'),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.sourceId] }),
    index('balance_history_first_fill')
      .on(t.userId, t.effectiveTime)
      .where(sql`source = 3`),
    index('balance_history_unstamped_fills')
      .on(t.effectiveTime)
      .where(sql`source = 3 and effective_time is null`),
  ]
)
