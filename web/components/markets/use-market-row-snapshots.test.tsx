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
  const fail = () => pending.shift()?.(Response.json({ message: 'Unavailable' }, { status: 503 }))
  // The ids each snapshot request asked for, in order.
  const requested = () =>
    fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).ids as string[])
  return { fetch, deliver, fail, requested }
}

function renderRow(
  contracts: Contract[],
  persistKey: string,
  show: (market: Contract) => string = (market) => String((market as BinaryContract).prob),
  shownId = contracts[0].id
) {
  const container = document.createElement('div')
  const root = createRoot(container)
  function Probe({ list }: { list: Contract[] }) {
    const rowFor = useMarketRowSnapshots(list, true, persistKey)
    const shown = list.find((contract) => contract.id === shownId)
    if (!shown) return null
    const { market, holding } = rowFor(shown)
    return (
      <p>
        {show(market)} {String(holding)}
      </p>
    )
  }
  return {
    container,
    mount: (list = contracts) => act(async () => root.render(<Probe list={list} />)),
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

const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })

test('a broadcast during a snapshot goes on top of it, and the row is read again', async () => {
  fakeTimers()
  const initial = binary('m1')
  const others = [binary('m2'), binary('m3')]
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow([initial, ...others], 'during')

  try {
    await row.mount()
    expect(socket.topics).toEqual([['contract/m1', 'contract/m2', 'contract/m3']])
    expect(requested()).toEqual([])
    await act(async () => socket.acknowledge?.())
    // Bet 1's broadcast arrives during the fetch, but the snapshot read came after bet 2.
    await act(async () =>
      socket.broadcast?.(contractUpdate('m1', { prob: 0.6, lastUpdatedTime: 1 }))
    )
    await act(async () => deliver([{ ...initial, prob: 0.7, lastUpdatedTime: 2 }, ...others]))
    expect(row.container.textContent).toBe('0.6 false')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toEqual([['m1', 'm2', 'm3'], ['m1']])
    await act(async () => deliver([{ ...initial, prob: 0.7, lastUpdatedTime: 2 }], ['m1']))
    expect(row.container.textContent).toBe('0.7 true')
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(2)
  } finally {
    await row.unmount()
  }
})

test('reads a row again after a broadcast that arrives after its snapshot', async () => {
  fakeTimers()
  const initial = binary('m1')
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow([initial], 'late-broadcast')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver([{ ...initial, prob: 0.65, lastUpdatedTime: 2 }]))
    expect(row.container.textContent).toBe('0.65 false')
    // An earlier bet's broadcast, delivered after the snapshot that included it.
    await act(async () =>
      socket.broadcast?.(contractUpdate('m1', { prob: 0.55, lastUpdatedTime: 1 }))
    )
    expect(row.container.textContent).toBe('0.55 false')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toEqual([['m1'], ['m1']])
    await act(async () => deliver([{ ...initial, prob: 0.65, lastUpdatedTime: 2 }]))
    expect(row.container.textContent).toBe('0.65 false')
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(2)
  } finally {
    await row.unmount()
  }
})

test('keeps the fields of a snapshot that a broadcast during it leaves out', async () => {
  fakeTimers()
  const initial = { ...binary('m1'), question: 'Old title' }
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow(
    [initial],
    'partial-broadcast',
    (market) => `${market.question} ${(market as BinaryContract).prob}`
  )

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    // A bet's broadcast carries the odds, not the question.
    await act(async () => socket.broadcast?.(contractUpdate('m1', { prob: 0.7 })))
    await act(async () => deliver([{ ...initial, question: 'New title', prob: 0.6 }]))
    expect(row.container.textContent).toBe('New title 0.7 false')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toEqual([['m1'], ['m1']])
    await act(async () => deliver([{ ...initial, question: 'New title', prob: 0.7 }]))
    expect(row.container.textContent).toBe('New title 0.7 false')
  } finally {
    await row.unmount()
  }
})

test('reads a busy row again at most once a second', async () => {
  fakeTimers()
  const initial = binary('m1')
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow([initial], 'busy')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver([initial]))
    for (let i = 1; i <= 15; i++) {
      await act(async () => socket.broadcast?.(contractUpdate('m1', { prob: i / 100 })))
      await act(async () => deliver([{ ...initial, prob: i / 100 }]))
      await act(async () => vi.advanceTimersByTime(200))
    }
    // Three seconds of bets: one read for each second.
    expect(requested().length - 1).toBeLessThanOrEqual(3)
    expect(row.container.textContent).toBe('0.15 false')

    await act(async () => vi.advanceTimersByTime(1000))
    await act(async () => deliver([{ ...initial, prob: 0.15 }]))
    const settled = requested().length
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(settled)
  } finally {
    await row.unmount()
  }
})

