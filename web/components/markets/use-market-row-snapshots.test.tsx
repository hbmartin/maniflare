// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { BroadcastHandler } from 'common/api/websocket-client'
import { APIRealtimeClient } from 'common/api/websocket-client'
import type { BinaryContract } from 'common/contract'
import { useMarketRowSnapshots } from './use-market-row-snapshots'

test('refreshes a row after acknowledgment without overwriting a newer broadcast', async () => {
  const initial = { id: 'm1', prob: 0.5, lastUpdatedTime: 0, mechanism: 'cpmm-1' } as BinaryContract
  let broadcast: BroadcastHandler | undefined
  let acknowledge: (() => void) | undefined
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async (topics, onUpdate, onAck) => {
      expect(topics).toEqual(['contract/m1'])
      broadcast = onUpdate
      acknowledge = onAck
    }
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockResolvedValue(undefined)
  const pending: ((response: Response) => void)[] = []
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Promise((resolve) => pending.push(resolve)))
  const container = document.createElement('div')
  const root = createRoot(container)
  function Probe() {
    const { market, holding } = useMarketRowSnapshots([initial], true)(initial)
    return (
      <p>
        {(market as BinaryContract).prob} {String(holding)}
      </p>
    )
  }
  const deliver = (prob: number, lastUpdatedTime: number) =>
    pending.shift()?.(
      Response.json({ rows: [{ ...initial, prob, lastUpdatedTime }], heldIds: ['m1'] })
    )

  try {
    await act(async () => root.render(<Probe />))
    expect(fetch).not.toHaveBeenCalled()
    await act(async () => acknowledge?.())
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () =>
      broadcast?.({
        type: 'broadcast',
        topic: 'contract/m1',
        data: { contract: { id: 'm1', prob: 0.8, lastUpdatedTime: 2 } },
      })
    )
    await act(async () => deliver(0.6, 1))
    expect(container.textContent).toBe('0.8 true')

    await act(async () => acknowledge?.())
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => deliver(0.9, 3))
    expect(container.textContent).toBe('0.9 true')
  } finally {
    await act(async () => root.unmount())
  }
})
