import { chunk, isEqual, keyBy } from 'lodash'
import { useEffect, useMemo, useRef } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import {
  applyContractBroadcast,
  contractUpdateTopics,
} from 'client-common/hooks/use-contract-updates'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import {
  applyMarketRowData,
  toMarketRowData,
  type MarketRowData,
  type MarketRowDetails,
} from 'common/api/market-row'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { MAX_TOPICS_PER_SOCKET, type ServerMessage } from 'common/api/websockets'
import type { Contract } from 'common/contract'
import { useIsPageVisible, usePageShownCount } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'

type Broadcast = ServerMessage<'broadcast'>
type RowState = { market: Contract; holding?: boolean; details?: MarketRowDetails }
// The object itself identifies a committed version of a row from search.
type SearchRow = { data: MarketRowData }
type SnapshotRequest = {
  controller: AbortController
  rows: Map<string, { search: SearchRow; frames: Broadcast[] }>
}
// `due` and `lastAutomaticRead` are `performance.now()` times: a monotonic
// clock, so a change to the system clock doesn't move them.
type PendingRow = { due: number; reason: 'list' | 'background' }
type Timer = ReturnType<typeof setTimeout>

const ACKNOWLEDGMENT_WAIT_MS = 800
// Broadcasts wait this long to settle. Automatic rounds are also spaced this far apart.
const SETTLE_MS = 1000
// The wait after a failed snapshot, doubled for each failure in a row.
const RETRY_MS = 1000
// After this many failed snapshots in a row, a row waits for the list to change,
// the page to be shown again or the socket to reconnect.
const MAX_FAILURES = 4
// Row topics stay this far under the socket's limit, which leaves room for the
// page's other subscriptions. A subscribe past the limit is refused whole.
export const ROW_TOPIC_BUDGET = MAX_TOPICS_PER_SOCKET - 200
const NO_ROWS = new Map<string, RowState>()

/**
 * Subscribe to row broadcasts up to the topic budget and read snapshots of
 * rows, holdings and what each row shows besides (MarketRowDetails). Every row is read when the subscription is acknowledged
 * or the page is shown. List changes target added and changed rows.
 *
 * Search changes invalidate in-flight snapshots for the affected rows. Live
 * broadcasts show at once, and a snapshot started after the last broadcast
 * settles its row. A market's `lastUpdatedTime` can move backwards on resolution.
 * Rows are kept under `persistKey`, so a member who comes back sees them at once.
 */
