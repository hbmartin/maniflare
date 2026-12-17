import type { AdminMemberInvitation } from 'common/api/admin-types'
import { toUserAPIResponse } from 'common/api/user-types'
import { convertPrivateUser, convertUser } from 'common/db/convert'
import type { Row } from 'common/db/types'
import type { UserRole } from 'common/user'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, APIHandler } from './helpers/endpoint'

type InvitationRow = {
  id: string
  email: string
  starting_mana: number
  role: UserRole | null
  created_time: number
  accepted_time: number | null
  invited_by_id: string | null
  invited_by_username: string | null
}

// Admin → Members: what the Member page shows about one Member, in one read:
// their profile, emails, role, Deactivation and the Invitation they joined on.
export const adminGetUserInfo: APIHandler<'get-user-info'> = async ({ userId }, auth) => {
  throwErrorIfNotAdmin(auth)

  const [[userRow], [privateRow], [signIn], [invitation]] =
    await createSupabaseDirectClient().multi(
      `select * from users where id = $1;
       select * from private_users where id = $1;
       select email from auth_user where id = $1;
       select i.id, i.email, i.starting_mana, i.role, i.created_time, i.accepted_time,
         i.invited_by_id, u.username as invited_by_username
       from invitations i left join users u on u.id = i.invited_by_id
       where i.accepted_user_id = $1
       order by i.accepted_time desc
       limit 1`,
      [userId]
    )
  if (!userRow) throw new APIError(404, 'Member not found')
  const row = userRow as Row<'users'>
  const privateUser = privateRow ? convertPrivateUser(privateRow as Row<'private_users'>) : null

  return {
    user: toUserAPIResponse(convertUser(row)),
    email: privateUser?.email,
    oldEmail: privateUser?.old_e_mail,
    signInEmail: (signIn as { email: string } | undefined)?.email,
    role: row.role ?? null,
    deactivatedTime: row.deactivated_time ?? null,
    invitation: invitation ? toInvitation(invitation as InvitationRow) : null,
  }
}

const toInvitation = (row: InvitationRow): AdminMemberInvitation => ({
  id: row.id,
  email: row.email,
  startingMana: row.starting_mana,
  role: row.role,
  createdTime: row.created_time,
  acceptedTime: row.accepted_time,
  invitedBy: row.invited_by_id
    ? { id: row.invited_by_id, username: row.invited_by_username ?? row.invited_by_id }
    : null,
})
