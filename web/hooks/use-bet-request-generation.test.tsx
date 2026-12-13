// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'

import { useUnfilledBetsAndBalanceByUserId } from 'client-common/hooks/use-bets'
import { APIRealtimeClient } from 'common/api/websocket-client'
import type { LimitBet } from 'common/bet'
import type { BroadcastHandler } from 'common/api/websocket-client'

test('a balance response from the previous maker list is ignored at commit', async () => {
  const handlers = new Map<string, BroadcastHandler>()
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async (topics: string[], handler: BroadcastHandler) => {
      topics.forEach((topic) => handlers.set(topic, handler))
    }
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(
    async () => {}
  )

  const first = { id: 'first', userId: 'maker-a', createdTime: 1 } as LimitBet
  const next = { id: 'next', userId: 'maker-b', createdTime: 2 } as LimitBet
  const pending = Promise.withResolvers<{ id: string; balance: number }[]>()
  let deliverFirst = () => {}
  const results: Record<string, number>[] = []
  const balanceRequests: string[][] = []
  function Trades() {
    const { unfilledBets, balanceByUserId } = useUnfilledBetsAndBalanceByUserId(
      'request-generation-market',
      async () => [first],
      ({ ids }) => {
        balanceRequests.push(ids)
        if (ids.includes('maker-b')) return pending.promise
        // Deliver at a controlled point between layout and passive effects.
        return {
          then: (
            receive: (balances: { id: string; balance: number }[]) => void
          ) => {
            deliverFirst = () => receive([{ id: 'maker-a', balance: 100 }])
          },
        } as Promise<{ id: string; balance: number }[]>
      },
      () => true
    )
    const maker = unfilledBets[0]?.userId
    useLayoutEffect(() => {
      if (maker === 'maker-b') deliverFirst()
      results.push(balanceByUserId)
    })
    return null
  }

  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Trades />))
    assert.deepEqual(balanceRequests, [['maker-a']])
    const topic = 'contract/request-generation-market/orders'
    const broadcast = handlers.get(topic)
    assert.ok(broadcast)
    act(() =>
      broadcast({
        type: 'broadcast',
        topic,
        data: { bets: [{ ...first, isCancelled: true }, next] },
      })
    )
    assert.deepEqual(balanceRequests, [['maker-a'], ['maker-b']])
    assert.ok(results.every((balances) => !('maker-a' in balances)))
    await act(async () => pending.resolve([{ id: 'maker-b', balance: 60 }]))
    assert.deepEqual(results.at(-1), { 'maker-b': 60 })
  } finally {
    act(() => root.unmount())
  }
})
