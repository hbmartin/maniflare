import { APIHandler } from 'api/helpers/endpoint'
import { Notification } from 'common/notification'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const getNotifications: APIHandler<'get-notifications'> = async (
  props,
  auth
) => {
  const { limit, after } = props
  const pg = createSupabaseDirectClient()
  // Always return ALL pinned notifications (markedAsRead = false) plus recent regular notifications
  // This ensures pinned notifications are never lost due to pagination limits
  // `data ->> 'markedAsRead'` as the index on (user_id, markedAsRead,
  // createdTime) spells it: a JSON false reads as 0, true as 1, absent as
  // null.
  const query = `
    select data from (
      select data, data ->> 'createdTime' as created_time
      from user_notifications
      where user_id = $1
      and data ->> 'markedAsRead' = 0

      union all

      select * from (
        select data, data ->> 'createdTime' as created_time
        from user_notifications
        where user_id = $1
        and (data ->> 'markedAsRead') is not 0
        and ($3 is null or data ->> 'createdTime' > $3)
        order by created_time desc
        limit $2
      )
    )
    order by created_time desc
  `
  return await pg.map(
    query,
    [auth.uid, limit, after ?? null],
    (row) => row.data as Notification
  )
}
