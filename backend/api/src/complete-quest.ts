import { APIError, APIHandler } from 'api/helpers/endpoint'
import { getUser } from 'shared/utils'
import { completeSharingQuest } from 'shared/complete-quest-internal'

export const completequest: APIHandler<'completequest'> = async (_props, auth) => {
  const user = await getUser(auth.uid)
  if (!user) throw new APIError(401, "We couldn't find you. Sign in again.")
  return await completeSharingQuest(user)
}
