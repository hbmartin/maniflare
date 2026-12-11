import { APIError } from 'common/api/utils'
import {
  DEFAULT_INVITATION_SETTINGS,
  type InvitationSettings,
  type InviteMode,
} from 'common/invitation'
import type { Queryable, Tx } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'

// The Admins' Invitation policy and the starting Mana of Invitations they
// don't make themselves: one row of instance_settings, read on each request
// like the trading kill switch. With no row, the defaults apply.

// Older versions could persist a non-finite value. Use the default for reads
// and new invitations until an Admin replaces it.
const finiteStartingManaSql = `case
  when starting_mana between 0 and ${Number.MAX_VALUE} then starting_mana
  else ${DEFAULT_INVITATION_SETTINGS.startingMana}
end`
const settingsColumns = `invitation_policy as policy, ${finiteStartingManaSql} as "startingMana"`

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

export const invitationStartingManaSql = `coalesce(
  (select ${finiteStartingManaSql} from instance_settings where id = 1),
  ${DEFAULT_INVITATION_SETTINGS.startingMana}
)`

export const invitationModeChanged = () =>
  new APIError(
    409,
    'Invitation permissions changed. Review the form and try again.',
    {
      invitationModeChanged: true,
    }
  )

export type InvitationActorOptions = {
  expectedMode?: NonNullable<InviteMode>
  checkPostingBan?: boolean
}

export function hasActivePostingBanSql(userIdSql: string, nowSql = NOW_MS) {
  return `exists (
    select 1 from user_bans where user_id = ${userIdSql} and ban_type = 'posting'
      and ended_at is null and (end_time is null or end_time > ${nowSql})
  )`
}

/**
 * The InviteMode of the `users` row `alias`, with inviteModeFor's precedence,
 * so a statement can check the policy as it writes. Null when it may not.
 */
export const inviteModeCaseSql = (alias: string) => `(case
  when ${alias}.role = 'admin' then 'admin'
  when ${alias}.role = 'mod' then 'direct'
  else case (select invitation_policy from instance_settings where id = 1)
    when 'users' then 'direct'
    when 'approval' then 'nominate'
  end
end)`

export function assertInvitationActor(
  tx: Tx,
  userId: string,
  { expectedMode, checkPostingBan }: InvitationActorOptions = {}
) {
  tx.assert(
    `select 1 where not exists (
       select 1 from users where id = $1 and deactivated_time is null
     )`,
    [userId]
  )
  if (expectedMode) {
    tx.assert(
      `select 1 from users u
       where u.id = $1 and ${inviteModeCaseSql('u')} is not $2`,
      [userId, expectedMode]
    )
  }
  if (checkPostingBan) {
    tx.assert(`select 1 where ${hasActivePostingBanSql('$1')}`, [userId])
  }
}

export async function checkInvitationActor(
  db: Queryable,
  userId: string,
  { checkPostingBan }: InvitationActorOptions = {}
) {
  if (
    !(await db.oneOrNone(
      'select 1 from users where id = $1 and deactivated_time is null',
      [userId]
    ))
  ) {
    throw new APIError(403, 'This account is deactivated')
  }
  if (
    checkPostingBan &&
    (await db.oneOrNone(`select 1 where ${hasActivePostingBanSql('$1')}`, [
      userId,
    ]))
  ) {
    throw new APIError(403, 'You are banned from inviting')
  }
}
