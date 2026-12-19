import { APIError, type APIHandler } from './helpers/endpoint'
import { getContract, log } from 'shared/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateData } from 'shared/supabase/utils'
import { isAdmin } from 'shared/helpers/auth'
import { advanceMarketRevision } from 'shared/market-revision'
import { broadcastUpdatedContract } from 'shared/websockets/helpers'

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

  // In the write coordinator, as every edit of a market is: the market was
  // read under its lock, and its revision orders the close's broadcast
  // against reads (ADR 0009).
  const update = { id: contractId, closeTime: closeTime ? closeTime : now }
  await pg.tx(async (tx) => {
    await updateData(tx, 'contracts', 'id', update)
    const revision = await advanceMarketRevision(tx, contract)
    tx.afterCommit(() => broadcastUpdatedContract(contract.visibility, update, revision))
  })

  log('contract ' + contractId + ' closed')
}
