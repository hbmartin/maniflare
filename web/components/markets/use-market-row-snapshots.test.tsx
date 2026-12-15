// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import type { BroadcastHandler } from 'common/api/websocket-client'
import { APIRealtimeClient } from 'common/api/websocket-client'
import type { BinaryContract, Contract, CPMMMultiContract } from 'common/contract'
import { ROW_TOPIC_BUDGET, useMarketRowSnapshots } from './use-market-row-snapshots'

function mockSocket() {
  const socket: { topics: string[][]; broadcast?: BroadcastHandler; acknowledge?: () => void } = {
    topics: [],
  }
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async (topics, onUpdate, onAck) => {
      socket.topics.push(topics)
      socket.broadcast = onUpdate
      socket.acknowledge = onAck
    }
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockResolvedValue(undefined)
  return socket
}

function mockSnapshots() {
  const pending: ((response: Response) => void)[] = []
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Promise((resolve) => pending.push(resolve)))
  const deliver = (rows: Partial<Contract>[], heldIds: string[] = []) =>
    pending.shift()?.(Response.json({ rows, heldIds }))
  return { fetch, deliver }
}

function renderRow(
  contracts: Contract[],
  persistKey: string,
  show: (market: Contract) => string = (market) => String((market as BinaryContract).prob)
) {
  const container = document.createElement('div')
  const root = createRoot(container)
  function Probe() {
    const { market, holding } = useMarketRowSnapshots(contracts, true, persistKey)(contracts[0])
    return (
      <p>
        {show(market)} {String(holding)}
      </p>
    )
  }
  return {
    container,
    mount: () => act(async () => root.render(<Probe />)),
    unmount: () => act(async () => root.unmount()),
  }
}

const binary = (id: string) =>
  ({ id, prob: 0.5, lastUpdatedTime: 0, mechanism: 'cpmm-1' }) as BinaryContract

const multi = (id: string, probs: number[]) =>
  ({
    id,
    lastUpdatedTime: 0,
    mechanism: 'cpmm-multi-1',
    answers: answers(probs),
  }) as CPMMMultiContract

const answers = (probs: number[]) => probs.map((prob, i) => ({ id: 'a' + i, prob }) as Answer)

const contractUpdate = (id: string, contract: Partial<Contract>) => ({
  type: 'broadcast' as const,
  topic: `contract/${id}`,
  data: { contract: { id, ...contract } },
})

test('refreshes a row after acknowledgment without overwriting a newer broadcast', async () => {
  const initial = binary('m1')
  const socket = mockSocket()
  const { fetch, deliver } = mockSnapshots()
  const row = renderRow([initial], 'newer-broadcast')

  try {
    await row.mount()
    expect(socket.topics).toEqual([['contract/m1']])
    expect(fetch).not.toHaveBeenCalled()
    await act(async () => socket.acknowledge?.())
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () =>
      socket.broadcast?.(contractUpdate('m1', { prob: 0.8, lastUpdatedTime: 2 }))
    )
    await act(async () => deliver([{ ...initial, prob: 0.6, lastUpdatedTime: 1 }], ['m1']))
    expect(row.container.textContent).toBe('0.8 true')

    await act(async () => socket.acknowledge?.())
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => deliver([{ ...initial, prob: 0.9, lastUpdatedTime: 3 }], ['m1']))
    expect(row.container.textContent).toBe('0.9 true')
  } finally {
    await row.unmount()
  }
})

test('does not replay a broadcast the snapshot already holds', async () => {
  const initial = binary('m1')
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const row = renderRow([initial], 'stale-broadcast')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    // Bet 1's broadcast arrives during the fetch, but the snapshot read came after bet 2.
    await act(async () =>
      socket.broadcast?.(contractUpdate('m1', { prob: 0.6, lastUpdatedTime: 1 }))
    )
    expect(row.container.textContent).toBe('0.6 false')
    await act(async () => deliver([{ ...initial, prob: 0.7, lastUpdatedTime: 2 }], ['m1']))
    expect(row.container.textContent).toBe('0.7 true')
  } finally {
    await row.unmount()
  }
})

test('skips answer updates from writes older than the snapshot and keeps newer ones', async () => {
  const initial = multi('m2', [0.5, 0.5])
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const row = renderRow([initial], 'stale-answers', (market) =>
    (market as CPMMMultiContract).answers.map((answer) => answer.prob).join(',')
  )
  const answersUpdate = (probs: number[]) => ({
    type: 'broadcast' as const,
    topic: 'contract/m2/updated-answers',
    data: { answers: answers(probs) },
  })
  const bet = async (probs: number[], lastUpdatedTime: number) => {
    await act(async () =>
      socket.broadcast?.(contractUpdate('m2', { lastUpdatedTime, answers: answers(probs) }))
    )
    await act(async () => socket.broadcast?.(answersUpdate(probs)))
  }

  try {
    await row.mount()
    expect(socket.topics).toEqual([
      ['contract/m2', 'contract/m2/new-answer', 'contract/m2/updated-answers'],
    ])
    await act(async () => socket.acknowledge?.())
    await bet([0.6, 0.4], 1)
    await act(async () =>
      deliver([{ ...initial, lastUpdatedTime: 2, answers: answers([0.7, 0.3]) }])
    )
    expect(row.container.textContent).toBe('0.7,0.3 false')

    await act(async () => socket.acknowledge?.())
    await bet([0.8, 0.2], 3)
    await bet([0.9, 0.1], 5)
    await act(async () =>
      deliver([{ ...initial, lastUpdatedTime: 4, answers: answers([0.85, 0.15]) }])
    )
    expect(row.container.textContent).toBe('0.9,0.1 false')
  } finally {
    await row.unmount()
  }
})

test('a remount shows the last live row and holding before any fetch', async () => {
  const initial = binary('m1')
  const socket = mockSocket()
  const { fetch, deliver } = mockSnapshots()
  const first = renderRow([initial], 'remount')

  await first.mount()
  await act(async () => socket.acknowledge?.())
  await act(async () => deliver([{ ...initial, prob: 0.6, lastUpdatedTime: 1 }], ['m1']))
  await act(async () =>
    socket.broadcast?.(contractUpdate('m1', { prob: 0.65, lastUpdatedTime: 2 }))
  )
  expect(first.container.textContent).toBe('0.65 true')
  await first.unmount()

  const second = renderRow([initial], 'remount')
  try {
    await second.mount()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(second.container.textContent).toBe('0.65 true')
  } finally {
    await second.unmount()
  }
})

test('follows the first rows only, up to the topic budget', async () => {
  const contracts = Array.from({ length: 300 }, (_, i) => multi('m' + (299 - i), [0.5, 0.5]))
  const socket = mockSocket()
  mockSnapshots()
  const row = renderRow(contracts, 'budget')

  try {
    await row.mount()
    const [topics] = socket.topics
    const fitting = Math.floor(ROW_TOPIC_BUDGET / 3)
    expect(topics).toHaveLength(fitting * 3)
    expect(new Set(topics.map((topic) => topic.split('/')[1]))).toEqual(
      new Set(contracts.slice(0, fitting).map((contract) => contract.id))
    )
  } finally {
    await row.unmount()
  }
})
