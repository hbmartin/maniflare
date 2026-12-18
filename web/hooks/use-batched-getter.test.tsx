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

// A hook reading a market, whose reads the test answers in the order it says
function readsOfMarket(id: string) {
  const replies: ((markets: Market[]) => void)[] = []
  const handlers = { markets: () => new Promise<Contract[]>((resolve) => replies.push(resolve)) }
  // What the hook heard live is kept through a read.
  const reconcile = (held: Market, read: Market) => ({ ...read, heard: held.heard })
  const hook: { current?: ReturnType<typeof useBatchedGetter<Market>> } = {}
  function Reads() {
    hook.current = useBatchedGetter<Market>(
      handlers,
      'markets',
      id,
      { id, count: 0 } as Market,
      true,
      undefined,
      reconcile
    )
    return null
  }
  return { replies, hook, Reads }
}
const batch = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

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
    await act(async () => replies[0]([{ id, count: 1 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 0 })
    await act(async () => replies[1]([{ id, count: 2 } as Market]))
    assert.deepEqual(hook.current![0], { id, count: 2, heard: undefined })
  } finally {
    act(() => root.unmount())
  }
})

test('reads again on refresh, reconciled with what it holds, and not with a read overtaken', async () => {
  const replies: ((markets: Market[]) => void)[] = []
  const handlers = { markets: () => new Promise<Contract[]>((resolve) => replies.push(resolve)) }
  // What the hook heard live is kept through a read.
  const reconcile = (held: Market, read: Market) => ({ ...read, heard: held.heard })
  const id = 'refreshed-market'
  let hook: ReturnType<typeof useBatchedGetter<Market>> | undefined
  function Reads() {
    hook = useBatchedGetter<Market>(
      handlers,
      'markets',
      id,
      { id, count: 0 } as Market,
      true,
      undefined,
      reconcile
    )
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Reads />))
    await batch()
    act(() => hook![1]((held) => ({ ...held, heard: 'live' })))
    act(() => hook![3]())
    await batch()
    assert.equal(replies.length, 2)

    await act(async () => replies[1]([{ id, count: 2 } as Market]))
    assert.deepEqual(hook![0], { id, count: 2, heard: 'live' })
    // The first read, overtaken, lands last.
    await act(async () => replies[0]([{ id, count: 1 } as Market]))
    assert.deepEqual(hook![0], { id, count: 2, heard: 'live' })
  } finally {
    act(() => root.unmount())
  }
})
