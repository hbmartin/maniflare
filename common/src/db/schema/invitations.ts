import { sql } from 'drizzle-orm'
import {
  check,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { nowMs, randomHexId } from './helpers'

// An Admin's permission for one email address to become a User.
export const invitations = sqliteTable(
  'invitations',
  {
    id: text('id').primaryKey().default(randomHexId(9)),
    email: text('email').notNull(),
    startingMana: real('starting_mana').notNull(),
    role: text('role').$type<'admin' | 'mod'>(),
    // Null for the bootstrap Invitations made from INITIAL_ADMIN_EMAILS.
    invitedById: text('invited_by_id'),
    createdTime: integer('created_time').notNull().default(nowMs()),
    lastSentTime: integer('last_sent_time'),
    acceptedTime: integer('accepted_time'),
    acceptedUserId: text('accepted_user_id'),
    revokedTime: integer('revoked_time'),
  },
  (t) => [
    // One pending Invitation per email.
    uniqueIndex('invitations_pending_email')
      .on(t.email)
      .where(sql`accepted_time is null and revoked_time is null`),
    check('invitations_email_lowercase', sql`email = lower(email)`),
    check('invitations_role_check', sql`role in ('admin', 'mod')`),
  ]
)
