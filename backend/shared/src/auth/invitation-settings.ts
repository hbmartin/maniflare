import {
  DEFAULT_INVITATION_SETTINGS,
  type InvitationSettings,
} from 'common/invitation'
import type { Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'

// The Admins' Invitation policy and the starting Mana of Invitations they
// don't make themselves: one row of instance_settings, read on each request
// like the trading kill switch. With no row, the defaults apply.

const settingsColumns = `invitation_policy as policy, starting_mana as "startingMana"`

export async function getInvitationSettings(
  db: Queryable
): Promise<InvitationSettings> {
  const row = await db.oneOrNone<InvitationSettings>(
    `select ${settingsColumns} from instance_settings where id = 1`
  )
  return row ?? DEFAULT_INVITATION_SETTINGS
}

/** Changes the settings given, keeping the rest, and returns them all. */
export function updateInvitationSettings(
  db: Queryable,
  changes: Partial<InvitationSettings>
) {
  const policy = changes.policy ?? null
  const startingMana = changes.startingMana ?? null
  return db.one<InvitationSettings>(
    `insert into instance_settings (id, invitation_policy, starting_mana)
     values (1, coalesce($1, $3), coalesce($2, $4))
     on conflict (id) do update set
       invitation_policy = coalesce($1, instance_settings.invitation_policy),
       starting_mana = coalesce($2, instance_settings.starting_mana),
       updated_time = ${NOW_MS}
     returning ${settingsColumns}`,
    [
      policy,
      startingMana,
      DEFAULT_INVITATION_SETTINGS.policy,
      DEFAULT_INVITATION_SETTINGS.startingMana,
    ]
  )
}
