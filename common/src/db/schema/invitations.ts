import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { nowMs, randomHexId } from './helpers'

// Permission for one email address to become a User: from an Admin, a Mod,
// or any User when the instance's Invitation policy allows.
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
    lastDeliveryAttemptTime: integer('last_delivery_attempt_time'),
    deliveryAttemptToken: text('delivery_attempt_token'),
    deliveryRetryNotBeforeAt: integer('delivery_retry_not_before_at'),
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
    index('invitations_invited_by_id').on(t.invitedById),
  ]
)

// A User's request that an Admin invite an email address. It lets no one
// sign in: approving it inserts an Invitation, whose id it records.
export const invitationNominations = sqliteTable(
  'invitation_nominations',
  {
    id: text('id').primaryKey().default(randomHexId(9)),
    email: text('email').notNull(),
    nominatedById: text('nominated_by_id').notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
    decidedTime: integer('decided_time'),
    // Null when the nominator withdrew it, or their Deactivation did.
    decidedById: text('decided_by_id'),
    decision: text('decision').$type<'approved' | 'declined' | 'withdrawn'>(),
    invitationId: text('invitation_id'),
  },
  (t) => [
    // One pending Nomination per email.
    uniqueIndex('invitation_nominations_pending_email')
      .on(t.email)
      .where(sql`decided_time is null`),
    index('invitation_nominations_nominated_by_id').on(t.nominatedById),
    check('invitation_nominations_email_lowercase', sql`email = lower(email)`),
    check(
      'invitation_nominations_decision_check',
      sql`(decided_time is null and decision is null) or (decided_time is not null and decision in ('approved', 'declined', 'withdrawn'))`
    ),
  ]
)
