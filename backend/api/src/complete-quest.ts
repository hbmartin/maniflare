import { APIError, APIHandler } from 'api/helpers/endpoint'
import { getUser } from 'shared/utils'
import { completeSharingQuest } from 'shared/complete-quest-internal'

export const completequest: APIHandler<'completequest'> = async (
  _props,
  auth
) => {
  const user = await getUser(auth.uid)
  if (!user) throw new APIError(401, 'Your account was not found')
  return await completeSharingQuest(user)
}
