import { addBounty } from '../add-bounty'
import { awardBountyEndpoint } from '../award-bounty'
import { cancelbounty } from '../cancel-bounty'
import { managram } from '../managram'
import type { Handlers } from './types'

// Mana sent between Users, and bounties on questions. Each runs in the write
// coordinator (see ../coordinator.ts).
export const transfersHandlers: Handlers = {
  managram,
  'market/:contractId/add-bounty': addBounty,
  'market/:contractId/award-bounty': awardBountyEndpoint,
  'cancel-bounty': cancelbounty,
}
