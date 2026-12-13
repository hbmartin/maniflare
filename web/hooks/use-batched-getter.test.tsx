// @vitest-environment happy-dom

import { test } from 'vitest'
import assert from 'node:assert/strict'
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'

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
    const callbacks = [...pendingCallbacks.entries()].find(([key]) =>
      key.includes(market)
    )?.[1]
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