export function useMarketRowSnapshots(
  contracts: Contract[] | undefined,
  enabled: boolean,
  persistKey: string
) {
  const visible = useIsPageVisible()
  // Changes each time the page is shown, even when React batched the hide with
  // the show and so never rendered `visible` as false.
  const shownCount = usePageShownCount()
  const [liveRows, setLiveRows] = usePersistentInMemoryState(NO_ROWS, `${persistKey}-market-rows`)
  const active = useRef<SnapshotRequest | undefined>(undefined)
  const fallback = useRef<Timer | undefined>(undefined)
  const scheduled = useRef<{ timer: Timer; due: number } | undefined>(undefined)
  const acknowledgedTopics = useRef<string | undefined>(undefined)
  const pending = useRef(new Map<string, PendingRow>())
  const failures = useRef(new Map<string, number>())
  const seen = useRef(new Map<string, SearchRow>())
  const lastAutomaticRead = useRef(-Infinity)
  const { byId, searchRows, listKey, topics, topicsKey } = useMemo(() => {
    const searchRows = contracts?.map(toMarketRowData) ?? []
    const topics = liveTopics(contracts)
    return {
      byId: keyBy(contracts, 'id'),
      searchRows,
      listKey: JSON.stringify(searchRows),
      topics,
      topicsKey: JSON.stringify(topics),
    }
  }, [contracts])
  const shown = useEvent(() => byId)
  const canRead = useEvent(() => enabled && visible && !document.hidden)

  /**
   * A full read starts a fresh retry window and replaces any active request.
   * A targeted read consumes just the work for the rows it covers.
   */
  const read = useEvent(async (ids?: string[]) => {
    // A read that can't start leaves a waiting fallback in place.
    if (!canRead()) return
    if (!ids) {
      clearTimeout(fallback.current)
      fallback.current = undefined
      failures.current.clear()
    }
    const request: SnapshotRequest = { controller: new AbortController(), rows: new Map() }
    for (const id of ids ?? seen.current.keys()) {
      const search = seen.current.get(id)
      if (!search) continue
      request.rows.set(id, { search, frames: [] })
      pending.current.delete(id)
    }
    if (!request.rows.size) return
    cancel(scheduled)
    active.current?.controller.abort()
    active.current = request
    const batches = chunk([...request.rows.keys()], MARKET_LIST_PAGE_SIZE)
    const replies = await Promise.allSettled(
      batches.map((batch) =>
        api('market-row-snapshots', { ids: batch }, { signal: request.controller.signal })
      )
    )
    if (active.current !== request || request.controller.signal.aborted) return
    active.current = undefined
    // Every row is read again once the page is shown or the hook is enabled.
    if (!canRead()) return
    const current = shown()
    const now = performance.now()
    const rows: RowState[] = []
    replies.forEach((reply, i) => {
      const result = reply.status === 'fulfilled' ? reply.value : undefined
      const returned = keyBy(result?.rows, 'id')
      const details = keyBy(result?.details, 'id')
      const held = new Set(result?.heldIds)
      for (const id of batches[i]) {
        const requested = request.rows.get(id)
        const initial = current[id]
        if (!initial || !requested || seen.current.get(id) !== requested.search) continue
        if (!result) {
          const count = (failures.current.get(id) ?? 0) + 1
          failures.current.set(id, count)
          if (count < MAX_FAILURES) {
            pending.current.set(id, {
              due: now + RETRY_MS * 2 ** (count - 1),
              reason: 'background',
            })
          } else {
            pending.current.delete(id)
          }
          continue
        }
        failures.current.delete(id)
        const row = returned[id]
        if (!row) continue
        const market = requested.frames.reduce(
          (next, frame) => applyContractBroadcast(next, frame),
          applyMarketRowData(initial, row)
        )
        rows.push({ market, holding: held.has(id), details: details[id] })
      }
    })
    if (rows.length) {
      setLiveRows((previous) => {
        const next = new Map(previous)
        for (const row of rows) next.set(row.market.id, row)
        return next
      })
    }
    flush()
  })

  const flush = useEvent(() => {
    if (!canRead() || active.current || fallback.current) return
    const now = performance.now()
    const nextAutomaticRead = lastAutomaticRead.current + SETTLE_MS
    const ready: string[] = []
    let includesBackground = false
    let nextDue = Infinity
    for (const [id, { due, reason }] of pending.current) {
      const eligibleAt = reason === 'list' ? due : Math.max(due, nextAutomaticRead)
      if (eligibleAt <= now) {
        ready.push(id)
        includesBackground ||= reason === 'background'
      } else {
        nextDue = Math.min(nextDue, eligibleAt)
      }
    }
    if (ready.length) {
      if (includesBackground) lastAutomaticRead.current = now
      void read(ready)
      return
    }
    if (scheduled.current?.due === nextDue) return
    cancel(scheduled)
    if (nextDue === Infinity) return
    const timer = setTimeout(() => {
      scheduled.current = undefined
      flush()
    }, nextDue - now)
    scheduled.current = { timer, due: nextDue }
  })

  // Update revisions at commit, before an old HTTP response can use the new search list.
  const reconcileList = useEvent(() => {
    const previous = seen.current
    const next = new Map<string, SearchRow>()
    const now = performance.now()
    let changed = false
    for (const data of searchRows) {
      const row = previous.get(data.id)
      if (row && isEqual(row.data, data)) {
        next.set(data.id, row)
        continue
      }
      changed = true
      next.set(data.id, { data })
      failures.current.delete(data.id)
      pending.current.set(data.id, { due: now, reason: 'list' })
    }
    seen.current = next
    for (const id of previous.keys()) {
      if (next.has(id)) continue
      changed = true
      pending.current.delete(id)
      failures.current.delete(id)
    }
    if (changed) {
      for (const [id, count] of failures.current) {
        if (count < MAX_FAILURES) continue
        failures.current.delete(id)
        pending.current.set(id, { due: now, reason: 'list' })
      }
    }
    setLiveRows((previous) => {
      if ([...previous.keys()].every((id) => next.has(id))) return previous
      return new Map([...previous].filter(([id]) => next.has(id)))
    })
  })
  useSafeLayoutEffect(reconcileList, [listKey, reconcileList])

  // Every row, when the hook starts, the page is shown again or the topics change.
  useEffect(() => {
    if (!enabled || !visible) return
    // An HTTP snapshot still gives useful rows and holdings if a network blocks websockets.
    // A later acknowledgment catches up again once the socket is ready.
    if (acknowledgedTopics.current === topicsKey) void read()
    else {
      fallback.current = setTimeout(() => {
        fallback.current = undefined
        void read()
      }, ACKNOWLEDGMENT_WAIT_MS)
    }
    return () => {
      clearTimeout(fallback.current)
      fallback.current = undefined
      cancel(scheduled)
      active.current?.controller.abort()
      active.current = undefined
    }
  }, [enabled, visible, shownCount, topicsKey, read])
  useEffect(flush, [listKey, flush])

  useApiSubscription({
    enabled: enabled && topics.length > 0,
    topics,
    onAcknowledged: () => {
      acknowledgedTopics.current = topicsKey
      void read()
    },
    onBroadcast: (update) => {
      const id = marketId(update)
      const initial = byId[id]
      if (!enabled || !initial) return
      const requested = active.current?.rows.get(id)
      if (requested && requested.search === seen.current.get(id)) requested.frames.push(update)
      setLiveRows((previous) => {
        const row = previous.get(id)
        const market = applyContractBroadcast(row?.market ?? initial, update)
        return new Map(previous).set(id, { market, holding: row?.holding, details: row?.details })
      })
      if (!pending.current.has(id) && (failures.current.get(id) ?? 0) < MAX_FAILURES) {
        pending.current.set(id, { due: performance.now() + SETTLE_MS, reason: 'background' })
        flush()
      }
    },
  })

  return (initial: Contract) => {
    const row = liveRows.get(initial.id)
    return { market: row?.market ?? initial, holding: row?.holding ?? false, details: row?.details }
  }
}

function cancel(scheduled: { current: { timer: Timer } | undefined }) {
  clearTimeout(scheduled.current?.timer)
  scheduled.current = undefined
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
