import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type APIHandler } from './helpers/endpoint'

export const markallnotificationsnew: APIHandler<'mark-all-notifications-new'> = async (
  _req,
  auth
) => {
  const pg = createSupabaseDirectClient()
  await pg.none(
    `update user_notifications
     set data = json_set(data, '$.isSeen', json('true'))
    where user_id = $1
    and data ->> 'isSeen' = 0`,
    [auth.uid]
  )

  return { success: true }
}
