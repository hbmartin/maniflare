// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi, type MockInstance } from 'vitest'

import type { Answer } from 'common/answer'
import { toMarketRowData } from 'common/api/market-row'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import type { BroadcastHandler } from 'common/api/websocket-client'
import { APIRealtimeClient } from 'common/api/websocket-client'
import { getDisplayProbability } from 'common/calculate'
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
  const deliver = (contracts: Contract[], heldIds: string[] = []) =>
    pending.shift()?.(Response.json({ rows: contracts.map(toMarketRowData), heldIds }))
  const fail = () => pending.shift()?.(Response.json({ message: 'Unavailable' }, { status: 503 }))
  // The ids each snapshot request asked for, in order.
  const requested = () =>
    fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).ids as string[])
  return { fetch, deliver, fail, requested }
}

function renderRow(
  contracts: Contract[],
  persistKey: string,
  show: (market: Contract) => string = showProbability,
  shownIds: string | string[] = contracts[0].id
) {
  const container = document.createElement('div')
  const root = createRoot(container)
  const ids = new Set(typeof shownIds === 'string' ? [shownIds] : shownIds)
  function Probe({ list }: { list: Contract[] }) {
    const rowFor = useMarketRowSnapshots(list, true, persistKey)
    return list
      .filter(({ id }) => ids.has(id))
      .map((contract) => {
        const { market, holding } = rowFor(contract)
        return (
          <p key={contract.id} data-id={contract.id}>
            {show(market)} {String(holding)}
          </p>
        )
      })
  }
  return {
    container,
    mount: (list = contracts) => act(async () => root.render(<Probe list={list} />)),
    unmount: () => act(async () => root.unmount()),
  }
}

const poolAt = (probability: number): Pick<BinaryContract, 'pool'> => {
  const no = Math.round(probability * 100)
  return { pool: { YES: 100 - no, NO: no } }
}

const binary = (id: string) =>
  ({
    id,
    ...poolAt(0.5),
    p: 0.5,
    prob: 0.5,
    lastUpdatedTime: 0,
    mechanism: 'cpmm-1',
    outcomeType: 'BINARY',
  }) as BinaryContract

const showProbability = (market: Contract) =>
  String(getDisplayProbability(market as BinaryContract))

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

const fakeTimers = () =>
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
// Sends the hide event of a `hidden` already returning true, then shows the page,
// in one batch: React never renders the page as hidden.
const showAgain = (hidden: MockInstance<() => boolean>) =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
  })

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
      socket.broadcast?.(contractUpdate('m1', { ...poolAt(0.6), lastUpdatedTime: 1 }))
    )
    await act(async () => deliver([{ ...initial, ...poolAt(0.7), lastUpdatedTime: 2 }, ...others]))
    expect(row.container.textContent).toBe('0.6 false')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toEqual([['m1', 'm2', 'm3'], ['m1']])
    await act(async () => deliver([{ ...initial, ...poolAt(0.7), lastUpdatedTime: 2 }], ['m1']))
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
    await act(async () => deliver([{ ...initial, ...poolAt(0.65), lastUpdatedTime: 2 }]))
    expect(row.container.textContent).toBe('0.65 false')
    // An earlier bet's broadcast, delivered after the snapshot that included it.
    await act(async () =>
      socket.broadcast?.(contractUpdate('m1', { ...poolAt(0.55), lastUpdatedTime: 1 }))
    )
    expect(row.container.textContent).toBe('0.55 false')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toEqual([['m1'], ['m1']])
    await act(async () => deliver([{ ...initial, ...poolAt(0.65), lastUpdatedTime: 2 }]))
    expect(row.container.textContent).toBe('0.65 false')
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(2)
  } finally {
    await row.unmount()
  }
})

test('keeps a cover an edit changed once the row is read again', async () => {
  fakeTimers()
  const initial = { ...binary('m1'), coverEmoji: '🎲' } as Contract
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const cover = (market: Contract) => market.coverEmoji ?? 'none'
  const row = renderRow([initial], 'cover-edit', cover)

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver([initial]))
    // The creator picks a cake; the row is read again after it settles.
    await act(async () =>
      socket.broadcast?.(contractUpdate('m1', { coverEmoji: '🎂', lastUpdatedTime: 1 }))
    )
    expect(row.container.textContent).toBe('🎂 false')
    await act(async () => vi.advanceTimersByTime(1000))
    await act(async () => deliver([{ ...initial, coverEmoji: '🎂', lastUpdatedTime: 1 }]))
    expect(row.container.textContent).toBe('🎂 false')
  } finally {
    await row.unmount()
  }
})

