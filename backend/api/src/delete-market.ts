import { getContract, log } from 'shared/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateContract } from 'shared/supabase/contracts'
import { Actor, isAdmin } from 'shared/helpers/auth'

export const deleteMarket: APIHandler<'delete-market'> = async (
  props,
  auth
) => {
  // In the write coordinator, with unresolve, so the resolved-N/A check below
  // can't go stale between the read and the write.
  return await deleteMarketMain(props.contractId, auth)
}

const deleteMarketMain = async (contractId: string, actor: Actor) => {
  const userId = actor.uid
  const pg = createSupabaseDirectClient()
  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found')
  const { creatorId } = contract

  if (creatorId !== userId && !isAdmin(actor))
    throw new APIError(403, 'User is not creator of contract')

  const { resolution, uniqueBettorCount } = contract

  if (resolution !== 'CANCEL')
    throw new APIError(403, 'Contract must be resolved N/A to be deleted')

  if (uniqueBettorCount && uniqueBettorCount >= 2)
    throw new APIError(
      403,
      'Contract must have less than 2 bettors to be deleted'
    )

  await updateContract(pg, contractId, { deleted: true })

  log('contract ' + contractId + ' deleted')

  return { status: 'success' as const }
}
