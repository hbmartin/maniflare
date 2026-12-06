import { resolveMarket } from '../resolve-market'
import { unresolve } from '../unresolve'
import type { Handlers } from './types'

// Resolving Markets and undoing it. They pay out and take back mana, so they
// run in the write coordinator (see ../coordinator.ts).
export const resolutionHandlers: Handlers = {
  'market/:contractId/resolve': resolveMarket,
  unresolve,
}
