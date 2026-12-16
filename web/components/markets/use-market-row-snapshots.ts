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
  ids: Set<string>
  // Broadcasts that reached the request's rows while it was out, in arrival order.
  frames: Map<string, Broadcast[]>
}
type Timer = ReturnType<typeof setTimeout>

const ACKNOWLEDGMENT_WAIT_MS = 800
// How long after a broadcast its row is read again. A busy row is read at most
// this often, however many broadcasts arrive.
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
 * Live rows for a list of markets: one subscription for every row's updates,
 * and HTTP snapshots of rows and holdings. Every row is read once the
 * subscription is acknowledged, and again when the page is shown or the socket
 * reconnects; a changed list reads only the rows it added or changed.
 *
 * Nothing is ordered by time: a resolution can set a market's `lastUpdatedTime`
 * back to its close time, and a broadcast can arrive after a snapshot that
 * already includes its write. So a broadcast shows at once, and its row is read
 * again: a row is settled by a snapshot that started after its last broadcast.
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
  const fallback = useRef<Timer | undefined>(undefined)
  const scheduled = useRef<{ timer: Timer; due: number } | undefined>(undefined)
  const acknowledgedTopics = useRef<string | undefined>(undefined)
  // Rows waiting for a snapshot that started after their last broadcast.
  const dirty = useRef(new Set<string>())
  // Failed snapshots in a row, by market.
  const failures = useRef(new Map<string, number>())
  // Each row's `lastUpdatedTime` in the last list seen, to tell what a new list changed.
  const seen = useRef(new Map<string, number>())
  const byId = keyBy(contracts, 'id')
  const topics = liveTopics(contracts)
  const topicsKey = JSON.stringify(topics)
  // Changes when rows are shown or go, past the topic budget too, and when the
  // search read a change. The time is only compared for equality.
  const listKey = contracts?.map((c) => `${c.id}:${c.lastUpdatedTime ?? 0}`).join(',') ?? ''
  // The latest render's rows, for code that runs after an await or a timer.
  const shown = useEvent(() => byId)
  const times = useEvent(
    () => new Map(contracts?.map(({ id, lastUpdatedTime }) => [id, lastUpdatedTime ?? 0]))
  )
  const waiting = useEvent(() =>
    [...dirty.current].filter((id) => (failures.current.get(id) ?? 0) < MAX_FAILURES)
  )

  /**
   * Reads every row, or only `ids`. Only a read of every row replaces a request
   * already out; a request is followed by a read of the rows still waiting.
   */
  const read = useEvent(async (ids?: string[]) => {
    if (ids && (active.current || fallback.current)) return
    cancel(scheduled)
    if (!ids) {
      clearTimeout(fallback.current)
      fallback.current = undefined
    }
    if (!enabled || document.hidden || !contracts?.length) return
    const batches = chunk(
      ids?.filter((id) => byId[id]) ?? contracts.map(({ id }) => id),
      MARKET_LIST_PAGE_SIZE
    )
    if (!batches.length) return
    active.current?.controller.abort()
    const request: SnapshotRequest = {
      controller: new AbortController(),
      ids: new Set(batches.flat()),
      frames: new Map(),
    }
    active.current = request
    const replies = await Promise.allSettled(
      batches.map((batch) =>
        api('market-row-snapshots', { ids: batch }, { signal: request.controller.signal })
      )
    )
    if (active.current !== request || request.controller.signal.aborted) return
    active.current = undefined
    const current = shown()
    const rows: RowState[] = []
    replies.forEach((reply, i) => {
      for (const id of batches[i]) {
        if (reply.status === 'rejected') {
          dirty.current.add(id)
          failures.current.set(id, (failures.current.get(id) ?? 0) + 1)
          continue
        }
        failures.current.delete(id)
        if (!request.frames.has(id)) dirty.current.delete(id)
      }
      if (reply.status === 'rejected') return
      const held = new Set(reply.value.heldIds)
      for (const row of reply.value.rows) {
        const initial = current[row.id]
        if (!initial) continue
        // The snapshot gives every field; the broadcasts that arrived while it
        // was out go on top, in the order they came.
        const market = (request.frames.get(row.id) ?? []).reduce(
          (next, frame) => applyContractBroadcast(next, frame),
          applyMarketRowData(initial, row)
        )
        rows.push({ market, holding: held.has(row.id) })
      }
    })
    setLiveRows((previous) => {
      const next = new Map(previous)
      for (const row of rows) next.set(row.market.id, row)
      return next
    })
    schedule()
  })

  /** Reads the rows still waiting, after `delay` or the wait the soonest of them needs. */
  const schedule = useEvent((delay?: number) => {
    if (active.current || fallback.current) return
    const ids = waiting()
    if (!ids.length) return
    const fewest = Math.min(...ids.map((id) => failures.current.get(id) ?? 0))
    const due = Date.now() + (delay ?? (fewest ? RETRY_MS * 2 ** (fewest - 1) : SETTLE_MS))
    if (scheduled.current && scheduled.current.due <= due) return
    cancel(scheduled)
    const timer = setTimeout(() => {
      scheduled.current = undefined
      void read(waiting())
    }, due - Date.now())
    scheduled.current = { timer, due }
  })

  // Every row, when the hook starts, the page is shown again or the topics change.
  useEffect(() => {
    if (!enabled || !visible) return
    seen.current = times()
    // An HTTP snapshot still gives useful rows and holdings if a network blocks websockets.
    // A later acknowledgment catches up again once the socket is ready.
    if (acknowledgedTopics.current === topicsKey) void read()
    else fallback.current = setTimeout(() => void read(), ACKNOWLEDGMENT_WAIT_MS)
    return () => {
      clearTimeout(fallback.current)
      fallback.current = undefined
      cancel(scheduled)
      active.current?.controller.abort()
      active.current = undefined
    }
  }, [enabled, visible, topicsKey, read, times])

  // Only the rows a new list added or changed, and those still waiting.
  useEffect(() => {
    const current = shown()
    const next = times()
    for (const [id, time] of next) if (seen.current.get(id) !== time) dirty.current.add(id)
    seen.current = next
    for (const id of dirty.current) if (!current[id]) dirty.current.delete(id)
    for (const id of failures.current.keys()) if (!current[id]) failures.current.delete(id)
    // A new list gives rows whose snapshots kept failing another chance.
    for (const id of dirty.current) failures.current.delete(id)
    setLiveRows((previous) => {
      if ([...previous.keys()].every((id) => current[id])) return previous
      return new Map([...previous].filter(([id]) => current[id]))
    })
    if (dirty.current.size) void read([...dirty.current])
  }, [listKey, read, shown, times, setLiveRows])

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
      if (!initial) return
      const request = active.current
      if (request?.ids.has(id)) request.frames.set(id, [...(request.frames.get(id) ?? []), update])
      dirty.current.add(id)
      setLiveRows((previous) => {
        const row = previous.get(id)
        const market = applyContractBroadcast(row?.market ?? initial, update)
        return new Map(previous).set(id, { market, holding: row?.holding })
      })
      schedule(SETTLE_MS)
    },
  })

  return (initial: Contract) => {
    const row = liveRows.get(initial.id)
    return { market: row?.market ?? initial, holding: row?.holding ?? false }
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
