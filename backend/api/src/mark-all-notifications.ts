import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  broadcastAllNotificationsRead,
  broadcastNotificationsRead,
  broadcastNotificationsSeen,
} from 'shared/websockets/helpers'
import { APIHandler } from './helpers/endpoint'

export const markallnotifications: APIHandler<'markallnotifications'> = async (props, auth) => {
  const pg = createSupabaseDirectClient()
  await pg.none(
    `update user_notifications
     set data = json_set(data, '$.isSeen', json('true'))
    where user_id = $1
    and data ->> 'isSeen' = 0`,
    [auth.uid]
  )

  broadcastAllNotificationsRead(auth.uid, Date.now())

  return { success: true }
}

export const markNotificationRead: APIHandler<'mark-notification-read'> = async (props, auth) => {
  const { notificationId } = props
  const pg = createSupabaseDirectClient()

  await pg.none(
    `update user_notifications set data = json_set(data, '$.markedAsRead', json('true')) where notification_id = $1 and user_id = $2`,
    [notificationId, auth.uid]
  )

  broadcastNotificationsRead(auth.uid, [notificationId])

  return { success: true }
}

export const markNotificationsSeen: APIHandler<'mark-notifications-seen'> = async (props, auth) => {
  const { notificationIds } = props
  if (notificationIds.length === 0) return { success: true }

  const pg = createSupabaseDirectClient()
  const changedIds = await pg.map(
    `update user_notifications set data = json_set(data, '$.isSeen', json('true'))
    where notification_id in ($1:list) and user_id = $2
    and coalesce(data ->> 'isSeen', 0) = 0
    returning notification_id`,
    [notificationIds, auth.uid],
    (row: { notification_id: string }) => row.notification_id
  )

  if (changedIds.length) broadcastNotificationsSeen(auth.uid, changedIds)

  return { success: true }
}

export const markNotificationsRead: APIHandler<'mark-notifications-read'> = async (props, auth) => {
  const { notificationIds } = props
  if (notificationIds.length === 0) return { success: true }

  const pg = createSupabaseDirectClient()

  await pg.none(
    `update user_notifications set data = json_set(data, '$.markedAsRead', json('true')) where notification_id in ($1:list) and user_id = $2`,
    [notificationIds, auth.uid]
  )

  broadcastNotificationsRead(auth.uid, notificationIds)

  return { success: true }
}
