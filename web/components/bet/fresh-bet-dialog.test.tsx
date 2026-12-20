// @vitest-environment happy-dom
import { act, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { BinaryContract } from 'common/contract'
import { TakeOtherSideContext } from 'web/components/club-style/take-other-side'
import { FreshBetDialog } from './fresh-bet-dialog'
import { TakeOtherSideProvider } from './take-other-side-provider'

// The market's read, as the test answers it.
const read = vi.hoisted(() => ({
  contract: undefined as BinaryContract | undefined,
  failed: false,
  retries: 0,
}))
vi.mock('web/hooks/use-contract', () => ({
  useLiveContractWithStatus: (initial: BinaryContract) => ({
    contract: read.contract ?? initial,
    hasLoaded: read.contract !== undefined,
    failed: read.failed,
    retry: () => read.retries++,
  }),
}))
// The dialog, showing the odds it quotes from.
vi.mock('./lazy-bet-dialog', () => ({
  LazyBetDialog: (props: { contract: BinaryContract }) => (
    <div role="dialog">quoting {props.contract.prob}</div>
  ),
  preloadBetDialogProps: {},
}))

const market = (prob: number) => ({ id: 'm', outcomeType: 'BINARY', prob }) as BinaryContract

function TakeIt() {
  const take = useContext(TakeOtherSideContext)
  return (
    <button type="button" onClick={() => take?.open('YES')}>
      Take the other side
    </button>
  )
}

test('a feed’s Take the other side quotes the market as it is now, not as the feed read it', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = () =>
    act(() =>
      root.render(
        <TakeOtherSideProvider contract={market(0.2)} dialog={FreshBetDialog}>
          <TakeIt />
        </TakeOtherSideProvider>
      )
    )
  render()
  act(() => host.querySelector('button')!.click())
  // Waiting for the read: no quote yet from the feed's 20%.
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.body.textContent).toContain('Loading…')
  // It fails, and can be tried again.
  read.failed = true
  render()
  act(() =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Try again'))!
      .click()
  )
  expect(read.retries).toBe(1)
  // It lands: the market is at 80% now.
  read.failed = false
  read.contract = market(0.8)
  render()
  expect(document.querySelector('[role="dialog"]')?.textContent).toBe('quoting 0.8')
  act(() => root.unmount())
  host.remove()
})
