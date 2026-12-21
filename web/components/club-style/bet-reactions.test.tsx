// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Bet } from 'common/bet'
import type { MarketContract } from 'common/contract'
import { BetReactions } from './bet-reactions'

// The server: reads answer or fail as the test says, and every write fails.
const server = vi.hoisted(() => ({ reads: 0, up: true }))
vi.mock('web/lib/api/api', () => ({
  api: async (path: string) => {
    if (path === 'react') throw new Error('offline')
    server.reads++
    if (!server.up) throw new Error('offline')
    return []
  },
}))
vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: 'me' }) }))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const bet = { id: 'b1', userId: 'ada', outcome: 'YES', amount: 10 } as Bet
const market = { id: 'm', outcomeType: 'BINARY' } as MarketContract
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

test('coming back to the tab keeps a failed check’s wait, for a bet two rows show', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <>
        <BetReactions bet={bet} contract={market} />
        <BetReactions bet={bet} contract={market} />
      </>
    )
  )
  await pass(50)
  expect(server.reads).toBe(1)
  // A reaction's write fails, and so does the check after it.
  server.up = false
  act(() => host.querySelector('button')!.click())
  await pass(50)
  expect(server.reads).toBe(2)
  // Away and back, well within the 2 s wait.
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  await pass(500)
  expect(server.reads).toBe(2)
  // The wait runs out, and it's checked once.
  server.up = true
  await pass(1600)
  expect(server.reads).toBe(3)
  // Back again much later: read again, once.
  await pass(60_000)
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  await pass(50)
  expect(server.reads).toBe(4)
  act(() => root.unmount())
})
