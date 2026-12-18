// @vitest-environment happy-dom

import { test } from 'vitest'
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
function readsOfMarket(id: string) {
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
  const options = { startRead }
  const hook: { current?: ReturnType<typeof useBatchedGetter<Market>> } = {}
  function Reads() {
    hook.current = useBatchedGetter<Market>(
      handlers,
      'markets',
      id,
      { id, count: 0 } as Market,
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
