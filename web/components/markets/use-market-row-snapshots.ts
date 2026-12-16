import { chunk, keyBy } from 'lodash'
import { useEffect, useRef } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import {
  applyContractBroadcast,
  contractUpdateTopics,
} from 'client-common/hooks/use-contract-updates'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { applyMarketRowData } from 'common/api/market-row'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { MAX_TOPICS_PER_SOCKET, type ServerMessage } from 'common/api/websockets'
import type { Contract } from 'common/contract'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'

type Broadcast = ServerMessage<'broadcast'>
type RowState = { market: Contract; holding?: boolean }
type SnapshotRequest = {
  controller: AbortController
  // Markets a broadcast reached while the request was out.
  touched: Set<string>
}

const ACKNOWLEDGMENT_WAIT_MS = 800
const RETRY_MS = 1000
const MAX_RETRIES = 3
// Row topics stay this far under the socket's limit, which leaves room for the
// page's other subscriptions. A subscribe past the limit is refused whole.
export const ROW_TOPIC_BUDGET = MAX_TOPICS_PER_SOCKET - 200
const NO_ROWS = new Map<string, RowState>()

/**
 * Live rows for a list of markets: one subscription for every row's updates,
 * and an HTTP snapshot of rows and holdings once it is acknowledged, and again
 * whenever the list changes. A row shows its snapshot and the broadcasts since,
 * and the search result only until then. Nothing is ordered by time: a
 * resolution can set a market's `lastUpdatedTime` back to its close time.
 * Rows are kept under `persistKey`, so a member who comes back sees them at once.
 */
export function useMarketRowSnapshots(
  contracts: Contract[] | undefined,
  enabled: boolean,
  persistKey: string
) {
  const visible = useIsPageVisible()
  const [liveRows, setLiveRows] = usePersistentInMemoryState(NO_ROWS, `${persistKey}-market-rows`)
  const active = useRef<SnapshotRequest | undefined>(undefined)
  const fallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const acknowledgedTopics = useRef<string | undefined>(undefined)
  const byId = keyBy(contracts, 'id')
  const topics = liveTopics(contracts)
  const topicsKey = JSON.stringify(topics)
  // Changes when rows are shown or go, past the topic budget too, and when the
  // search read a change. The time is only compared for equality.
  const listKey = contracts?.map((c) => `${c.id}:${c.lastUpdatedTime ?? 0}`).join(',') ?? ''

  /**
   * Snapshots every row, or only `retryIds`. The snapshot may have been read
   * before or after a write whose broadcast arrived while it was out, so such a
   * row keeps its live value and is asked for again on its own.
   */
  const refresh = useEvent(async (retryIds?: string[], attempt = 0) => {
    // A request already out covers every row.
    if (retryIds && active.current) return
    clearTimeout(fallback.current)
    clearTimeout(retry.current)
    if (!enabled || document.hidden || !contracts?.length) return
    const ids = retryIds?.filter((id) => byId[id]) ?? contracts.map(({ id }) => id)
    if (!ids.length) return
    active.current?.controller.abort()
    const request: SnapshotRequest = { controller: new AbortController(), touched: new Set() }
    active.current = request
    const replies = await Promise.allSettled(
      chunk(ids, MARKET_LIST_PAGE_SIZE).map((batch) =>
        api('market-row-snapshots', { ids: batch }, { signal: request.controller.signal })
      )
    )
    if (active.current !== request || request.controller.signal.aborted) return
    active.current = undefined
    const { touched } = request
    setLiveRows((previous) => {
      const next = new Map(previous)
      for (const reply of replies) {
        if (reply.status !== 'fulfilled') continue
        const held = new Set(reply.value.heldIds)
        for (const row of reply.value.rows) {
          const initial = byId[row.id]
          if (!initial) continue
          const live = previous.get(row.id)
          const market =
            touched.has(row.id) && live ? live.market : applyMarketRowData(initial, row)
          next.set(row.id, { market, holding: held.has(row.id) })
        }
      }
      return next
    })
    const contended = ids.filter((id) => touched.has(id))
    if (contended.length && attempt < MAX_RETRIES)
      retry.current = setTimeout(
        () => void refresh(contended, attempt + 1),
        RETRY_MS * 2 ** attempt
      )
  })

  const shownIds = useEvent(() => new Set(Object.keys(byId)))
  useEffect(() => {
    const ids = shownIds()
    setLiveRows((previous) => {
      if ([...previous.keys()].every((id) => ids.has(id))) return previous
      return new Map([...previous].filter(([id]) => ids.has(id)))
    })
    if (!enabled || !visible || !ids.size) return
    // An HTTP snapshot still gives useful rows and holdings if a network blocks websockets.
    // A later acknowledgment catches up again once the socket is ready.
    if (acknowledgedTopics.current === topicsKey) void refresh()
    else fallback.current = setTimeout(() => void refresh(), ACKNOWLEDGMENT_WAIT_MS)
    return () => {
      clearTimeout(fallback.current)
      clearTimeout(retry.current)
      active.current?.controller.abort()
      active.current = undefined
    }
  }, [enabled, visible, listKey, topicsKey, refresh, shownIds])

  useApiSubscription({
    enabled: enabled && topics.length > 0,
    topics,
    onAcknowledged: () => {
      acknowledgedTopics.current = topicsKey
      void refresh()
    },
    onBroadcast: (update) => {
      const id = marketId(update)
      const initial = byId[id]
      if (!initial) return
      active.current?.touched.add(id)
      setLiveRows((previous) => {
        const row = previous.get(id)
        const market = applyContractBroadcast(row?.market ?? initial, update)
        return new Map(previous).set(id, { market, holding: row?.holding })
      })
    },
  })

  return (initial: Contract) => {
    const row = liveRows.get(initial.id)
    return { market: row?.market ?? initial, holding: row?.holding ?? false }
  }
}

function marketId(message: Broadcast) {
  return message.topic.split('/')[1]
}

/** The rows' topics, in list order up to the budget, sorted for a stable key. */
function liveTopics(contracts: Contract[] | undefined) {
  const topics: string[] = []
  for (const contract of contracts ?? []) {
    const next = contractUpdateTopics(contract)
    if (topics.length + next.length > ROW_TOPIC_BUDGET) break
    topics.push(...next)
  }
  return topics.sort()
}
