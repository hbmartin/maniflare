// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { MarketCardPage } from 'common/api/market-card'
import type { BroadcastHandler } from 'common/api/websocket-client'
import { APIRealtimeClient } from 'common/api/websocket-client'
import { useMarketCards } from './use-market-cards'

const page = (revision: number, holding = false): MarketCardPage => ({
  missingIds: [],
  cards: [
    {
      market: {
        id: 'm',
        slug: 'm',
        question: 'Rain?',
        creatorId: 'a',
        creatorUsername: 'a',
        creatorName: 'A',
        visibility: 'public',
        createdTime: 1,
        mechanism: 'cpmm-1',
        isResolved: false,
        revision,
        value: { kind: 'chance', probability: revision / 20, change: 0 },
        uniqueBettorCount: 1,
      },
      details: { id: 'm', seen: false, comments: 0, bettors: [] },
      holding,
    },
  ],
})

test('Home keeps the signed-in seed, treats frames as hints and recovers a missing acknowledgement', async () => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  })
  const target = document.createElement('div')
  const root = createRoot(target)
  let send: BroadcastHandler | undefined
  let acknowledge: (() => void) | undefined
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async (topics, handler, onAck) => {
      if (topics.includes('contract/m')) {
        send = handler
        acknowledge = onAck
      }
    }
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockResolvedValue(undefined)
  const read = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ ...page(12, true), memberId: 'reader' }))
  const initial = page(10)
  function Probe({ enabled }: { enabled: boolean }) {
    const result = useMarketCards({ memberId: 'reader', enabled, initial, beforeMove: () => {} })
    const card = result.cards?.[0]
    return (
      <p>
        {card?.market.revision} {String(card?.holding)}
      </p>
    )
  }
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  try {
    await act(async () => root.render(<Probe enabled />))
    expect(target.textContent).toBe('10 false')
    expect(read).not.toHaveBeenCalled()
    expect(send).toBeDefined()
    await tick(1800)
    expect(read).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(read.mock.calls[0][1]?.body))).toEqual({ mode: 'ids', ids: ['m'] })
    expect(target.textContent).toBe('12 true')
    send?.({
      type: 'broadcast',
      topic: 'contract/m',
      data: { revision: 11, contract: { id: 'm', revision: 11 } },
    })
    await tick(1100)
    expect(read).toHaveBeenCalledTimes(1)
    send?.({
      type: 'broadcast',
      topic: 'contract/m',
      data: { revision: 14, contract: { id: 'm', revision: 14 } },
    })
    expect(target.textContent).toBe('12 true')
    read.mockResolvedValueOnce(Response.json({ ...page(14), memberId: 'reader' }))
    await tick(1000)
    expect(target.textContent).toBe('14 false')
    // An authenticated read from a different session cannot seed this one.
    read.mockResolvedValueOnce(Response.json({ ...page(15, true), memberId: 'other' }))
    acknowledge?.()
    await tick(1000)
    expect(target.textContent).toBe(' undefined')
    await act(async () => root.render(<Probe enabled={false} />))
    await tick(65_000)
    expect(read).toHaveBeenCalledTimes(3)
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})
