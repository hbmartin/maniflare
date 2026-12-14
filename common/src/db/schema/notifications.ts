import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import type { Notification } from 'common/notification'
import { nowMs } from './helpers'

export const userNotifications = sqliteTable(
  'user_notifications',
  {
    userId: text('user_id').notNull(),
    notificationId: text('notification_id').notNull(),
    data: text('data', { mode: 'json' }).$type<Notification>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.notificationId] }),
    index('user_notifications_notification_id').on(t.notificationId, t.userId),
    // Matches the ported `data->>'markedAsRead'` / `data->>'createdTime'`
    // filters of get-notifications verbatim, which SQLite requires.
    index('user_notifications_user_id_read_created').on(
      t.userId,
      sql`(data ->> 'markedAsRead')`,
      sql`(data ->> 'createdTime')`
    ),
    index('user_notifications_unseen_created')
      .on(t.userId, sql`(data ->> 'createdTime')`, t.notificationId)
      .where(sql`coalesce(data ->> 'isSeen', 0) = 0`),
  ]
)

export const contractMovementNotifications = sqliteTable(
  'contract_movement_notifications',
  {
    id: integer('id').primaryKey(),
    contractId: text('contract_id').notNull(),
    answerId: text('answer_id'),
    userId: text('user_id').notNull(),
    prevVal: real('prev_val').notNull(),
    newVal: real('new_val').notNull(),
    prevValStartTime: integer('prev_val_start_time').notNull().default(nowMs()),
    newValStartTime: integer('new_val_start_time').notNull().default(nowMs()),
    // browser or email
    destination: text('destination').notNull(),
    notificationId: text('notification_id'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    index('contract_notifications_contract_user_created_time_idx').on(
      t.contractId,
      t.userId,
      t.createdTime
    ),
    index('contract_movement_email_markers')
      .on(t.userId, t.notificationId)
      .where(sql`destination in ('email', 'email-uncertain')`),
    index('contract_notifications_created_time_contract_idx').on(t.createdTime, t.contractId),
  ]
)

export const movementDigests = sqliteTable(
  'movement_digests',
  {
    id: text('id').primaryKey(),
    day: text('day').notNull(),
    userId: text('user_id').notNull(),
    emailJob: text('email_job', { mode: 'json' }).notNull(),
    movementIds: text('movement_ids', { mode: 'json' }).$type<string[]>().notNull(),
    state: text('state')
      .$type<'pending' | 'sending' | 'sent' | 'uncertain' | 'failed'>()
      .notNull()
      .default('pending'),
    sendingAt: integer('sending_at'),
    deliveryOutcomeAt: integer('delivery_outcome_at'),
    queuePublishedRunId: text('queue_published_run_id'),
    queuePublishedAt: integer('queue_published_at'),
    queuePublishToken: text('queue_publish_token'),
    queuePublishLeaseUntil: integer('queue_publish_lease_until'),
    retryNotBeforeAt: integer('retry_not_before_at'),
  },
  (t) => [
    uniqueIndex('movement_digests_day_user_id').on(t.day, t.userId),
    index('movement_digests_user_id_day').on(t.userId, t.day),
    // Global stale-claim cleanup. Delivery checks scope by member and day.
    index('movement_digests_state_sending_at').on(t.state, t.sendingAt),
    index('movement_digests_state_queue_published_at').on(t.state, t.queuePublishedAt),
  ]
)
