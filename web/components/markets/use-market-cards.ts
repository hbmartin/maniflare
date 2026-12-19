import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { contractUpdateTopics } from 'client-common/hooks/use-contract-updates'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { createMarketCardStore } from 'client-common/market-card-store'
import type { MarketCardPage } from 'common/api/market-card'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { APIError } from 'common/api/utils'
import { MAX_TOPICS_PER_SOCKET } from 'common/api/websockets'
import type { SearchAdditionalFilter } from 'web/components/search/search-filters'
import { useBrowseRefresh } from 'web/components/search/use-browse-refresh'
import { useMarketFilter } from 'web/components/search/use-market-filter'
import { useIsPageVisible, usePageShownCount } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'

// The parent is keyed by Member. The store owns all reads and subscriptions
// for this list. Retain only a bounded seed for a later Back navigation.
export function useMarketCards(options: {
  memberId: string
  enabled: boolean
  initial?: MarketCardPage
  additionalFilter?: SearchAdditionalFilter
  beforeMove: () => void
}) {
  const { memberId, enabled, initial } = options
  const beforeMove = useEvent(options.beforeMove)
  const [saved, save] = usePersistentInMemoryState<MarketCardPage | undefined>(
    undefined,
    'market-cards-' + memberId
  )
  const [store] = useState(() =>
    createMarketCardStore(
      async (params, signal) => {
        const result = await api('market-cards', params, { signal, cache: 'no-store' })
        if (result.memberId !== memberId) throw new APIError(403, 'Member changed')
        return result
      },
      beforeMove,
      initial ?? saved
    )
  )
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const { page: source, failed, movement, behind } = snapshot
  const includeMarket = useMarketFilter(options.additionalFilter)
  // Never display a saved Back window before this Member's profile is ready.
  // Apply the current blocks to late responses, subscriptions and the next seed.
  const page = useMemo(() => {
    if (!source || (!enabled && !initial)) return undefined
    const cards = source.cards.filter(({ market }) => includeMarket(market))
    return cards.length === source.cards.length ? source : { ...source, cards }
  }, [source, enabled, initial, includeMarket])
  useEffect(() => {
    if (!enabled) return
    save(page && page.cards.length <= 5 * MARKET_LIST_PAGE_SIZE ? page : undefined)
  }, [enabled, page, save])

  const visible = useIsPageVisible()
  const shown = usePageShownCount()
  const live = enabled && visible
  useSafeLayoutEffect(() => {
    if (live) return store.start()
  }, [live, store])
  useBrowseRefresh(enabled, visible, store.refresh, !!initial)
  // A newly unblocked Market may be missing from the current window.
  const previousFilter = useRef(includeMarket)
  useEffect(() => {
    if (live && previousFilter.current !== includeMarket) void store.refresh()
    previousFilter.current = includeMarket
  }, [includeMarket, live, store])
  const topics = useMemo(() => {
    if (!live) return []
    const result: string[] = []
    for (const { market } of page?.cards ?? []) {
      const next = [
        ...contractUpdateTopics(market),
        'contract/' + market.id + '/user-metrics/' + memberId,
        'contract/' + market.id + '/new-comment',
      ]
      if (result.length + next.length > MAX_TOPICS_PER_SOCKET - 200) break
      result.push(...next)
    }
    return result.sort()
  }, [live, page, memberId])
  const topicKey = JSON.stringify(topics)
  useEffect(() => {
    if (!live || topicKey === '[]') return
    // Cover the read/subscribe gap even if there is no socket. A pending
    // acknowledgement and this fallback coalesce into a single batch.
    const timer = setTimeout(store.reconcile, 800)
    return () => clearTimeout(timer)
  }, [store, live, topicKey, shown])
  useApiSubscription({
    enabled: live && !!topics.length,
    topics,
    onAcknowledged: store.reconcile,
    onBroadcast: ({ topic, data }) => {
      const [, id, kind] = topic.split('/')
      const revision =
        kind !== 'user-metrics' && kind !== 'new-comment' && Number.isSafeInteger(data.revision)
          ? Number(data.revision)
          : undefined
      store.dirty(id, revision)
    },
  })
  return {
    cards: page?.cards,
    searchError: failed && !page,
    refreshError: failed && !!page,
    behind,
    loading: !page && !failed,
    retrySearch: store.retry,
    loadMoreContracts: store.more,
    shouldLoadMore: !!page?.next && !failed,
    refreshRevision: movement,
  }
}
