// @vitest-environment happy-dom
import { act, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'

import type { BinaryContract } from 'common/contract'
import { TakeOtherSideContext } from 'web/components/club-style/take-other-side'
import { FreshBetDialog } from './fresh-bet-dialog'
import { TakeOtherSideFeed, TakeOtherSideFeedMarket } from './take-other-side-feed'

// Each market's read, as the test answers it.
const read = vi.hoisted(() => ({
  contracts: {} as Record<string, BinaryContract | undefined>,
  failed: false,
  retries: 0,
}))
vi.mock('web/hooks/use-contract', () => ({
  useLiveContractWithStatus: (initial: BinaryContract) => ({
    contract: read.contracts[initial.id] ?? initial,
    hasLoaded: read.contracts[initial.id] !== undefined,
    failed: read.failed,
    retry: () => read.retries++,
  }),
}))
// The dialog, showing the odds it quotes from.
vi.mock('./lazy-bet-dialog', () => ({
  LazyBetDialog: (props: { contract: BinaryContract; setOpen: (open: boolean) => void }) => (
    <div role="dialog">
      quoting {props.contract.id} at {props.contract.prob}
      <button type="button" onClick={() => props.setOpen(false)}>
        Close
      </button>
      {/* As BetDialog does once a bet is placed. */}
      <button type="button" onClick={() => setTimeout(() => props.setOpen(false), 500)}>
        Bet
      </button>
    </div>
  ),
  preloadBetDialogProps: {},
}))

const market = (id: string, prob: number) => ({ id, outcomeType: 'BINARY', prob }) as BinaryContract

function TakeIt(props: { id: string }) {
  const take = useContext(TakeOtherSideContext)
  return (
    <button type="button" onClick={() => take?.open('YES')}>
      Take the other side on {props.id}
    </button>
  )
}

// A feed with a trade on each of the markets given, as the feed read them.
function feed(markets: BinaryContract[]) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = () =>
    act(() =>
      root.render(
        <TakeOtherSideFeed dialog={FreshBetDialog}>
          {markets.map((m) => (
            <TakeOtherSideFeedMarket key={m.id} contract={m}>
              <TakeIt id={m.id} />
            </TakeOtherSideFeedMarket>
          ))}
        </TakeOtherSideFeed>
      )
    )
  render()
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  const click = (text: string) =>
    act(() =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!.click()
    )
  const tickets = () => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.textContent)
  return { render, click, tickets }
}

test('a feed’s Take the other side quotes the market as it is now, not as the feed read it', () => {
  Object.assign(read, { contracts: {}, failed: false, retries: 0 })
  const { render, click, tickets } = feed([market('m', 0.2)])
  click('Take the other side on m')
  // Waiting for the read: no quote yet from the feed's 20%.
  expect(tickets()).toEqual([])
  expect(document.body.textContent).toContain('Loading…')
  // It fails, and can be tried again.
  read.failed = true
  render()
  click('Try again')
  expect(read.retries).toBe(1)
  // It lands: the market is at 80% now.
  read.failed = false
  read.contracts.m = market('m', 0.8)
  render()
  expect(tickets()).toEqual(['quoting m at 0.8CloseBet'])
})

test('a newer click, or closing the ticket, drops a ticket still waiting for its market', () => {
  Object.assign(read, { contracts: {}, failed: false, retries: 0 })
  const { render, click, tickets } = feed([market('a', 0.2), market('b', 0.3)])
  click('Take the other side on a')
  click('Take the other side on b')
  // B's market lands first, then A's.
  read.contracts.b = market('b', 0.4)
  render()
  read.contracts.a = market('a', 0.5)
  render()
  expect(tickets()).toEqual(['quoting b at 0.4CloseBet'])
  click('Close')
  expect(tickets()).toEqual([])
  expect(document.body.textContent).not.toContain('Loading…')
})

test('a ticket closing itself after its bet leaves a newer one open', () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const contracts = { a: market('a', 0.5) } as typeof read.contracts
  Object.assign(read, { contracts, failed: false, retries: 0 })
  const { render, click, tickets } = feed([market('a', 0.2), market('b', 0.3)])
  click('Take the other side on a')
  click('Bet')
  // Closed by hand first, and B's ticket opened, still reading its market.
  click('Close')
  click('Take the other side on b')
  act(() => vi.advanceTimersByTime(500))
  expect(document.body.textContent).toContain('Loading…')
  contracts.b = market('b', 0.4)
  render()
  expect(tickets()).toEqual(['quoting b at 0.4CloseBet'])
  // On its own bet, B's closes itself.
  click('Bet')
  act(() => vi.advanceTimersByTime(500))
  expect(tickets()).toEqual([])
})
