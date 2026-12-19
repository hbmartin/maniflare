import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { createMarketCardStore } from 'client-common/market-card-store'
import { type MarketCardPage, type MarketCardView } from 'common/api/market-card'
import { APIError } from 'common/api/utils'

const card = (revision: number, id = 'm', question = 'Rain?'): MarketCardView => ({
  market: {
    id,
    revision,
    question,
    creatorId: 'member',
    creatorName: 'Member',
    creatorUsername: 'member',
    slug: id,
    visibility: 'public',
    createdTime: 1,
    mechanism: 'cpmm-1',
    isResolved: false,
    uniqueBettorCount: 0,
    value: { kind: 'chance', probability: revision / 20, change: 0 },
  },
  holding: false,
  details: { id, bettors: [], comments: 0, seen: false },
})
const page = (...cards: MarketCardView[]): MarketCardPage => ({ cards, missingIds: [] })
function setup(initial = page(card(10))) {
  const move = vi.fn()
  const pending: { resolve: (data: MarketCardPage) => void; reject: (e: Error) => void }[] = []
  const read = vi.fn(
    (_: unknown, signal: AbortSignal) =>
      new Promise<MarketCardPage>((resolve, reject) => {
        if (!signal.aborted) pending.push({ resolve, reject })
      })
  )
  const store = createMarketCardStore(read, move, initial)
  const stop = store.start()
  const cards = () => store.snapshot().page?.cards
  return { store, stop, read, pending, move, cards }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
const tick = (ms = 1000) => vi.advanceTimersByTimeAsync(ms)

test('only a complete read changes Chance, even with reversed and repeated frames', async () => {
  const { store, pending, read, cards } = setup()
  store.dirty('m', 12)
  await tick(600)
  store.dirty('m', 11)
  await tick(400)
  store.dirty('m', 12)
  expect(cards()).toEqual([card(10)])
  expect(read).toHaveBeenCalledTimes(1)
  pending.shift()!.resolve(page(card(12)))
  await tick()
  store.dirty('m', 11)
  await tick()
  expect(cards()).toEqual([card(12)])
  expect(read).toHaveBeenCalledTimes(1)
})

test('a late edit requires a trailing read even when the revision is covered', async () => {
  const { store, pending, read, cards } = setup()
  store.dirty('m', 12)
  await tick()
  store.dirty('m')
  pending.shift()!.resolve(page(card(12)))
  await tick(1500)
  expect(store.snapshot().behind).toBe(true)
  expect(read).toHaveBeenCalledTimes(2)
  pending.shift()!.resolve(page(card(12, 'm', 'Snow?')))
  await tick()
  expect(cards()).toEqual([card(12, 'm', 'Snow?')])
  expect(store.snapshot().behind).toBe(false)
})

test('an intermediate read can advance the view but no read can lower it', async () => {
  const { store, pending, cards } = setup()
  store.dirty('m', 12)
  await tick()
  pending.shift()!.resolve(page(card(11)))
  await tick(1500)
  expect(cards()).toEqual([card(11)])
  pending.shift()!.resolve(page(card(9)))
  await tick(2500)
  expect(cards()).toEqual([card(11)])
  pending.shift()!.resolve(page(card(12)))
  await tick()
  expect(cards()).toEqual([card(12)])
})

test('a failed batch backs off, retries are bounded and a later refresh repairs it', async () => {
  const { store, read, pending, cards } = setup()
  store.dirty('m', 12)
  await tick()
  for (let attempt = 0; attempt < 4; attempt++) {
    pending.shift()!.reject(new Error('offline'))
    await tick(10000)
  }
  expect(read).toHaveBeenCalledTimes(4)
  expect(store.snapshot().failed).toBe(true)
  expect(cards()).toEqual([card(10)])
  const retry = store.retry()
  pending.shift()!.resolve(page(card(12)))
  await retry
  expect(cards()).toEqual([card(12)])
  expect(store.snapshot().failed).toBe(false)
})

const cursor = { beforeTime: 1, beforeId: 'm' }

test.each(['more', 'refresh'] as const)(
  'a row update cannot dismiss a failed %s or change which page Retry requests',
  async (op) => {
    const { store, pending, read } = setup({ ...page(card(10)), next: cursor })
    const failed = store[op]()
    pending.shift()!.reject(new Error('offline'))
    await failed
    store.dirty('m', 11)
    await tick()
    pending.shift()!.resolve(page(card(11)))
    await tick()
    expect(store.snapshot().failed).toBe(true)
    const retry = store.retry()
    expect(read.mock.calls.at(-1)?.[0]).toEqual({
      mode: 'page',
      cursor: op === 'more' ? cursor : undefined,
    })
    pending.shift()!.resolve(op === 'more' ? page(card(1, 'z')) : page(card(12)))
    await retry
    expect(store.snapshot().failed).toBe(false)
  }
)

test('a failed background batch preserves the pagination retry, even during another batch', async () => {
  const { store, pending, read } = setup({ ...page(card(10)), next: cursor })
  const more = store.more()
  pending.shift()!.reject(new Error('cannot load more'))
  await more
  store.dirty('m', 11)
  await tick()
  pending.shift()!.reject(new Error('rows offline'))
  await tick(1500)
  expect(pending).toHaveLength(1)
  void store.retry()
  pending.shift()!.resolve(page(card(11)))
  await tick(0)
  expect(read.mock.calls.at(-1)?.[0]).toEqual({ mode: 'page', cursor })
  pending.shift()!.resolve(page(card(1, 'z')))
  await tick()
  expect(store.snapshot().failed).toBe(false)
})

test('a page refresh cannot erase a failed append while the cursor still exists', async () => {
  const { store, pending, read } = setup({ ...page(card(10)), next: cursor })
  const more = store.more()
  pending.shift()!.reject(new Error('offline'))
  await more
  const refresh = store.refresh()
  pending.shift()!.resolve({ ...page(card(11)), next: cursor })
  await refresh
  expect(store.snapshot().failed).toBe(true)
  const retry = store.retry()
  expect(read.mock.calls.at(-1)?.[0]).toEqual({ mode: 'page', cursor })
  pending.shift()!.resolve(page(card(1, 'z')))
  await retry
  expect(store.snapshot().failed).toBe(false)
})

test('cancelled reads cannot publish after a page returns, and access loss clears the view', async () => {
  const { store, read, pending, stop, cards } = setup()
  const first = store.refresh()
  stop()
  expect(read.mock.calls[0][1].aborted).toBe(true)
  store.start()
  const second = store.refresh()
  pending.pop()!.resolve(page(card(12)))
  await second
  pending.pop()!.resolve(page(card(13)))
  await first
  expect(cards()).toEqual([card(12)])
  const denied = store.refresh()
  pending.pop()!.reject(new APIError(403, 'No access'))
  await denied
  expect(cards()).toBeUndefined()
})

test('removes missing and resolved Markets and moves the anchor once', async () => {
  const { store, pending, move, cards } = setup(page(card(10), card(9, 'b'), card(7, 'c')))
  store.reconcile()
  await tick()
  const resolved = card(11)
  resolved.market.isResolved = true
  pending.shift()!.resolve({ ...page(resolved, card(8, 'c')), missingIds: ['b'] })
  await tick()
  expect(cards()).toEqual([card(8, 'c')])
  expect(move).toHaveBeenCalledTimes(1)
})

test('a late edit on a resolved Market leaves no update outstanding', async () => {
  const { store, pending, read } = setup()
  store.dirty('m', 11)
  await tick()
  store.dirty('m')
  const resolved = card(11)
  resolved.market.isResolved = true
  pending.shift()!.resolve(page(resolved))
  await tick(2000)
  expect(store.snapshot().behind).toBe(false)
  expect(read).toHaveBeenCalledTimes(1)
})

test('the update status stays on until the last batch has caught up', async () => {
  const list = Array.from({ length: 41 }, (_, i) => card(10, String(i)))
  const { store, pending, read } = setup(page(...list))
  store.reconcile()
  await tick()
  pending.shift()!.resolve(page(...list.slice(0, 40)))
  await tick()
  expect(store.snapshot().behind).toBe(true)
  expect(read.mock.calls.at(-1)?.[0]).toEqual({ mode: 'ids', ids: ['40'] })
  pending.shift()!.resolve(page(list[40]))
  await tick()
  expect(store.snapshot().behind).toBe(false)
})

test('an append anchors the list only when an earlier card disappears', async () => {
  const a = card(10, 'a')
  a.market.closeTime = Date.now() + 500
  const { store, pending, move, cards } = setup({ ...page(a, card(10)), next: cursor })
  const more = store.more()
  await tick()
  pending.shift()!.resolve({ ...page(card(1, 'x')), next: { beforeTime: 1, beforeId: 'x' } })
  await more
  expect(cards()?.map((c) => c.market.id)).toEqual(['m', 'x'])
  expect(move).toHaveBeenCalledTimes(1)
  expect(store.snapshot().movement).toBe(1)
  const append = store.more()
  pending.shift()!.resolve(page(card(1, 'z')))
  await append
  expect(move).toHaveBeenCalledTimes(1)
  expect(store.snapshot().movement).toBe(1)
})

test('30 viewers at ten signals per second each make one batch per second', async () => {
  const initial = Array.from({ length: 40 }, (_, i) => card(0, String(i)))
  const viewers = Array.from({ length: 30 }, () => setup(page(...initial)))
  for (let second = 0; second < 60; second++) {
    for (let n = 0; n < 10; n++) {
      for (const { store } of viewers) store.dirty(String(n), second + 1)
      await tick(100)
    }
    for (const { pending } of viewers) {
      expect(pending).toHaveLength(1)
      pending
        .shift()!
        .resolve(page(...initial.slice(0, 10).map((c) => card(second + 1, c.market.id))))
    }
    await tick(0)
  }
  for (const { read, cards } of viewers) {
    expect(read).toHaveBeenCalledTimes(60)
    expect(cards()?.[0].market.revision).toBe(60)
  }
})

test('a refresh across a timestamp tie preserves the window and the next load starts there', async () => {
  const boundary = { beforeTime: 1, beforeId: 'b' }
  const a = card(10, 'a')
  const b = card(10, 'b')
  const c = card(10, 'c')
  const newest = card(10, '0')
  const { store, read, pending, cards } = setup({ ...page(a, b), next: boundary })
  const refresh = store.refresh()
  pending.shift()!.resolve({ ...page(newest, a), next: { beforeTime: 1, beforeId: 'a' } })
  await tick(0)
  pending.shift()!.resolve(page(b, c))
  await refresh
  expect(cards()).toEqual([newest, a, b])
  const more = store.more()
  expect(read.mock.calls.at(-1)?.[0]).toEqual({ mode: 'page', cursor: boundary })
  pending.shift()!.resolve(page(c))
  expect(await more).toBe(false)
  expect(cards()).toEqual([newest, a, b, c])
})
