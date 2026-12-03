import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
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
    index('contract_notifications_created_time_contract_idx').on(
      t.createdTime,
      t.contractId
    ),
  ]
)
