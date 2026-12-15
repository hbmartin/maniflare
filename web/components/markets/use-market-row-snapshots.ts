import { chunk, keyBy } from 'lodash'
import { useEffect, useRef, useState } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import {
  applyContractBroadcast,
  contractUpdateTopics,
} from 'client-common/hooks/use-contract-updates'
import { useEvent } from 'client-common/hooks/use-event'
import { applyMarketRowData } from 'common/api/market-row'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import type { ServerMessage } from 'common/api/websockets'
import type { Contract } from 'common/contract'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'

type Broadcast = ServerMessage<'broadcast'>
type RowState = { market: Contract; holding?: boolean }
type SnapshotRequest = {
  controller: AbortController
  updates: Broadcast[]
}

const ACKNOWLEDGMENT_WAIT_MS = 800

export function useMarketRowSnapshots(contracts: Contract[] | undefined, enabled: boolean) {
  const visible = useIsPageVisible()
  const [liveRows, setLiveRows] = useState(() => new Map<string, RowState>())
  const active = useRef<SnapshotRequest | undefined>(undefined)
  const fallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const acknowledgedTopics = useRef<string | undefined>(undefined)
  const byId = keyBy(contracts, 'id')
  const topics = contracts?.flatMap(contractUpdateTopics).sort() ?? []
  const topicsKey = JSON.stringify(topics)

  const refresh = useEvent(async () => {
    clearTimeout(fallback.current)
    if (!enabled || document.hidden || !contracts?.length) return
    active.current?.controller.abort()
    const request: SnapshotRequest = { controller: new AbortController(), updates: [] }
    active.current = request
    const batches = chunk(
      contracts.map(({ id }) => id),
      MARKET_LIST_PAGE_SIZE
    )
    const replies = await Promise.allSettled(
      batches.map((ids) =>
        api('market-row-snapshots', { ids }, { signal: request.controller.signal })
      )
    )
    if (active.current !== request || request.controller.signal.aborted) return
    active.current = undefined
    const updates = new Map<string, Broadcast[]>()
    for (const update of request.updates) {
      const id = marketId(update)
      const previous = updates.get(id)
      if (previous) previous.push(update)
      else updates.set(id, [update])
    }
    setLiveRows((previous) => {
      const next = new Map(previous)
      for (const reply of replies) {
        if (reply.status !== 'fulfilled') continue
        const held = new Set(reply.value.heldIds)
        for (const row of reply.value.rows) {
          const initial = byId[row.id]
          if (!initial) continue
          const snapshot = applyMarketRowData(initial, row)
          const market = (updates.get(row.id) ?? []).reduce(applyContractBroadcast, snapshot)
          next.set(row.id, { market, holding: held.has(row.id) })
        }
      }
      return next
    })
  })

  const pendingIds = useEvent(() => new Set(Object.keys(byId)))
  useEffect(() => {
    const ids = pendingIds()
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
      active.current?.controller.abort()
      active.current = undefined
    }
  }, [enabled, visible, topicsKey, refresh, pendingIds])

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
      active.current?.updates.push(update)
      setLiveRows((previous) => {
        const row = previous.get(id)
        const market = applyContractBroadcast(latestMarket(initial, row), update)
        return new Map(previous).set(id, { market, holding: row?.holding })
      })
    },
  })

  return (initial: Contract) => {
    const row = liveRows.get(initial.id)
    return { market: latestMarket(initial, row), holding: row?.holding ?? false }
  }
}

function marketId(message: Broadcast) {
  return message.topic.split('/')[1]
}

function latestMarket(initial: Contract, row: RowState | undefined) {
  return row && (row.market.lastUpdatedTime ?? 0) >= (initial.lastUpdatedTime ?? 0)
    ? row.market
    : initial
}
