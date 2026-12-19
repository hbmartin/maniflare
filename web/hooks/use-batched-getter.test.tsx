// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'

import type { Contract } from 'common/contract'
import {
  pendingCallbacks,
  useBatchedGetter,
  type BatchQueryParams,
  type ReadWindow,
} from 'client-common/hooks/use-batched-getter'

test('batches, answers and caches a User-dependent query per User', async () => {
  const requests: { userId?: string; ids: string[] }[] = []
  const handlers = {
    'contract-metrics': async ({ ids, userId }: BatchQueryParams) => {
      requests.push({ userId, ids: [...ids] })
      // Alice holds m1; Bob holds nothing.
      return userId === 'alice' ? ['m1'] : []
    },
  }
  const seen: Record<string, boolean[]> = { alice: [], bob: [] }
  function HasMetric(props: { userId: string }) {
    const [hasMetric] = useBatchedGetter<boolean>(
      handlers,
      'contract-metrics',
      'm1',
      false,
      true,
      props.userId
    )
    seen[props.userId].push(hasMetric)
    return null
  }

  const host = document.createElement('div')
  const root = createRoot(host)
  // Both mount in the same tick, so they would once have shared a batch.
  act(() =>
    root.render(
      <>
        <HasMetric userId="alice" />
        <HasMetric userId="bob" />
      </>
    )
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

  assert.deepEqual(
    requests.sort((a, b) => (a.userId ?? '').localeCompare(b.userId ?? '')),
    [
      { userId: 'alice', ids: ['m1'] },
      { userId: 'bob', ids: ['m1'] },
    ]
  )
  assert.equal(seen.alice.at(-1), true)
  assert.equal(seen.bob.at(-1), false)
  act(() => root.unmount())
})

test('a previous account response cannot write into the new account cache at commit', () => {
  const handlers = { 'contract-metrics': () => new Promise<string[]>(() => {}) }
  const market = 'account-switch-market'
  let deliverOldResponse: (() => void) | undefined
  const seen: { held: boolean; loaded: boolean }[] = []
  function HasMetric({ userId }: { userId: string }) {
    const [held, , loaded] = useBatchedGetter(
      handlers,
      'contract-metrics',
      market,
      false,
      true,
      userId
    )
    useLayoutEffect(() => {
      if (userId !== 'switch-old') {
        // The setter now points at the new key, before passive cleanup.
        deliverOldResponse?.()
        deliverOldResponse = undefined
        seen.push({ held, loaded })
      }
    })
    return null
  }

  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<HasMetric userId="switch-old" />))
    const callbacks = pendingCallbacks().find(([key]) => key.includes(market))?.[1]
    assert.ok(callbacks?.length)
    const [receive] = callbacks
    deliverOldResponse = () => receive(true)
    act(() => root.render(<HasMetric userId="switch-new" />))
    act(() => root.render(<HasMetric key="remount" userId="switch-new" />))
    assert.ok(seen.length >= 2)
    assert.ok(seen.every(({ held, loaded }) => !held && !loaded))
  } finally {
    act(() => root.unmount())
  }
})

type Market = Contract & { count: number; heard?: string }

// A hook reading a market, whose reads the test answers or fails in the
// order it says. What the test has the hook hear while a read is out is
// replayed over the read, as the market page does.
function readsOfMarket(
  id: string,
  retries?: number,
  isOlder?: (read: Market, held: Market) => boolean,
  onFailed?: () => void
) {
  const replies: { resolve: (markets: Market[]) => void; reject: (error: Error) => void }[] = []
  const handlers = {
    markets: () => new Promise<Contract[]>((resolve, reject) => replies.push({ resolve, reject })),
  }
  type Update = Record<string, unknown>
  const windows = new Set<Update[]>()
  const startRead = (): ReadWindow<Market> => {
    const heard: Update[] = []
    windows.add(heard)
    return {
      settle: (read) =>
        heard.reduce<Market>((market, update) => ({ ...market, ...update }) as Market, read),
      end: () => {
        windows.delete(heard)
      },
    }
  }
  const options = { startRead, retries, isOlder, onFailed }
  const hook: { current?: ReturnType<typeof useBatchedGetter<Market>> } = {}
  // Of `id`, or of the market the test moves it to.
  function Reads(props: { of?: string; at?: number }) {
    const market = props.of ?? id
    hook.current = useBatchedGetter<Market>(
      handlers,
      'markets',
      market,
      { id: market, count: 0, ...(props.at === undefined ? {} : { revision: props.at }) } as Market,
      true,
      undefined,
      options
    )
    return null
  }
  const hear = (update: Update) => {
    act(() => hook.current![1]((held) => ({ ...held, ...update }) as Market))
    for (const heard of windows) heard.push(update)
  }
  return { replies, hook, Reads, hear, windows }
}
const batch = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
const market = (id: string, count: number) => [{ id, count } as Market]

