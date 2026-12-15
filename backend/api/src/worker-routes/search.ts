import { searchContractPositions } from '../search-contract-positions'
import {
  getRecentMarkets,
  searchFollowedMarkets,
  searchMarketsFull,
  searchMarketsLite,
} from '../search-contracts'
import { searchGroups, searchMyGroups } from '../search-groups'
import { searchUsers } from '../search-users'
import type { Handlers } from './types'

// Searching Markets (FTS5 over questions, descriptions and answers), Users,
// Topics, and the holders of a position.
export const searchHandlers: Handlers = {
  'search-markets': searchMarketsLite,
  'search-markets-full': searchMarketsFull,
  'recent-markets': getRecentMarkets,
  'search-followed-markets': searchFollowedMarkets,
  'search-users': searchUsers,
  'search-groups': searchGroups,
  'search-my-groups': searchMyGroups,
  'search-contract-positions': searchContractPositions,
}
