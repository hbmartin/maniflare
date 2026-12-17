import { getContract, log } from 'shared/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateContract } from 'shared/supabase/contracts'
import { Actor, isAdmin } from 'shared/helpers/auth'

export const deleteMarket: APIHandler<'delete-market'> = async (props, auth) => {
  // In the write coordinator, with unresolve, so the resolved-N/A check below
  // can't go stale between the read and the write.
  return await deleteMarketMain(props.contractId, auth)
}

const deleteMarketMain = async (contractId: string, actor: Actor) => {
  const userId = actor.uid
  const pg = createSupabaseDirectClient()
  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Market not found')
  const { creatorId } = contract

  if (creatorId !== userId && !isAdmin(actor))
    throw new APIError(403, "Only the market's creator can delete it")

  const { resolution, uniqueBettorCount } = contract

  if (resolution !== 'CANCEL') throw new APIError(403, 'Resolve the market N/A before deleting it')

  if (uniqueBettorCount && uniqueBettorCount >= 2)
    throw new APIError(403, 'Only a market with fewer than 2 traders can be deleted')

  await updateContract(pg, contractId, { deleted: true })

  log('contract ' + contractId + ' deleted')

  return { status: 'success' as const }
}
