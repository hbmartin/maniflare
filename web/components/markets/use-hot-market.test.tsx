// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Contract } from 'common/contract'
import { DateContext } from 'web/lib/member-timezone'
import { MarketCard } from './market-card'
import { useHotMarket } from './use-hot-market'

vi.mock('web/hooks/use-users', () => ({ useDisplayUserById: () => undefined }))
// The avatars' badges read from the API: never answered here.
vi.mock('web/lib/api/api', () => ({ api: () => new Promise(() => {}) }))

const HOUR = 3_600_000

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const market = (id: string, volume24Hours: number, closeTime: number) =>
  ({
    id,
    slug: id,
    creatorUsername: 'alice',
    creatorName: 'Alice',
    question: `Will ${id} happen?`,
    outcomeType: 'BINARY',
    mechanism: 'cpmm-1',
    prob: 0.6,
    p: 0.5,
    pool: { YES: 100, NO: 100 },
    visibility: 'public',
    closeTime,
    volume24Hours,
    uniqueBettorCount: 2,
    isResolved: false,
  }) as unknown as Contract

test('Hot moves to the next market when the one wearing it closes, on a page left idle', async () => {
  const renderedAt = Date.now()
  // The busier market closes in an hour; the other trades on.
  const markets = [
    market('busy', 500, renderedAt + HOUR),
    market('steady', 200, renderedAt + 9 * HOUR),
  ]
  function List() {
    const hot = useHotMarket(markets, renderedAt)
    return markets.map((m) => (
      <MarketCard key={m.id} market={m} holding={false} hot={hot === m.id} />
    ))
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <DateContext.Provider
        value={{ timeZone: 'UTC', renderedAt, chosen: true, chooseTimezone: () => {} }}
      >
        <List />
      </DateContext.Provider>
    )
  )
  const hotCard = () =>
    [...host.querySelectorAll('[data-market-id]')]
      .filter((card) => card.textContent?.includes('🔥 Hot'))
      .map((card) => card.getAttribute('data-market-id'))
  expect(hotCard()).toEqual(['busy'])
  await act(() => vi.advanceTimersByTimeAsync(HOUR + 1000))
  expect(hotCard()).toEqual(['steady'])
  act(() => root.unmount())
})

test('Hot moves past a market that closed just as it was picked', async () => {
  const renderedAt = Date.now()
  // The busiest closes in an hour, the next a moment after: it closes
  // between being picked and its close being checked. The third trades on.
  const markets = [
    market('busy', 500, renderedAt + HOUR),
    market('brief', 300, renderedAt + HOUR + 1),
    market('steady', 200, renderedAt + 9 * HOUR),
  ]
  let slipped = false
  function List() {
    const hot = useHotMarket(markets, renderedAt)
    if (hot === 'brief' && !slipped) {
      slipped = true
      vi.setSystemTime(Date.now() + 2)
    }
    return markets.map((m) => (
      <MarketCard key={m.id} market={m} holding={false} hot={hot === m.id} />
    ))
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <DateContext.Provider
        value={{ timeZone: 'UTC', renderedAt, chosen: true, chooseTimezone: () => {} }}
      >
        <List />
      </DateContext.Provider>
    )
  )
  const hotCard = () =>
    [...host.querySelectorAll('[data-market-id]')]
      .filter((card) => card.textContent?.includes('🔥 Hot'))
      .map((card) => card.getAttribute('data-market-id'))
  expect(hotCard()).toEqual(['busy'])
  await act(() => vi.advanceTimersByTimeAsync(HOUR))
  expect(slipped).toBe(true)
  expect(hotCard()).toEqual(['steady'])
  act(() => root.unmount())
})