// Each write in the write coordinator sends the market's revision: one a
// snapshot already includes drops out, during the snapshot or after it.
test("drops a broadcast of a write the row's snapshot already includes", async () => {
  fakeTimers()
  const initial = binary('m1')
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const row = renderRow([initial], 'revision')
  const tradeAt = (probability: number, revision: number) => ({
    ...contractUpdate('m1', { ...poolAt(probability), lastUpdatedTime: revision }),
    data: { contract: { id: 'm1', ...poolAt(probability), lastUpdatedTime: revision }, revision },
  })

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => socket.broadcast?.(tradeAt(0.55, 1)))
    await act(async () =>
      deliver([{ ...initial, ...poolAt(0.65), lastUpdatedTime: 2, revision: 2 } as Contract])
    )
    expect(row.container.textContent).toBe('0.65 false')
    await act(async () => socket.broadcast?.(tradeAt(0.55, 1)))
    expect(row.container.textContent).toBe('0.65 false')
    await act(async () => socket.broadcast?.(tradeAt(0.75, 3)))
    expect(row.container.textContent).toBe('0.75 false')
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
    (market) => `${market.question} ${showProbability(market)}`
  )

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    // A bet's broadcast carries the odds, not the question.
    await act(async () => socket.broadcast?.(contractUpdate('m1', poolAt(0.7))))
    await act(async () => deliver([{ ...initial, question: 'New title', ...poolAt(0.6) }]))
    expect(row.container.textContent).toBe('New title 0.7 false')

    await act(async () => vi.advanceTimersByTime(1000))
    expect(requested()).toEqual([['m1'], ['m1']])
    await act(async () => deliver([{ ...initial, question: 'New title', ...poolAt(0.7) }]))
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
      const pool = poolAt(i / 100)
      await act(async () => socket.broadcast?.(contractUpdate('m1', pool)))
      await act(async () => deliver([{ ...initial, ...pool }]))
      await advance(200)
      expect(requested()).toHaveLength(1 + Math.floor(i / 5))
    }
    expect(row.container.textContent).toBe('0.15 false')

    await act(async () => vi.advanceTimersByTime(1000))
    await act(async () => deliver([{ ...initial, ...poolAt(0.15) }]))
    const settled = requested().length
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(settled)
  } finally {
    await row.unmount()
  }
})

test('batches eligible rows while spacing automatic rounds a second apart', async () => {
  fakeTimers()
  const markets = Array.from({ length: MARKET_LIST_PAGE_SIZE + 2 }, (_, i) => binary('m' + i))
  const firstBatch = markets.slice(0, MARKET_LIST_PAGE_SIZE)
  const [extra, later] = markets.slice(MARKET_LIST_PAGE_SIZE)
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow(markets, 'batched-settle')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => {
      deliver(firstBatch)
      deliver([extra, later])
      for (const { id } of [...firstBatch, extra]) {
        socket.broadcast?.(contractUpdate(id, poolAt(0.6)))
      }
    })
    await advance(200)
    await act(async () => socket.broadcast?.(contractUpdate(later.id, poolAt(0.6))))
    await advance(799)
    expect(requested()).toHaveLength(2)
    await advance(1)
    expect(requested().slice(2)).toEqual([firstBatch.map(({ id }) => id), [extra.id]])
    await act(async () => {
      deliver(firstBatch)
      deliver([extra])
    })
    await advance(999)
    expect(requested()).toHaveLength(4)
    await advance(1)
    expect(requested().at(-1)).toEqual([later.id])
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
  const other = binary('m2')
  const socket = mockSocket()
  const { deliver, fail, requested } = mockSnapshots()
  const row = renderRow([initial, other], 'failing')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => fail())
    for (const [index, wait] of [1000, 2000, 4000].entries()) {
      await advance(wait - 1)
      expect(requested()).toHaveLength(index + 1)
      await advance(1)
      expect(requested()).toHaveLength(index + 2)
      await act(async () => fail())
    }
    expect(requested()).toHaveLength(4)
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(requested()).toHaveLength(4)

    await row.mount([initial, { ...other, lastUpdatedTime: 1 }])
    expect(requested()).toHaveLength(5)
    expect(requested()[4]).toContain(initial.id)
    await act(async () => deliver([{ ...initial, ...poolAt(0.6), lastUpdatedTime: 1 }], ['m1']))
    expect(row.container.textContent).toBe('0.6 true')
  } finally {
    await row.unmount()
  }
})

