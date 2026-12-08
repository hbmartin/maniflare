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

import type { BanType, PrivateUser, User, UserRole } from 'common/user'
import { nowMs } from './helpers'

export const users = sqliteTable(
  'users',
  {
    // Equals the better-auth user id, so there is no random default.
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    username: text('username').notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
    data: text('data', { mode: 'json' }).$type<User>().notNull(),
    balance: real('balance').notNull().default(0),
    totalDeposits: real('total_deposits').notNull().default(0),
    lastFreeLoanClaim: integer('last_free_loan_claim'),
    isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
    role: text('role').$type<UserRole>(),
    deactivatedTime: integer('deactivated_time'),
    authRevokedBefore: integer('auth_revoked_before'),
  },
  (t) => [
    index('user_username_idx').on(t.username),
    // Postgres left uniqueness to a check-then-insert in app code, which races.
    uniqueIndex('users_username_unique').on(sql`lower(username)`),
    index('users_name_idx').on(t.name),
    index('users_created_time').on(t.createdTime),
    check('users_role_check', sql`role in ('admin', 'mod')`),
  ]
)

// Retained until KV and realtime have both processed the revocation.
export const deactivationCleanup = sqliteTable('deactivation_cleanup', {
  userId: text('user_id').primaryKey(),
  cutoff: integer('cutoff').notNull(),
  sessionTokens: text('session_tokens', { mode: 'json' })
    .$type<string[]>()
    .notNull(),
})

export const privateUsers = sqliteTable('private_users', {
  id: text('id').primaryKey(),
  data: text('data', { mode: 'json' }).$type<PrivateUser>().notNull(),
  lastMovementDigestOutcomeAt: integer('last_movement_digest_outcome_at'),
})

export const userFollows = sqliteTable(
  'user_follows',
  {
    userId: text('user_id').notNull(),
    followId: text('follow_id').notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [primaryKey({ columns: [t.userId, t.followId] })]
)

export const userBans = sqliteTable(
  'user_bans',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    banType: text('ban_type').$type<BanType>().notNull(),
    reason: text('reason'),
    createdAt: integer('created_at').notNull().default(nowMs()),
    createdBy: text('created_by'),
    endTime: integer('end_time'),
    endedAt: integer('ended_at'),
    endedBy: text('ended_by'),
  },
  (t) => [index('user_bans_user_id_idx').on(t.userId)]
)
