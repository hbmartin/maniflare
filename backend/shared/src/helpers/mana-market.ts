import { APIError } from 'common/api/utils'

// Market JSON can predate the Mana-only type. Check it before doing accounting.
export function assertManaMarket(market: { token?: unknown }) {
  if (market.token !== 'MANA') throw new APIError(403, 'Only mana markets are supported')
}