test('another row settling or changing leaves a failing row on its own deadline', async () => {
  fakeTimers()
  const [a, b] = [binary('m1'), binary('m2')]
  const socket = mockSocket()
  const { deliver, fail, requested } = mockSnapshots()
  const row = renderRow([a, b], 'independent-retries')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver([a, b]))
    await act(async () => socket.broadcast?.(contractUpdate(a.id, poolAt(0.6))))
    for (const wait of [1000, 1000]) {
      await advance(wait)
      expect(requested().at(-1)).toEqual([a.id])
      await act(async () => fail())
    }

    await act(async () => socket.broadcast?.(contractUpdate(b.id, poolAt(0.7))))
    await advance(1000)
    expect(requested().at(-1)).toEqual([b.id])
    await act(async () => deliver([b]))

    const renamed = { ...b, question: 'New title' }
    await row.mount([a, renamed])
    expect(requested()).toEqual([[a.id, b.id], [a.id], [a.id], [b.id], [b.id]])
    await act(async () => deliver([renamed]))
    await advance(999)
    expect(requested()).toHaveLength(5)
    await advance(1)
    expect(requested().at(-1)).toEqual([a.id])
  } finally {
    await row.unmount()
  }
})

test.each(['reconnect', 'tab return'])(
  '%s gives exhausted rows a fresh retry window',
  async (event) => {
    fakeTimers()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const market = binary('m1')
    const socket = mockSocket()
    const { deliver, fail, requested } = mockSnapshots()
    const row = renderRow([market], `recovery-${event}`)
    const setHidden = (value: boolean) =>
      act(async () => {
        hidden.mockReturnValue(value)
        document.dispatchEvent(new Event('visibilitychange'))
      })

    try {
      await row.mount()
      await act(async () => socket.acknowledge?.())
      await act(async () => fail())
      for (const wait of [1000, 2000, 4000]) {
        await advance(wait)
        await act(async () => fail())
      }
      expect(requested()).toHaveLength(4)

      if (event === 'reconnect') {
        await act(async () => socket.acknowledge?.())
      } else {
        await setHidden(true)
        await advance(60_000)
        expect(requested()).toHaveLength(4)
        await setHidden(false)
      }
      expect(requested()).toHaveLength(5)
      await act(async () => fail())
      await advance(999)
      expect(requested()).toHaveLength(5)
      await advance(1)
      expect(requested()).toHaveLength(6)
      await act(async () => deliver([{ ...market, ...poolAt(0.6) }], [market.id]))
      expect(row.container.textContent).toBe('0.6 true')
    } finally {
      await row.unmount()
    }
  }
)

test('hiding the tab aborts its snapshot and discards the response', async () => {
  fakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const market = binary('m1')
  const socket = mockSocket()
  const { deliver, fetch, requested } = mockSnapshots()
  const row = renderRow([market], 'hide-during-snapshot')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => {
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await act(async () => deliver([{ ...market, ...poolAt(0.6) }], [market.id]))
    await advance(60_000)
    expect(requested()).toHaveLength(1)
    expect(row.container.textContent).toBe('0.5 false')
  } finally {
    await row.unmount()
  }
})

test('a fallback that fires while the page is hidden leaves later reads to run', async () => {
  fakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const [a, b] = [binary('m1'), binary('m2')]
  mockSocket()
  const { requested } = mockSnapshots()
  const row = renderRow([a, b], 'fallback-while-hidden')

  try {
    await row.mount()
    // The socket never answers, as on a network that blocks websockets, and the
    // page hides and comes back without rendering as hidden.
    hidden.mockReturnValue(true)
    await advance(800)
    hidden.mockReturnValue(false)
    expect(requested()).toEqual([])

    await row.mount([a, { ...b, question: 'New title' }])
    expect(requested()).toEqual([[a.id, b.id]])
  } finally {
    await row.unmount()
  }
})

