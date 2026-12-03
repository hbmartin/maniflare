import { getContract, log } from 'shared/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateContract } from 'shared/supabase/contracts'
import { betsQueue } from 'shared/helpers/fn-queue'
import { Actor, isAdmin } from 'shared/helpers/auth'

export const deleteMarket: APIHandler<'delete-market'> = async (
  props,
  auth
) => {
  const { contractId } = props
  // Share the bets queue with unresolve so the resolved-N/A check below can't
  // go stale between the read and the write.
  return await betsQueue.enqueueFn(
    () => deleteMarketMain(contractId, auth),
    [contractId]
  )
}

const deleteMarketMain = async (contractId: string, actor: Actor) => {
  const userId = actor.uid
  const pg = createSupabaseDirectClient()
  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found')
  const { creatorId } = contract

  if (creatorId !== userId && !isAdmin(actor))
    throw new APIError(403, 'User is not creator of contract')

  const { resolution, uniqueBettorCount, siblingContractId } = contract

  if (contract.token === 'CASH')
    throw new APIError(
      403,
      `Can't delete cash market directly. Delete the sibling mana contract ${siblingContractId} to delete this market.`
    )

  if (resolution !== 'CANCEL')
    throw new APIError(403, 'Contract must be resolved N/A to be deleted')

  if (uniqueBettorCount && uniqueBettorCount >= 2)
    throw new APIError(
      403,
      'Contract must have less than 2 bettors to be deleted'
    )

  // duplicate checks for sibling contract
  if (siblingContractId) {
    if (!isAdmin(actor))
      throw new APIError(403, 'Only Manifold admins can delete cash markets')

    const cashContract = await getContract(pg, siblingContractId)
    if (!cashContract)
      throw new APIError(404, 'Sibling cash contract not found')

    if (cashContract.resolution !== 'CANCEL')
      throw new APIError(
        403,
        'Sibling contract must be resolved N/A to be deleted'
      )

    if (cashContract.uniqueBettorCount && cashContract.uniqueBettorCount >= 2)
      throw new APIError(
        403,
        'Sibling contract must have less than 2 bettors to be deleted'
      )

    // cash contract gets auto deleted via db trigger
  }

  await updateContract(pg, contractId, { deleted: true })

  log('contract ' + contractId + ' deleted')

  return { status: 'success' as const }
}
