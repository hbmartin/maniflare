import { APIError } from 'common/api/utils'
import { isManaMarket } from 'common/contract'

export class UnsupportedMarketCurrencyError extends APIError {
  constructor() {
    super(403, 'Only mana markets are supported')
  }
}

export function assertManaMarket(market: { token?: unknown }) {
  if (!isManaMarket(market)) throw new UnsupportedMarketCurrencyError()
}