test('an acknowledgment while the page is hidden leaves the fallback to read', async () => {
  fakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const [a, b] = [binary('m1'), binary('m2')]
  const socket = mockSocket()
  const { requested } = mockSnapshots()
  const row = renderRow([a, b], 'acknowledged-while-hidden')

  try {
    await row.mount()
    // The page hides and comes back without rendering as hidden.
    hidden.mockReturnValue(true)
    await act(async () => socket.acknowledge?.())
    hidden.mockReturnValue(false)
    await advance(799)
    expect(requested()).toEqual([])
    await advance(1)
    expect(requested()).toEqual([[a.id, b.id]])
  } finally {
    await row.unmount()
  }
})

test('showing the page again reads every row, even if it never rendered as hidden', async () => {
  fakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const [a, b] = [binary('m1'), binary('m2')]
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow([a, b], 'shown-again')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    hidden.mockReturnValue(true)
    await act(async () => deliver([{ ...a, ...poolAt(0.6) }, b], [a.id]))
    expect(row.container.textContent).toBe('0.5 false')

    await showAgain(hidden)
    expect(requested()).toEqual([
      [a.id, b.id],
      [a.id, b.id],
    ])
    await act(async () => socket.broadcast?.(contractUpdate(a.id, poolAt(0.7))))
    await act(async () => deliver([{ ...a, ...poolAt(0.6) }, b], [a.id]))
    expect(row.container.textContent).toBe('0.7 true')
    await advance(1000)
    expect(requested().at(-1)).toEqual([a.id])
    await act(async () => deliver([{ ...a, ...poolAt(0.7) }], [a.id]))
    expect(row.container.textContent).toBe('0.7 true')
  } finally {
    await row.unmount()
  }
})

test('setting the system clock back leaves settle and retry deadlines in place', async () => {
  fakeTimers()
  const initial = binary('m1')
  const socket = mockSocket()
  const { deliver, fail, requested } = mockSnapshots()
  const row = renderRow([initial], 'clock-back')
  const setClockBack = () => vi.setSystemTime(Date.now() - 60 * 60_000)

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver([initial]))
    await act(async () => socket.broadcast?.(contractUpdate('m1', poolAt(0.6))))
    setClockBack()
    await advance(1000)
    expect(requested()).toHaveLength(2)

    await act(async () => fail())
    setClockBack()
    await advance(1000)
    expect(requested()).toHaveLength(3)
    await act(async () => deliver([{ ...initial, ...poolAt(0.6) }]))
    expect(row.container.textContent).toBe('0.6 false')
  } finally {
    await row.unmount()
  }
})

test('a changed list reads only changed rows, including fields with the same time', async () => {
  const contracts = [binary('m1'), binary('m2'), binary('m3')]
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow(contracts, 'changed-list', (market) => market.creatorName ?? 'Old creator')

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    await act(async () => deliver(contracts))
    expect(requested()).toEqual([['m1', 'm2', 'm3']])

    const changed = [
      { ...contracts[0], creatorName: 'New creator' },
      { ...contracts[1], lastUpdatedTime: 1 },
      contracts[2],
    ]
    await row.mount(changed)
    expect(requested()).toEqual([
      ['m1', 'm2', 'm3'],
      ['m1', 'm2'],
    ])
    await act(async () => deliver(changed.slice(0, 2)))
    expect(row.container.textContent).toBe('New creator false')

    await row.mount([...changed].reverse())
    expect(requested()).toHaveLength(2)
    expect(socket.topics).toHaveLength(1)
  } finally {
    await row.unmount()
  }
})

test('an older snapshot leaves a changed search row queued and applies the other rows', async () => {
  fakeTimers()
  const first = { ...binary('m1'), question: 'Old title' }
  const other = { ...binary('m2'), question: 'Other market' }
  const updated = { ...first, question: 'New title', lastUpdatedTime: 1 }
  mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow([first, other], 'changed-during-snapshot', (market) => market.question, [
    first.id,
    other.id,
  ])

  try {
    await row.mount()
    await advance(800)
    expect(requested()).toEqual([[first.id, other.id]])
    await row.mount([updated, other])
    await act(async () => deliver([first, other], [first.id, other.id]))

    expect(row.container.querySelector('[data-id="m1"]')?.textContent).toBe('New title false')
    expect(row.container.querySelector('[data-id="m2"]')?.textContent).toBe('Other market true')
    expect(requested()).toEqual([[first.id, other.id], [first.id]])
    await act(async () => deliver([updated], [first.id]))
    expect(row.container.querySelector('[data-id="m1"]')?.textContent).toBe('New title true')
  } finally {
    await row.unmount()
  }
})

