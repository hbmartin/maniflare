import { APIParams } from 'common/api/schema'

export const SEARCH_SORT_OPTIONS = [
  { label: 'Best', value: 'score' },
  { label: 'Hot', value: 'freshness-score' },
  { label: 'Liquidity', value: 'liquidity' },
  { label: 'Total liquidity', value: 'subsidy' },
  { label: 'New', value: 'newest' },
  { label: 'Closing soon', value: 'close-date' },
  { label: 'Daily change', value: 'daily-score' },
  { label: '24h volume', value: '24-hour-vol' },
  { label: 'Total traders', value: 'most-popular' },
  { label: 'Last activity', value: 'last-updated' },
  { label: 'Just resolved', value: 'resolve-date' },
  { label: 'Bounty amount', value: 'bounty-amount' },
  { label: 'High %', value: 'prob-descending' },
  { label: 'Low %', value: 'prob-ascending' },
  { label: 'Mid %', value: 'prob-50' },
  { label: '🎲 Random', value: 'random' },
] as const

export const predictionMarketSorts = new Set([
  'daily-score',
  '24-hour-vol',
  'liquidity',
  'subsidy',
  'close-date',
  'resolve-date',
  'most-popular',
  'prob-descending',
  'prob-ascending',
  'prob-50',
  'freshness-score',
])

export const bountySorts = new Set(['bounty-amount'])

const probSorts = new Set(['prob-descending', 'prob-ascending', 'prob-50'])

export const BOUNTY_MARKET_SORTS = SEARCH_SORT_OPTIONS.filter(
  (item) => !predictionMarketSorts.has(item.value)
)

export const POLL_SORTS = BOUNTY_MARKET_SORTS.filter((item) => !bountySorts.has(item.value))

export const PREDICTION_MARKET_SORTS = SEARCH_SORT_OPTIONS.filter(
  (item) => !bountySorts.has(item.value) && !probSorts.has(item.value)
)

export const PREDICTION_MARKET_PROB_SORTS = SEARCH_SORT_OPTIONS.filter(
  (item) => !bountySorts.has(item.value)
)

export type Sort = NonNullable<APIParams<'search-markets-full'>['sort']>

export const FILTERS = [
  { label: 'Any status', value: 'all' },
  { label: 'Open', value: 'open' },
  { label: 'Closing in 7 days', value: 'closing-week' },
  { label: 'Closing in 30 days', value: 'closing-month' },
  { label: 'Closing in 90 days', value: 'closing-90-days' },
  { label: 'Closed', value: 'closed' },
  { label: 'Resolved', value: 'resolved' },
  { label: 'Uncertain', value: 'uncertain' },
] as const

export type Filter = NonNullable<APIParams<'search-markets-full'>['filter']>

export const CONTRACT_TYPES = [
  { label: 'Any type', value: 'ALL' },
  { label: 'Yes/No', value: 'BINARY' },
  { label: 'Multiple choice', value: 'MULTIPLE_CHOICE' },
  { label: 'Set', value: 'INDEPENDENT_MULTIPLE_CHOICE' },
  { label: 'Dependent MC', value: 'DEPENDENT_MULTIPLE_CHOICE' },
  { label: 'Numeric', value: 'PSEUDO_NUMERIC' },
  { label: 'Date', value: 'DATE' },
  { label: 'Bounty', value: 'BOUNTIED_QUESTION' },
  { label: 'Stock', value: 'STONK' },
  { label: 'Poll', value: 'POLL' },
] as const

export const DEFAULT_SORT = 'score'

export const DEFAULT_SORTS = ['freshness-score', 'newest']

export const DEFAULT_BOUNTY_SORTS = ['bounty-amount']

export const DEFAULT_FILTERS = []

export const DEFAULT_FILTER = 'all'

export const DEFAULT_CONTRACT_TYPE = 'ALL'

export const DEFAULT_CONTRACT_TYPES = []

export type ContractTypeType = NonNullable<APIParams<'search-markets-full'>['contractType']>

export type SearchType = 'Users' | 'Questions' | 'Following' | 'Topics' | undefined

export type SearchParams = {
  [QUERY_KEY]: string
  [SORT_KEY]: Sort
  [FILTER_KEY]: Filter
  [CONTRACT_TYPE_KEY]: ContractTypeType
  [SEARCH_TYPE_KEY]: SearchType
  [TOPIC_FILTER_KEY]: string
  [GROUP_IDS_KEY]: string
  [LIQUIDITY_KEY]: string // empty string or stringified number
  [HAS_BETS_KEY]: '0' | '1'
}

export const QUERY_KEY = 'q'

const SORT_KEY = 's'

export const FILTER_KEY = 'f'

export const CONTRACT_TYPE_KEY = 'ct'

export const SEARCH_TYPE_KEY = 't'

export const TOPIC_FILTER_KEY = 'tf'

export const GROUP_IDS_KEY = 'gids'

export const LIQUIDITY_KEY = 'li'

export const HAS_BETS_KEY = 'hb'

export type SearchAdditionalFilter = {
  creatorId?: string
  excludeContractIds?: string[]
  excludeGroupSlugs?: string[]
  excludeUserIds?: string[]
}
