import { uniq } from 'lodash'

import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, type APIHandler } from './helpers/endpoint'
import { broadcastUpdatedPrivateUser } from 'shared/websockets/helpers'
import {
  getDefaultNotificationPreferences,
  getSavedNotificationDestinations,
} from 'common/user-notification-preferences'

const NOTIFICATION_PREFERENCE_KEYS = new Set(
  Object.keys(getDefaultNotificationPreferences())
)

export const updateNotifSettings: APIHandler<'update-notif-settings'> = async (
  { type, medium, enabled },
  auth
) => {
  if (!NOTIFICATION_PREFERENCE_KEYS.has(type)) {
    throw new APIError(400, 'Invalid notification preference type')
  }
  const pg = createSupabaseDirectClient()
  // D1 has no row locks. Write only if the preferences are still what was
  // read, and otherwise read them again, so concurrent toggles keep each
  // other's changes.
  for (let attempt = 0; ; attempt++) {
    const { preferences_json: preferences } = await pg.one<{
      preferences_json: string | null
    }>(
      `select data -> '$.notificationPreferences' as preferences_json
       from private_users where id = $1`,
      [auth.uid]
    )
    const previousDestinations = getSavedNotificationDestinations(
      preferences ? JSON.parse(preferences) : {},
      type
    )
    const destinations = enabled
      ? uniq([...previousDestinations, medium])
      : previousDestinations.filter((destination) => destination !== medium)
    const { rowCount } = await pg.result(
      `update private_users
       set data = json_set(data, '$.notificationPreferences', json_set(
         coalesce(data -> '$.notificationPreferences', '{}'), $1, json($2)))
       where id = $3 and data -> '$.notificationPreferences' is $4`,
      [
        `$.${JSON.stringify(type)}`,
        JSON.stringify(destinations),
        auth.uid,
        preferences,
      ]
    )
    if (rowCount === 1) break
    if (attempt === 4)
      throw new APIError(503, 'Notification settings are busy; try again')
  }
  broadcastUpdatedPrivateUser(auth.uid)
}
