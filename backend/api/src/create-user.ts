import { onboardUser } from 'shared/auth/onboard'
import { createInviteeJoinedNotification } from 'shared/notifications/create-invitation-notifications'
import { getDb } from 'shared/runtime/db'
import type { APIHandler } from './helpers/api-handler'

export const createuser: APIHandler<'createuser'> = async (props, auth) => {
  const db = getDb()
  const result = await onboardUser(db, auth.uid, props)
  // After the response: whoever invited them hears that they joined.
  return {
    result,
    continue: () => createInviteeJoinedNotification(db, auth.uid),
  }
}
