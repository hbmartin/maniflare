import { APIError, type APIHandler } from 'api/helpers/endpoint'
import { trackPublicEvent } from 'shared/analytics'
import { throwErrorIfNotMod } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateUser } from 'shared/supabase/users'
import { getUser, log } from 'shared/utils'

export const setbotstatus: APIHandler<'set-bot-status'> = async (
  props,
  auth
) => {
  const { userId, isBot } = props

  // Allow users to self-mark as bot (one-way only), mods can toggle anyone
  const isSelfMark = auth.uid === userId && isBot === true
  if (!isSelfMark) {
    throwErrorIfNotMod(auth)
  }
  const user = await getUser(userId)
  if (!user) throw new APIError(404, 'User not found')
  if (user.role === 'admin')
    throw new APIError(403, 'Cannot modify admin bot status')

  const pg = createSupabaseDirectClient()
  await updateUser(pg, userId, { isBot })

  await trackPublicEvent(auth.uid, 'set bot status', { userId, isBot })
  log('set bot status', { userId, isBot, by: auth.uid })
  return { success: true }
}
