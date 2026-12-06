import type { UserRole } from 'common/user'
import { getPrivateUser, getUser } from 'shared/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const adminGetUserInfo: APIHandler<'get-user-info'> = async (
  body,
  auth
) => {
  const { userId } = body

  // Only admins can view user info
  throwErrorIfNotAdmin(auth)

  // Get the user to verify they exist
  const user = await getUser(userId)
  if (!user) {
    throw new APIError(404, 'User not found')
  }

  // Get private user info
  const privateUser = await getPrivateUser(userId)
  if (!privateUser) {
    throw new APIError(404, 'Private user not found')
  }

  const pg = createSupabaseDirectClient()
  const [signIn, account] = await Promise.all([
    pg.oneOrNone<{ email: string }>(
      `select email from auth_user where id = $1`,
      [userId]
    ),
    pg.one<{ role: UserRole | null; deactivated_time: number | null }>(
      `select role, deactivated_time from users where id = $1`,
      [userId]
    ),
  ])

  return {
    email: privateUser.email,
    oldEmail: privateUser.old_e_mail,
    signInEmail: signIn?.email,
    role: account.role,
    deactivatedTime: account.deactivated_time,
  }
}