// The socket reconnects while the hook's read from before is still out.
test('answers a refresh with its own read, not one sent before it', async () => {
  const id = 'reconnected-market'
  const { replies, hook, Reads } = readsOfMarket(id)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads />))
    await batch()
    act(() => hook.current![3]())
    await batch()
    assert.equal(replies.length, 2)

    // The read from before lands first, and is not taken for the refresh.
    await act(async () => replies[0].resolve(market(id, 1)))
    assert.deepEqual(hook.current![0], { id, count: 0 })
    await act(async () => replies[1].resolve(market(id, 2)))
    assert.deepEqual(hook.current![0], { id, count: 2 })
  } finally {
    act(() => root.unmount())
  }
})

test('replays what it heard while a read was out over the read, and drops a read overtaken', async () => {
  const id = 'refreshed-market'
  const { replies, hook, Reads, hear, windows } = readsOfMarket(id)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads />))
    await batch()
    act(() => hook.current![3]())
    await batch()
    hear({ heard: 'live' })

    await act(async () => replies[1].resolve(market(id, 2)))
    assert.deepEqual(hook.current![0], { id, count: 2, heard: 'live' })
    // The first read, overtaken, lands last.
    await act(async () => replies[0].resolve(market(id, 1)))
    assert.deepEqual(hook.current![0], { id, count: 2, heard: 'live' })
    // Neither read listens any longer.
    assert.equal(windows.size, 0)
  } finally {
    act(() => root.unmount())
  }
})

test('tries a failed read again after 1s, 2s and 4s, then waits', async () => {
  vi.useFakeTimers()
  const id = 'failing-market'
  const onFailed = vi.fn()
  const { replies, hook, Reads, windows } = readsOfMarket(id, 3, undefined, onFailed)
  const root = createRoot(document.createElement('div'))
  // Advances the clock by `ms`, then lets the batch go out.
  const after = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms + 20))
  try {
    act(() => root.render(<Reads />))
    await after(0)
    for (const wait of [1000, 2000, 4000]) {
      const sent = replies.length
      await act(async () => replies.at(-1)!.reject(new Error('down')))
      await after(wait - 30)
      assert.equal(replies.length, sent, `no retry before ${wait}ms`)
      await after(30)
      assert.equal(replies.length, sent + 1, `a retry after ${wait}ms`)
    }
    assert.equal(onFailed.mock.calls.length, 0)
    await act(async () => replies.at(-1)!.reject(new Error('down')))
    await after(60_000)
    assert.equal(replies.length, 4)
    assert.equal(onFailed.mock.calls.length, 1)
    assert.deepEqual(hook.current![0], { id, count: 0 })
    assert.equal(windows.size, 0)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

// Two reads out of a market, as reads by revision keep them: the one asked
// for first failing says nothing, as the later one decides.
test('says a read failed for good only of the latest, once its retries are spent', async () => {
  const id = 'failed-for-good'
  const onFailed = vi.fn()
  const { replies, hook, Reads } = readsOfMarket(id, 0, byRevision, onFailed)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads />))
    await batch()
    act(() => hook.current![3]())
    await batch()
    assert.equal(replies.length, 2)
    await act(async () => replies[0].reject(new Error('down')))
    assert.equal(onFailed.mock.calls.length, 0)
    await act(async () => replies[1].reject(new Error('down')))
    assert.equal(onFailed.mock.calls.length, 1)
  } finally {
    act(() => root.unmount())
  }
})

test('drops a pending retry for a newer read, or when unmounted', async () => {
  vi.useFakeTimers()
  const id = 'retried-market'
  const { replies, hook, Reads } = readsOfMarket(id, 3)
  const root = createRoot(document.createElement('div'))
  const after = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms + 20))
  try {
    act(() => root.render(<Reads />))
    await after(0)
    await act(async () => replies[0].reject(new Error('down')))
    // A reconnection reads again before the retry is due.
    act(() => hook.current![3]())
    await after(0)
    assert.equal(replies.length, 2)
    await after(5000)
    assert.equal(replies.length, 2)

    await act(async () => replies[1].reject(new Error('down')))
    act(() => root.unmount())
    await after(5000)
    assert.equal(replies.length, 2)
  } finally {
    vi.useRealTimers()
  }
})