test('a row re-added past the topic budget gets a new snapshot', async () => {
  const live = Array.from({ length: Math.floor(ROW_TOPIC_BUDGET / 3) + 1 }, (_, i) =>
    multi('m' + i, [0.5, 0.5])
  )
  const market = { ...binary('extra'), question: 'Search title' }
  const contracts = [...live, market]
  const socket = mockSocket()
  const { deliver, requested } = mockSnapshots()
  const row = renderRow(contracts, 'readded', (market) => market.question, market.id)

  try {
    await row.mount()
    await act(async () => socket.acknowledge?.())
    const initialBatches = requested()
    await row.mount(live)
    await row.mount(contracts)
    expect(socket.topics).toHaveLength(1)

    for (const ids of initialBatches) {
      await act(async () =>
        deliver(ids.includes(market.id) ? [{ ...market, question: 'Old snapshot' }] : [], [
          market.id,
        ])
      )
    }
    expect(row.container.textContent).toBe('Search title false')
    expect(requested().slice(initialBatches.length)).toEqual([[market.id]])
    await act(async () => deliver([market], [market.id]))
    expect(row.container.textContent).toBe('Search title true')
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

// Search pairs a market's revision with the stored copy of its answers,
// which can be older: the row takes an answer's broadcast at that revision,
// until a snapshot reads the answers from their table.
test("applies an answer's broadcast to a search row until a snapshot reads its answers", async () => {
  const initial = { ...multi('m3', [0.5]), revision: 5 } as CPMMMultiContract
  const socket = mockSocket()
  const { deliver } = mockSnapshots()
  const row = renderRow([initial], 'answers-revision', (market) =>
    (market as CPMMMultiContract).answers.map((answer) => answer.prob).join(',')
  )
  const answerAt = (prob: number, revision: number) => ({
    type: 'broadcast' as const,
    topic: 'contract/m3/updated-answers',
    data: { answers: [{ id: 'a0', prob }], revision },
  })

  try {
    await row.mount()
    await act(async () => socket.broadcast?.(answerAt(0.7, 5)))
    expect(row.container.textContent).toBe('0.7 false')
    await act(async () => socket.acknowledge?.())
    await act(async () =>
      deliver([{ ...initial, answers: answers([0.8]), answersRevision: 6, revision: 6 }])
    )
    expect(row.container.textContent).toBe('0.8 false')
    await act(async () => socket.broadcast?.(answerAt(0.75, 6)))
    expect(row.container.textContent).toBe('0.8 false')
  } finally {
    await row.unmount()
  }
})

// The stored copy search shows says which revision it was read at: a
// delayed trade from before it doesn't undo it, one from after a stale copy
// still applies. No snapshot lands to repair the row.
test("takes an answer's broadcast over a search row's copy only if it's newer than the copy", async () => {
  const current = {
    ...multi('m4', [0.8]),
    revision: 6,
    answersCopyRevision: 6,
  } as CPMMMultiContract
  const stale = { ...multi('m5', [0.5]), revision: 6, answersCopyRevision: 4 } as CPMMMultiContract
  const socket = mockSocket()
  mockSnapshots()
  const row = renderRow(
    [current, stale],
    'answers-copy-revision',
    (market) => (market as CPMMMultiContract).answers.map((answer) => answer.prob).join(','),
    ['m4', 'm5']
  )
  const tradeAt = (id: string, prob: number, revision: number) => ({
    type: 'broadcast' as const,
    topic: `contract/${id}/updated-answers`,
    data: { answers: [{ id: 'a0', prob }], revision },
  })

  try {
    await row.mount()
    await act(async () => socket.broadcast?.(tradeAt('m4', 0.7, 5)))
    await act(async () => socket.broadcast?.(tradeAt('m5', 0.7, 5)))
    expect(row.container.textContent).toBe('0.8 false0.7 false')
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
  await act(async () => deliver([{ ...initial, ...poolAt(0.6), lastUpdatedTime: 1 }], ['m1']))
  await act(async () =>
    socket.broadcast?.(contractUpdate('m1', { ...poolAt(0.65), lastUpdatedTime: 2 }))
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
  const row = renderRow(contracts, 'budget', (market) => market.id)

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
