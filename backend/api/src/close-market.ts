import { APIError, type APIHandler } from './helpers/endpoint'
import { getContract, log } from 'shared/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateContract } from 'shared/supabase/contracts'
import { isAdmin } from 'shared/helpers/auth'

export const closeMarket: APIHandler<'market/:contractId/close'> = async (props, auth) => {
  const { contractId, closeTime } = props
  const pg = createSupabaseDirectClient()
  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Market not found')
  const { creatorId } = contract

  if (creatorId !== auth.uid && !isAdmin(auth))
    throw new APIError(403, "Only the market's creator can close it")

  const now = Date.now()
  if (!closeTime && contract.closeTime && contract.closeTime < now)
    throw new APIError(403, 'This market is already closed')

  if (closeTime && closeTime < now)
    throw new APIError(
      400,
      'Close time must be in the future. ' +
        'Alternatively, do not provide a close time to close immediately.'
    )

  await updateContract(pg, contractId, {
    closeTime: closeTime ? closeTime : now,
  })

  log('contract ' + contractId + ' closed')
}
