import { uniqBy } from 'lodash'

import type { MarketCardPage, MarketCardView } from 'common/api/market-card'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import type { APIParams } from 'common/api/schema'
import { APIError } from 'common/api/utils'

type Read = (params: APIParams<'market-cards'>, signal: AbortSignal) => Promise<MarketCardPage>
type Demand = { revision: number; edits: number }
type Snapshot = { page?: MarketCardPage; failed: boolean; behind: boolean; movement: number }
type Operation = 'refresh' | 'more' | 'rows'

const BATCH_MS = 1000
const MAX_FAILURES = 4

// A revision can cover a frame that arrived while reading. An edit
// outside the trading clock always needs a read started after the edit.
function covered(demand: Demand, start: Demand | undefined, revision: number) {
  return revision >= demand.revision && demand.edits === (start?.edits ?? 0)
}

const idOf = (card: MarketCardView) => card.market.id
const isOpen = ({ market }: MarketCardView) =>
  !market.isResolved && (market.closeTime == null || market.closeTime > Date.now())

/** One Open / Newest window per signed-in page. Only a complete read can
 * replace a card. A request generation is its own AbortController. */
export function createMarketCardStore(read: Read, beforeMove: () => void, seed?: MarketCardPage) {
  let state: Snapshot = { page: seed, failed: false, behind: false, movement: 0 }
  const listeners = new Set<() => void>()
  const pending = new Map<string, Demand>()
  let running = false
  let active: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let refreshPending = false
  let retryPending: Operation | undefined
  const failed = new Set<Operation>()
  let rowFailures = 0
  let nextBatch = 0

  function publish(next: Snapshot) {
    state = next
    listeners.forEach((fn) => fn())
  }

  function stop() {
    running = false
    active?.abort()
    active = undefined
    clearTimeout(timer)
    timer = undefined
    refreshPending = false
    retryPending = undefined
    pending.clear()
    rowFailures = 0
  }

  // Never move the deadline forward as more frames arrive.
  function schedule(delay = BATCH_MS) {
    if (!running || active || timer !== undefined || !pending.size || rowFailures >= MAX_FAILURES)
      return
    timer = setTimeout(
      () => {
        timer = undefined
        void request('rows')
      },
      Math.max(delay, nextBatch - performance.now())
    )
  }

  function dirty(id: string, revision?: number) {
    if (!running) return
    const card = state.page?.cards.find((c) => idOf(c) === id)
    if (!card || (revision !== undefined && revision <= card.market.revision)) return
    const old = pending.get(id)
    pending.set(id, {
      revision: Math.max(old?.revision ?? 0, revision ?? 0),
      edits: (old?.edits ?? 0) + (revision === undefined ? 1 : 0),
    })
    schedule()
  }

  // Preserve every previously loaded page, including ties at its boundary.
  async function windowRead(signal: AbortSignal) {
    const previous = state.page
    const last = previous?.cards.at(-1)?.market
    const boundary = previous?.next ?? (last && { beforeTime: last.createdTime, beforeId: last.id })
    const cards: MarketCardView[] = []
    let cursor: MarketCardPage['next']
    do {
      const result = await read({ mode: 'page', cursor }, signal)
      if (signal.aborted) return
      // A new Market at the front can push just one held card onto
      // another page. Keep that card without silently expanding the
      // loaded window by the rest of the page on every refresh.
      if (boundary) {
        const past = result.cards.findIndex(
          ({ market }) =>
            market.createdTime < boundary.beforeTime ||
            (market.createdTime === boundary.beforeTime && market.id > boundary.beforeId)
        )
        if (past >= 0) {
          cards.push(...result.cards.slice(0, past))
          return { cards, next: boundary, missingIds: [] }
        }
      }
      cards.push(...result.cards)
      cursor = result.next
      if (!boundary || !cursor) break
      if (
        cursor.beforeTime < boundary.beforeTime ||
        (cursor.beforeTime === boundary.beforeTime && cursor.beforeId >= boundary.beforeId)
      )
        break
    } while (cursor)
    return { cards, next: cursor, missingIds: [] }
  }

  function accept(page: MarketCardPage, op: Operation, start: Map<string, Demand>) {
    const previous = state.page?.cards ?? []
    const held = new Map(previous.map((c) => [idOf(c), c]))
    const updates = new Map<string, MarketCardView>()
    let stalled = false
    for (const card of page.cards) {
      const id = idOf(card)
      const old = held.get(id)
      if (old && old.market.revision > card.market.revision) {
        updates.set(id, old)
        const demand = pending.get(id) ?? { revision: old.market.revision, edits: 0 }
        pending.set(id, demand)
        stalled = true
        continue
      }
      updates.set(id, card)
      const demand = pending.get(id)
      if (demand && covered(demand, start.get(id), card.market.revision)) pending.delete(id)
      else if (demand) {
        // Continuous edits are progress. Only a read stuck behind an
        // already requested revision consumes the failure allowance.
        stalled ||=
          card.market.revision < (start.get(id)?.revision ?? 0) &&
          card.market.revision <= (old?.market.revision ?? 0)
        pending.delete(id)
        pending.set(id, demand)
      }
    }
    const missing = new Set(page.missingIds)
    const base = op === 'refresh' ? [] : previous
    const cards = uniqBy(
      [...base.map((c) => updates.get(idOf(c)) ?? c), ...updates.values()],
      idOf
    ).filter((c) => !missing.has(idOf(c)) && isOpen(c))
    const kept = new Set(cards.map(idOf))
    for (const id of pending.keys()) if (!kept.has(id)) pending.delete(id)
    // Appending alone preserves the viewport, but an earlier card may
    // have closed while the next page was loading.
    const moved = previous.some((c, i) => idOf(c) !== cards[i]?.market.id)
    if (moved) beforeMove()
    const next = op === 'rows' ? state.page?.next : page.next
    // Reading prices cannot repair a failed page request. A complete
    // refresh can retire a failed append if there is no longer a next page.
    failed.delete(op)
    if (!next) failed.delete('more')
    if (!pending.size || op === 'rows' || op === 'refresh') {
      rowFailures = pending.size && stalled ? rowFailures + 1 : 0
      if (rowFailures >= MAX_FAILURES) failed.add('rows')
      else failed.delete('rows')
    }
    publish({
      page: { cards, next, missingIds: [] },
      failed: failed.size > 0,
      behind: pending.size > 0,
      movement: state.movement + Number(moved),
    })
  }

  async function request(op: Operation): Promise<boolean> {
    if (!running) return false
    if (active) {
      if (op === 'refresh') refreshPending = true
      return !!state.page?.next
    }
    if (op === 'more' && !state.page?.next) return false
    clearTimeout(timer)
    timer = undefined
    const controller = new AbortController()
    const { signal } = controller
    active = controller
    const start = new Map(pending)
    try {
      let page: MarketCardPage | undefined
      if (op === 'rows') {
        nextBatch = performance.now() + BATCH_MS
        const ids = [...start.keys()].slice(0, MARKET_LIST_PAGE_SIZE)
        if (!ids.length) return !!state.page?.next
        page = await read({ mode: 'ids', ids }, signal)
      } else if (op === 'more') {
        page = await read({ mode: 'page', cursor: state.page?.next }, signal)
      } else {
        page = await windowRead(signal)
      }
      if (!signal.aborted && page) accept(page, op, start)
    } catch (error) {
      if (signal.aborted) return false
      if (error instanceof APIError && (error.code === 401 || error.code === 403)) {
        pending.clear()
        refreshPending = false
        retryPending = undefined
        failed.clear()
        failed.add('refresh')
        rowFailures = 0
        publish({ failed: true, behind: false, movement: state.movement })
        return false
      }
      if (op === 'rows') rowFailures++
      if (op !== 'rows' || rowFailures >= MAX_FAILURES) {
        failed.add(op)
        publish({ ...state, failed: true })
      }
    } finally {
      if (active === controller) {
        active = undefined
        const retry = retryPending
        retryPending = undefined
        if (retry && failed.has(retry)) {
          void request(retry)
        } else if (refreshPending) {
          refreshPending = false
          void request('refresh')
        } else schedule(rowFailures ? BATCH_MS * 2 ** (rowFailures - 1) + Math.random() * 250 : 0)
      }
    }
    return !signal.aborted && !state.failed && !!state.page?.next
  }

  return {
    snapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    start() {
      running = true
      return stop
    },
    dirty,
    reconcile() {
      if (!running) return
      rowFailures = 0
      for (const card of state.page?.cards ?? []) dirty(idOf(card))
    },
    refresh: () => request('refresh'),
    more: () => request('more'),
    retry() {
      const op = failed.has('more')
        ? 'more'
        : failed.has('refresh') || !pending.size
          ? 'refresh'
          : 'rows'
      if (op === 'rows') rowFailures = 0
      // A click during an automatic read must survive that read, unless
      // it already repaired the failed operation.
      if (active) {
        retryPending = op
        return Promise.resolve(false)
      }
      return request(op)
    },
  }
}
