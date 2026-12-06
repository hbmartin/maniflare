import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { createFollowOrMarketSubsidizedNotification } from 'shared/create-notification'
import { log } from 'shared/utils'

export const followUser: APIHandler<'follow-user'> = async (props, auth) => {
  const { userId: them, follow } = props
  const me = auth.uid

  await followUserInternal(me, them, follow)
  return { success: true }
}

export const followUserInternal = async (
  me: string,
  them: string,
  follow: boolean
) => {
  if (me === them) throw new APIError(400, 'You cannot follow yourself')

  const pg = createSupabaseDirectClient()
  if (follow)
    await pg.none(
      `insert into user_follows (user_id, follow_id) values ($1, $2)
       on conflict do nothing`,
      [me, them]
    )
  else
    await pg.none(
      `delete from user_follows where user_id = $1 and follow_id = $2`,
      [me, them]
    )

  // send notification
  if (follow) {
    try {
      const today = new Date()

      const user = await pg.one<{
        name: string
        username: string
        avatarUrl: string | null
      }>(
        `select name, username, data ->> '$.avatarUrl' as "avatarUrl"
         from users where id = $1`,
        [me]
      )

      log('user:', { user })

      await createFollowOrMarketSubsidizedNotification(
        me,
        'follow',
        'created',
        user as any,
        `${me}-${today.toDateString()}-follow`,
        '',
        { recipients: [them] }
      )
    } catch (error) {
      log('failed to send notification:', { error })
    }
  }

  return { success: true }
}
