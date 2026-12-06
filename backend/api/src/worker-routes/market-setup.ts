import { addLiquidity } from '../add-liquidity'
import { createAnswerCPMM } from '../create-answer-cpmm'
import { createMarket } from '../create-market'
import { removeLiquidity } from '../remove-liquidity'
import type { Handlers } from './types'

// Creating Markets and answers, and their liquidity. They move mana, so they
// run in the write coordinator (see ../coordinator.ts).
export const marketSetupHandlers: Handlers = {
  market: createMarket,
  'market/:contractId/answer': createAnswerCPMM,
  'market/:contractId/add-liquidity': addLiquidity,
  'market/:contractId/remove-liquidity': removeLiquidity,
}
