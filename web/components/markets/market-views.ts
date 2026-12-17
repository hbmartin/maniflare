import {
  SEARCH_SORT_OPTIONS,
  type SearchParams,
  type Sort,
} from 'web/components/search/search-filters'

// Home's tabs and its sort: which tab a search is, what a tab sets, and the
// sorts on offer. Wider screens show the sort beside the tabs; on a phone it
// sits in More filters, and one the Member chose shows with the filters.

export const MARKET_VIEWS = ['Open', 'Closing soon', 'Following', 'Resolved'] as const
type MarketView = (typeof MARKET_VIEWS)[number]

// What each tab sets: its status filter, and the sort it starts with.
const VIEW_SEARCH = {
  Open: { f: 'open', s: 'newest' },
  'Closing soon': { f: 'closing-week', s: 'close-date' },
  Resolved: { f: 'resolved', s: 'resolve-date' },
} as const satisfies Record<Exclude<MarketView, 'Following'>, Partial<SearchParams>>

const viewFilters: readonly string[] = Object.values(VIEW_SEARCH).map((v) => v.f)

/** The tab a search shows under, if it is one: the sort doesn't change it. */
export function activeView(params: SearchParams): MarketView | undefined {
  if (params.t === 'Following') return 'Following'
  if (params.t) return undefined
  return (Object.keys(VIEW_SEARCH) as (keyof typeof VIEW_SEARCH)[]).find(
    (view) => VIEW_SEARCH[view].f === params.f
  )
}

/** The change to the search that opens `view`, keeping the search term. */
export function viewChange(view: MarketView): Partial<SearchParams> {
  if (view === 'Following') return { ...CLEARED_FILTERS, t: 'Following', f: 'all', s: 'newest' }
  return { t: undefined, ...VIEW_SEARCH[view] }
}

// The filters the More filters dialog sets, cleared.
const CLEARED_FILTERS = { ct: 'ALL', hb: '0', tf: '', gids: '', li: '' } as const

/** Clears the dialog's filters, keeping the tab and its sort. */
export function clearFilters(params: SearchParams): Partial<SearchParams> {
  return { ...CLEARED_FILTERS, ...(viewFilters.includes(params.f) ? {} : { f: 'open' }) }
}

/** Whether the status filter is one no tab sets, so it shows as a filter. */
export const hasStatusFilter = (params: SearchParams) =>
  params.t !== 'Following' && !viewFilters.includes(params.f)

const HOME_SORTS: { value: Sort; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'close-date', label: 'Closing soonest' },
  { value: 'resolve-date', label: 'Recently resolved' },
  { value: 'last-updated', label: 'Recent activity' },
  { value: 'most-popular', label: 'Most traders' },
  { value: '24-hour-vol', label: 'Most bet in 24h' },
  { value: 'daily-score', label: 'Biggest move today' },
  { value: 'freshness-score', label: 'Hot' },
  { value: 'liquidity', label: 'Most liquidity' },
  { value: 'random', label: 'Random' },
]

/**
 * The sorts the visible control offers: Recently resolved only on Resolved,
 * and an address's other sort, so the control can show it.
 */
export function sortOptions(params: SearchParams) {
  const options = HOME_SORTS.filter(
    (o) => o.value !== 'resolve-date' || params.f === 'resolved' || params.s === 'resolve-date'
  )
  if (options.some((o) => o.value === params.s)) return options
  const other = SEARCH_SORT_OPTIONS.find((o) => o.value === params.s)
  return other ? [...options, { value: params.s, label: other.label }] : options
}

/**
 * The sort's label when it isn't the one the search's tab starts with, as
 * the Member chose it. Following and the directories have no sort to
 * choose; Questions does.
 */
export function chosenSort(params: SearchParams): string | undefined {
  if (params.t === 'Following' || params.t === 'Users' || params.t === 'Topics') return undefined
  const view = activeView(params)
  const start = view && view !== 'Following' ? VIEW_SEARCH[view].s : 'newest'
  if (params.s === start) return undefined
  return sortOptions(params).find((o) => o.value === params.s)?.label
}

/** The change back to the sort the search's tab starts with. */
export function startingSort(params: SearchParams): Partial<SearchParams> {
  const view = activeView(params)
  return { s: view && view !== 'Following' ? VIEW_SEARCH[view].s : 'newest' }
}
