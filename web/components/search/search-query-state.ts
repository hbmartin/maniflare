import { parseAsString, useQueryStates } from 'nuqs'
import { useEffect } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import {
  FIRESTORE_DOC_REF_ID_REGEX,
  searchProps,
} from 'common/api/market-search-types'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import type { SearchParams } from '../search'

type SearchQueryOptions = {
  persistPrefix: string
  defaultSort?: SearchParams['s']
  defaultFilter?: SearchParams['f']
  defaultContractType?: SearchParams['ct']
  defaultSearchType?: SearchParams['t']
  defaultTopicFilter?: string
  defaultLiquidityTier?: string
}

type SearchQueryValues = Partial<Record<keyof SearchParams, string | null>>

export const searchLocalKey = (persistPrefix: string) =>
  `${persistPrefix}-local-state`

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

function resolveSearch(
  values: SearchQueryValues,
  defaults: SearchParams
): SearchParams {
  const sort = searchProps.shape.sort.safeParse(values.s ?? defaults.s)
  const filter = searchProps.shape.filter.safeParse(
    values.f === 'closing-this-month' ? 'closing-month' : values.f ?? defaults.f
  )
  const contractType = searchProps.shape.contractType.safeParse(
    values.ct ?? defaults.ct
  )
  const topic = values.tf ?? defaults.tf
  const liquidity = values.li ?? defaults.li
  return {
    q: values.q ?? defaults.q,
    s: sort.success ? sort.data : defaults.s,
    f: filter.success ? filter.data : defaults.f,
    ct: contractType.success ? contractType.data : defaults.ct,
    t: values.t === 'Users' || values.t === 'Questions' ? values.t : defaults.t,
    tf: !topic || FIRESTORE_DOC_REF_ID_REGEX.test(topic) ? topic : defaults.tf,
    gids: values.gids ?? defaults.gids,
    li:
      liquidity === '' ||
      (/^\d+$/.test(liquidity) && Number.isSafeInteger(Number(liquidity)))
        ? liquidity
        : defaults.li,
    hb: values.hb === '1' ? '1' : defaults.hb,
  }
}

const hasUrlView = (values: SearchQueryValues) =>
  Object.values(values).some((value) => value != null)

export function useSearchQueryState(options: SearchQueryOptions) {
  const defaults = getSearchDefaults(options)
  const [saved, setSaved, ready] = usePersistentLocalState(
    defaults,
    searchLocalKey(options.persistPrefix)
  )
  const update = (changes: Partial<SearchParams>) =>
    setSaved((previous) => ({ ...previous, ...changes }))

  return [{ ...defaults, ...saved }, update, ready] as const
}

export function useBrowseSearchQueryState(
  options: SearchQueryOptions,
  routerReady: boolean
) {
  const defaults = getSearchDefaults(options)
  const [saved, setSaved, storageReady] = usePersistentLocalState(
    defaults,
    searchLocalKey(options.persistPrefix)
  )
  const [urlValues, setUrlValues] = useQueryStates(urlParsers)
  const ready = routerReady && storageReady
  const current = resolveSearch(
    hasUrlView(urlValues) ? urlValues : saved,
    defaults
  )
  const viewToRemember =
    ready && hasUrlView(urlValues) ? JSON.stringify(current) : undefined
  const savedView = JSON.stringify(resolveSearch(saved, defaults))
  const remember = useEvent(() => {
    if (viewToRemember !== undefined && viewToRemember !== savedView) {
      setSaved(current)
    }
  })
  useEffect(remember, [viewToRemember, savedView, remember])

  const update = (changes: Partial<SearchParams>) => {
    void setUrlValues((previous) => {
      const base = hasUrlView(previous)
        ? resolveSearch(previous, defaults)
        : current
      const next = { ...base, ...changes }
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

  return [current, update, ready] as const
}
