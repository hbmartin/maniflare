import { broadcast } from 'shared/websockets/broadcast'
import { type APIHandler, APIError } from './helpers/endpoint'
import { isAdmin } from 'shared/helpers/auth'

export const refreshAllClients: APIHandler<'refresh-all-clients'> = async (
  { message },
  auth
) => {
  if (!isAdmin(auth))
    throw new APIError(403, 'Only an admin can refresh clients')

  broadcast('refresh-all-clients', { time: Date.now(), message })
}
