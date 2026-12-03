import { cancelBet } from '../cancel-bet'
import { multiSell } from '../multi-sell'
import { placeBet } from '../place-bet'
import { placeMultiBet } from '../place-multi-bet'
import { sellShares } from '../sell-shares'
import type { Handlers } from './types'

// Bets, limit orders and sales. They run in the write coordinator (see
// ../coordinator.ts), one at a time.
export const tradingHandlers: Handlers = {
  bet: placeBet,
  'multi-bet': placeMultiBet,
  'bet/cancel/:betId': cancelBet,
  'market/:contractId/sell': sellShares,
  'multi-sell': multiSell,
}
