import { uniq } from 'lodash'

import { cardMarket, type MarketCardView } from 'common/api/market-card'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getSearchContractSQL } from 'shared/supabase/search-contracts'
import { getPrivateUser } from 'shared/utils'
import type { APIHandler } from './helpers/endpoint'
import { readMarketRows } from './market-row-details'

// Only the cursor comes from selection. All displayed values come from
// the second batch, including prices and the shares they value.
export const getMarketCards: APIHandler<'market-cards'> = async (props, { uid }) => {
  const pg = createSupabaseDirectClient()
  const privateUser = (await getPrivateUser(uid, pg)) ?? undefined
  const page =
    props.mode === 'page'
      ? await pg.manyOrNone<{ id: string; created_time: number }>(
          getSearchContractSQL({
            membershipOnly: true,
            term: '',
            filter: 'open',
            sort: 'newest',
            contractType: 'ALL',
            offset: 0,
            limit: MARKET_LIST_PAGE_SIZE,
            ...props.cursor,
            uid,
            privateUser,
          })
        )
      : []
  const ids = props.mode === 'ids' ? uniq(props.ids) : page.map((r) => r.id)
  if (!ids.length) return { memberId: uid, cards: [], missingIds: [] }
  const { contracts, details, heldIds } = await readMarketRows(pg, ids, uid, { privateUser })
  const held = new Set(heldIds)
  const byId = new Map<string, MarketCardView>()
  contracts.forEach((contract, i) => {
    const market = cardMarket(contract)
    if (
      props.mode === 'page' &&
      (market.isResolved || (market.closeTime != null && market.closeTime <= Date.now()))
    )
      return
    byId.set(market.id, { market, details: details[i], holding: held.has(market.id) })
  })
  // Advance over removed rows too. Ties are ordered by ascending ID.
  const last = page[MARKET_LIST_PAGE_SIZE - 1]
  return {
    memberId: uid,
    cards: ids.flatMap((id) => byId.get(id) ?? []),
    missingIds: ids.filter((id) => !byId.has(id)),
    ...(last && { next: { beforeTime: last.created_time, beforeId: last.id } }),
  }
}
