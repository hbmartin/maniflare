import { createBountyCanceledNotification } from 'shared/create-notification'
import { runCancelBountyTxn } from 'shared/txn/run-bounty-txn'
import { APIError, APIHandler } from './helpers/endpoint'
import { getContractSupabase } from 'shared/utils'
import { isAdmin } from 'shared/helpers/auth'

export const cancelbounty: APIHandler<'cancel-bounty'> = async (
  props,
  auth
) => {
  const { contractId } = props

  const contract = await getContractSupabase(contractId)

  if (!contract) throw new APIError(404, 'Contract not found')

  if (
    contract.mechanism !== 'none' ||
    contract.outcomeType != 'BOUNTIED_QUESTION'
  )
    throw new APIError(403, 'This is contract not a bounty')

  if (
    !contract.creatorId ||
    (contract.creatorId !== auth.uid && !isAdmin(auth))
  )
    throw new APIError(403, 'You are not allowed to cancel this bounty')

  if (contract.bountyLeft <= 0)
    throw new APIError(403, 'Bounty already fully dispersed')

  const txn = await runCancelBountyTxn(
    {
      category: 'BOUNTY_CANCELED',
      fromId: contractId,
      fromType: 'CONTRACT',
      toId: contract.creatorId,
      toType: 'USER',
      token: 'M$',
      amount: contract.bountyLeft,
    },
    contract.closeTime
  )

  return {
    result: { status: 'success' as const, txn },
    continue: () =>
      createBountyCanceledNotification(contract, contract.bountyLeft),
  }
}
