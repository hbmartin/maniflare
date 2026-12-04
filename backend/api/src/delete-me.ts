import { deactivateUser } from 'shared/auth/deactivation'
import { DbError } from 'shared/db/client'
import { getEnv } from 'shared/runtime/context'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getUser } from 'shared/utils'
import { NO_ACTIVE_ADMIN } from './admin-users'
import { APIError, APIHandler } from './helpers/endpoint'

// A User leaving deactivates their own account: they're signed out
// everywhere and can't sign in again, and their Markets, Bets and comments
// stay. An Admin can reactivate them.
export const deleteMe: APIHandler<'me/delete'> = async (body, auth) => {
  const { username } = body
  const user = await getUser(auth.uid)
  if (!user) {
    throw new APIError(401, 'Your account was not found')
  }
  if (user.username != username) {
    throw new APIError(
      400,
      `Incorrect username. You are logged in as ${user.username}. Are you sure you want to delete this account?`
    )
  }
  const pg = createSupabaseDirectClient()
  try {
    // Checked in the same batch, so the last two Admins leaving at once
    // can't both go.
    await deactivateUser(pg, getEnv().KV, auth.uid, {
      assert: NO_ACTIVE_ADMIN,
    })
  } catch (e) {
    if (e instanceof DbError && e.code === '23514')
      throw new APIError(
        403,
        'You are the only Admin. Make another User an Admin first.'
      )
    throw e
  }
}
