import { sql } from 'drizzle-orm'
import {
  check,
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'

import type { InvitationPolicy } from 'common/invitation'
import { nowMs } from './helpers'

// The Admins' settings for the instance: one row, id 1. With no row, the
// defaults below apply (DEFAULT_INVITATION_SETTINGS in common/invitation).
export const instanceSettings = sqliteTable(
  'instance_settings',
  {
    id: integer('id').primaryKey(),
    // Who may invite: Admins only, any User, or any User through a
    // Nomination an Admin approves. Mods invite under every policy.
    invitationPolicy: text('invitation_policy')
      .$type<InvitationPolicy>()
      .notNull()
      .default('admins'),
    // The Mana an Invitation from a Mod or User, or from an approved
    // Nomination, starts its User with. STARTING_BALANCE by default.
    startingMana: real('starting_mana').notNull().default(1000),
    updatedTime: integer('updated_time').notNull().default(nowMs()),
  },
  () => [
    check('instance_settings_single_row', sql`id = 1`),
    check(
      'instance_settings_invitation_policy_check',
      sql`invitation_policy in ('admins', 'users', 'approval')`
    ),
    check('instance_settings_starting_mana_check', sql`starting_mana >= 0`),
  ]
)