test("doesn't try a read again unless asked to", async () => {
  vi.useFakeTimers()
  const id = 'unretried-market'
  const { replies, Reads } = readsOfMarket(id)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads />))
    await act(async () => vi.advanceTimersByTimeAsync(20))
    await act(async () => replies[0].reject(new Error('down')))
    await act(async () => vi.advanceTimersByTimeAsync(10_000))
    assert.equal(replies.length, 1)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

// What still waits on a batch for the market `id`.
const waitingFor = (id: string) =>
  pendingCallbacks()
    .filter(([key]) => key.endsWith(`-${id}`))
    .flatMap(([, callbacks]) => callbacks).length

test('withdraws a read once a newer one is asked for, and every read once unmounted', async () => {
  const id = 'withdrawn-market'
  const { hook, Reads, windows } = readsOfMarket(id)
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Reads />))
  await batch()
  assert.equal(waitingFor(id), 1)
  // Two refreshes: each leaves only itself waiting, and listening.
  for (let refresh = 0; refresh < 2; refresh++) {
    act(() => hook.current![3]())
    assert.equal(waitingFor(id), 1)
    assert.equal(windows.size, 1)
  }
  act(() => root.unmount())
  assert.equal(waitingFor(id), 0)
  assert.equal(windows.size, 0)
  // The last refresh's batch goes out, with no one waiting on it.
  await batch()
})

test('drops a retry pending when the hook moves to another market', async () => {
  vi.useFakeTimers()
  const { replies, Reads } = readsOfMarket('first-market', 3)
  const root = createRoot(document.createElement('div'))
  const after = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms + 20))
  try {
    act(() => root.render(<Reads />))
    await after(0)
    await act(async () => replies[0].reject(new Error('down')))
    act(() => root.render(<Reads of="second-market" />))
    await after(0)
    assert.equal(replies.length, 2)
    await after(10_000)
    assert.equal(replies.length, 2)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

// The market page and its numeric trade panel read one market, at different
// times. The newer read lands first.
test('keeps the newest read in the cache hooks of one key share, whichever lands last', async () => {
  const id = 'shared-market'
  const { replies, hook, Reads } = readsOfMarket(id, undefined, byRevision)
  const page = createRoot(document.createElement('div'))
  const panel = createRoot(document.createElement('div'))
  const later = createRoot(document.createElement('div'))
  try {
    act(() => page.render(<Reads />))
    await batch()
    act(() => panel.render(<Reads />))
    await batch()
    assert.equal(replies.length, 2)
    await act(async () => replies[1].resolve([{ id, count: 2, revision: 2 } as Market]))
    await act(async () => replies[0].resolve([{ id, count: 1, revision: 1 } as Market]))

    act(() => later.render(<Reads />))
    assert.deepEqual(hook.current![0], { id, count: 2, revision: 2 })
  } finally {
    act(() => [page, panel, later].forEach((root) => root.unmount()))
    await batch()
  }
})

const byRevision = (read: Market, held: Market) => (read.revision ?? -1) < (held.revision ?? -1)

test("doesn't take a read older than the one it holds, nor a cached one older than its own", async () => {
  const id = 'older-market'
  const { replies, hook, Reads } = readsOfMarket(id, undefined, byRevision)
  const first = createRoot(document.createElement('div'))
  const later = createRoot(document.createElement('div'))
  try {
    act(() => first.render(<Reads />))
    await batch()
    await act(async () => replies[0].resolve([{ id, count: 2, revision: 2 } as Market]))
    // A read asked for after it, answered from before it.
    act(() => hook.current![3]())
    await batch()
    await act(async () => replies[1].resolve([{ id, count: 1, revision: 1 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 2, revision: 2 })
    act(() => first.unmount())

    // A page whose own read of it is newer than the one cached.
    act(() => later.render(<Reads at={3} />))
    assert.deepEqual(hook.current![0], { id, count: 0, revision: 3 })
  } finally {
    act(() => later.unmount())
    await batch()
  }
})

test('takes a read that found nothing over one that found the market', async () => {
  const id = 'missing-market'
  const { replies, hook, Reads } = readsOfMarket(id, undefined, byRevision)
  const first = createRoot(document.createElement('div'))
  const later = createRoot(document.createElement('div'))
  try {
    act(() => first.render(<Reads />))
    await batch()
    await act(async () => replies[0].resolve([{ id, count: 1, revision: 1 } as Market]))
    act(() => hook.current![3]())
    await batch()
    await act(async () => replies[1].resolve([]))
    assert.equal(hook.current![0], undefined)
    act(() => first.unmount())
    act(() => later.render(<Reads at={0} />))
    assert.deepEqual(hook.current![0], { id, count: 0, revision: 0 })
  } finally {
    act(() => later.unmount())
    await batch()
  }
})

test("doesn't let a read asked for earlier bring back a market a later one didn't find", async () => {
  const id = 'gone-market'
  const { replies, hook, Reads } = readsOfMarket(id, undefined, byRevision)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads at={0} />))
    await batch()
    act(() => hook.current![3]())
    await batch()
    assert.equal(replies.length, 2)
    await act(async () => replies[1].resolve([]))
    await act(async () => replies[0].resolve([{ id, count: 1, revision: 1 } as Market]))
    assert.equal(hook.current![0], undefined)
  } finally {
    act(() => root.unmount())
    await batch()
  }
})