test('asks again for a row whose snapshot failed', async () => {
  fakeTimers()
  const initial = { ...binary('m1'), question: 'Old title' }
  const renamed = { ...initial, question: 'New title', lastUpdatedTime: 1 }
  const socket = mockSocket()
  const { deliver, fail, requested } = mockSnapshots()
  const row = renderRow([initial], 'failed', (market) => market.question)

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver([initial], ['m1']))
    // The search reads the new title, but the row's snapshot fails.
    await row.mount([renamed])
    expect(requested()).toEqual([['m1'], ['m1']])
    await act(async () => fail())
    expect(row.container.textContent).toBe('Old title true')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toHaveLength(3)
    await act(async () => deliver([renamed], ['m1']))
    expect(row.container.textContent).toBe('New title true')
  } finally {
    await row.unmount()
  }
})

test('stops asking for a row after four failed snapshots, until the list changes', async () => {
  fakeTimers()
  const initial = binary('m1')
  const socket = mockSocket()
  const { deliver, fail, requested } = mockSnapshots()
  const row = renderRow([initial], 'failing')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => fail())
    for (const wait of [1000, 2000, 4000]) {
      await act(async () => vi.advanceTimersByTime(wait))
      await act(async () => fail())
    }
    expect(requested()).toHaveLength(4)
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(4)

    await row.mount([{ ...initial, lastUpdatedTime: 1 }])
    expect(requested()).toHaveLength(5)
    await act(async () => deliver([{ ...initial, prob: 0.6, lastUpdatedTime: 1 }], ['m1']))
    expect(row.container.textContent).toBe('0.6 true')
  } finally {
    await row.unmount()
  }
})

test('a changed list reads only the rows it added or changed', async () => {
  const contracts = [binary('m1'), binary('m2'), binary('m3')]
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow(contracts, 'changed-list')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver(contracts))
    expect(requested()).toEqual([['m1', 'm2', 'm3']])

    const changed = [contracts[0], { ...contracts[1], lastUpdatedTime: 1 }, contracts[2]]
    await row.mount(changed)
    expect(requested()).toEqual([['m1', 'm2', 'm3'], ['m2']])
  } finally {
    await row.unmount()
  }
})

test('keeps an answer reopened during a snapshot that was read before it', async () => {
  const resolvedAnswers = [
    { id: 'a0', prob: 1, resolution: 'YES' },
    { id: 'a1', prob: 0.5 },
  ] as Answer[]
  const initial = { ...multi('m2', []), answers: resolvedAnswers }
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const row = renderRow([initial], 'reopened-answer', (market) =>
    (market as CPMMMultiContract).answers.map((answer) => answer.resolution ?? 'open').join(',')
  )

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    // A bet from before the snapshot's read, then an unresolve after it.
    await act(async () =>
      socket.broadcast?.(contractUpdate('m2', { lastUpdatedTime: 1, answers: resolvedAnswers }))
    )
    await act(async () =>
      socket.broadcast?.({
        type: 'broadcast',
        topic: 'contract/m2/updated-answers',
        data: { answers: [{ id: 'a0', resolution: null }] },
      })
    )
    expect(row.container.textContent).toBe('open,open false')
    await act(async () => deliver([{ ...initial, lastUpdatedTime: 2 }]))
    expect(row.container.textContent).toBe('open,open false')
  } finally {
    await row.unmount()
  }
})

test('shows a resolution whose time is earlier than the search result', async () => {
  // Edited after it closed, then resolved: resolution sets the time back to the close.
  const initial = { ...binary('m3'), isResolved: false, lastUpdatedTime: 10 }
  const resolution = contractUpdate('m3', { isResolved: true, lastUpdatedTime: 5 })
  const show = (market: Contract) => (market.isResolved ? 'resolved' : 'open')
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const before = renderRow([initial], 'resolution', show)
  const during = renderRow([initial], 'resolution-during-snapshot', show)

  try {
    await before.mount()
    await act(async () => socket.broadcast?.(resolution))
    expect(before.container.textContent).toBe('resolved false')

    await during.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => socket.broadcast?.(resolution))
    await act(async () => deliver([initial]))
    expect(during.container.textContent).toBe('resolved false')
  } finally {
    await before.unmount()
    await during.unmount()
  }
})

test('snapshots rows added past the topic budget', async () => {
  const fitting = Math.floor(ROW_TOPIC_BUDGET / 3)
  const first = Array.from({ length: fitting }, (_, i) => multi('m' + i, [0.5, 0.5]))
  const more = [multi('x1', [0.5, 0.5]), multi('x2', [0.5, 0.5])]
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow([...first, ...more], 'past-budget', (market) => market.id, 'x1')

  try {
    await row.mount(first)
    await act(async () => socket.acknowledge?.())
    const firstBatches = requested().length
    for (let i = 0; i < firstBatches; i++) await act(async () => deliver([]))

    await row.mount([...first, ...more])
    expect(socket.topics).toHaveLength(1)
    expect(requested().slice(firstBatches)).toEqual([['x1', 'x2']])
    await act(async () => deliver(more, ['x1']))
    expect(row.container.textContent).toBe('x1 true')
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
