import { parseAsString, useQueryStates } from 'nuqs'

import { FIRESTORE_DOC_REF_ID_REGEX, searchProps } from 'common/api/market-search-types'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import type { SearchParams } from 'web/components/search/search-filters'

type SearchQueryOptions = {
  defaultSort?: SearchParams['s']
  defaultFilter?: SearchParams['f']
  defaultContractType?: SearchParams['ct']
  defaultSearchType?: SearchParams['t']
  defaultTopicFilter?: string
  defaultLiquidityTier?: string
}

type SearchQueryValues = Partial<Record<keyof SearchParams, string | null>>

export const searchLocalKey = (persistPrefix: string) => `${persistPrefix}-local-state`

const urlParsers = {
  q: parseAsString,
  s: parseAsString,
  f: parseAsString,
  ct: parseAsString,
  t: parseAsString,
  tf: parseAsString,
  gids: parseAsString,
  li: parseAsString,
  hb: parseAsString,
} satisfies Record<keyof SearchParams, typeof parseAsString>

export const marketsSearchDefaults = { defaultSort: 'newest', defaultFilter: 'open' } as const

function getSearchDefaults(options: SearchQueryOptions): SearchParams {
  return {
    q: '',
    s: options.defaultSort ?? 'score',
    f: options.defaultFilter ?? 'all',
    ct: options.defaultContractType ?? 'ALL',
    t: options.defaultSearchType,
    tf: options.defaultTopicFilter ?? '',
    gids: '',
    li: options.defaultLiquidityTier ?? '',
    hb: '0',
  }
}

function resolveSearch(values: SearchQueryValues, defaults: SearchParams): SearchParams {
  const sort = searchProps.shape.sort.safeParse(values.s ?? defaults.s)
  const filter = searchProps.shape.filter.safeParse(
    values.f === 'closing-this-month' ? 'closing-month' : (values.f ?? defaults.f)
  )
  const contractType = searchProps.shape.contractType.safeParse(values.ct ?? defaults.ct)
  const topic = values.tf ?? defaults.tf
  const liquidity = values.li ?? defaults.li
  return {
    q: values.q ?? defaults.q,
    s: sort.success ? sort.data : defaults.s,
    f: filter.success ? filter.data : defaults.f,
    ct: contractType.success ? contractType.data : defaults.ct,
    t:
      values.t === 'Users' ||
      values.t === 'Questions' ||
      values.t === 'Topics' ||
      values.t === 'Following'
        ? values.t
        : defaults.t,
    tf: !topic || FIRESTORE_DOC_REF_ID_REGEX.test(topic) ? topic : defaults.tf,
    gids: values.gids ?? defaults.gids,
    li:
      liquidity === '' || (/^\d+$/.test(liquidity) && Number.isSafeInteger(Number(liquidity)))
        ? liquidity
        : defaults.li,
    hb: values.hb === '1' ? '1' : defaults.hb,
  }
}

const defaultMarketsSearch = getSearchDefaults(marketsSearchDefaults)
const searchKeys = Object.keys(urlParsers) as (keyof SearchParams)[]

export function isDefaultMarketsSearch(params: SearchParams) {
  return searchKeys.every((key) => params[key] === defaultMarketsSearch[key])
}

export function isDefaultMarketsSearchUrl(url: string) {
  const query = new URL(url, 'http://localhost').searchParams
  const values = Object.fromEntries(searchKeys.map((key) => [key, query.get(key)]))
  return isDefaultMarketsSearch(resolveSearch(values, defaultMarketsSearch))
}

export function useSearchQueryState(options: SearchQueryOptions & { persistPrefix: string }) {
  const defaults = getSearchDefaults(options)
  const [saved, setSaved, ready] = usePersistentLocalState(
    defaults,
    searchLocalKey(options.persistPrefix)
  )
  const update = (changes: Partial<SearchParams>) =>
    setSaved((previous) => ({ ...previous, ...changes }))

  return [{ ...defaults, ...saved }, update, ready] as const
}

export function useBrowseSearchQueryState(options: SearchQueryOptions, routerReady: boolean) {
  const defaults = getSearchDefaults(options)
  const [urlValues, setUrlValues] = useQueryStates(urlParsers)
  const current = resolveSearch(urlValues, defaults)
  const canReset = (Object.keys(defaults) as (keyof SearchParams)[]).some(
    (key) => current[key] !== defaults[key]
  )

  const update = (changes: Partial<SearchParams>) => {
    void setUrlValues((previous) => {
      const next = { ...resolveSearch(previous, defaults), ...changes }
      return {
        ...next,
        q: next.q || null,
        t: next.t ?? null,
        tf: next.tf || null,
        gids: next.gids || null,
        li: next.li || null,
      }
    })
  }

  const reset = () => void setUrlValues(null)
  return [current, update, routerReady, canReset ? reset : undefined] as const
}