// Two reads out at once: separate batches can reach the server in another
// order than they were asked for.
async function twoReadsOut(id: string) {
  const reads = readsOfMarket(id, undefined, byRevision)
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<reads.Reads at={0} />))
  await batch()
  act(() => reads.hook.current![3]())
  await batch()
  assert.equal(reads.replies.length, 2)
  const [first, second] = reads.replies
  const finish = async () => {
    act(() => root.unmount())
    await batch()
  }
  return { hook: reads.hook, first, second, finish }
}

test('takes the newer of two reads out at once, whichever was asked for first', async () => {
  const id = 'overlapping-market'
  const { hook, first, second, finish } = await twoReadsOut(id)
  try {
    await act(async () => second.resolve([{ id, count: 4, revision: 4 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 4, revision: 4 })
    await act(async () => first.resolve([{ id, count: 5, revision: 5 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 5, revision: 5 })
  } finally {
    await finish()
  }
})

test('keeps the read asked for last of two at one revision', async () => {
  const id = 'tied-market'
  const { hook, first, second, finish } = await twoReadsOut(id)
  try {
    await act(async () => second.resolve([{ id, count: 2, revision: 4 } as Market]))
    await act(async () => first.resolve([{ id, count: 1, revision: 4 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 2, revision: 4 })
  } finally {
    await finish()
  }
})

test("doesn't let a read asked for earlier that found nothing erase one found since", async () => {
  const id = 'found-since-market'
  const { hook, first, second, finish } = await twoReadsOut(id)
  try {
    await act(async () => second.resolve([{ id, count: 2, revision: 2 } as Market]))
    await act(async () => first.resolve([]))
    assert.deepEqual(hook.current![0], { id, count: 2, revision: 2 })
  } finally {
    await finish()
  }
})

test("doesn't let a read that found nothing clear a market a read asked for after it found", async () => {
  const id = 'three-reads-market'
  const { replies, hook, Reads } = readsOfMarket(id, undefined, byRevision)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads at={0} />))
    await batch()
    for (let refresh = 0; refresh < 2; refresh++) {
      act(() => hook.current![3]())
      await batch()
    }
    assert.equal(replies.length, 3)
    const [first, second, third] = replies
    await act(async () => third.resolve([{ id, count: 4, revision: 4 } as Market]))
    // Newer, though asked for first: what the hook holds now came from it.
    await act(async () => first.resolve([{ id, count: 5, revision: 5 } as Market]))
    await act(async () => second.resolve([]))
    assert.deepEqual(hook.current![0], { id, count: 5, revision: 5 })
  } finally {
    act(() => root.unmount())
    await batch()
  }
})

// The other order: the read asked for last lands after the one asked for
// first, older than it, and isn't taken. It still found the market, so the
// read asked for between them, finding nothing, can't clear it.
test("doesn't let a read that found nothing clear a market a later read found older", async () => {
  const id = 'three-reads-older-last'
  const { replies, hook, Reads } = readsOfMarket(id, undefined, byRevision)
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads at={0} />))
    await batch()
    for (let refresh = 0; refresh < 2; refresh++) {
      act(() => hook.current![3]())
      await batch()
    }
    assert.equal(replies.length, 3)
    const [first, second, third] = replies
    await act(async () => first.resolve([{ id, count: 5, revision: 5 } as Market]))
    await act(async () => third.resolve([{ id, count: 4, revision: 4 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 5, revision: 5 })
    await act(async () => second.resolve([]))
    assert.deepEqual(hook.current![0], { id, count: 5, revision: 5 })
  } finally {
    act(() => root.unmount())
    await batch()
  }
})
