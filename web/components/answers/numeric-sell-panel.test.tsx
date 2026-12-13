// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { APIRealtimeClient } from 'common/api/websocket-client'
import type { Bet, LimitBet } from 'common/bet'
import type { CPMMNumericContract } from 'common/contract'
import { noFees } from 'common/fees'
import { getNewContract } from 'common/new-contract'

// Next loads these SVG imports as React components in the browser.
async function loadPanel() {
  const extensions = createRequire(import.meta.url).extensions
  const original = extensions['.svg']
  extensions['.svg'] = (module) => {
    module.exports = () => null
  }
  const { NumericSellPanel } = await import('./numeric-sell-panel').finally(
    () => {
      if (original) extensions['.svg'] = original
      else delete extensions['.svg']
    }
  )
  return NumericSellPanel
}

function numericMarket() {
  const market = getNewContract({
    id: 'numeric-sale-preview',
    slug: 'numeric-sale-preview',
    creator: { id: 'creator', username: 'creator', name: 'Creator' },
    question: 'What is the value?',
    outcomeType: 'NUMBER',
    min: 0,
    max: 3,
    answers: ['0-1', '1-2', '2-3'],
    ante: 1000,
    token: 'MANA',
    visibility: 'public',
  } as Parameters<typeof getNewContract>[0]) as CPMMNumericContract
  const answers = market.answers.map((answer, i) => {
    const prob = [0.5, 0.3, 0.2][i]
    const poolYes = 100 * Math.sqrt((1 - prob) / prob)
    return { ...answer, prob, poolYes, poolNo: 10000 / poolYes, p: 0.5 }
  })
  return { ...market, answers, collectedFees: noFees }
}

// YES holdings in the market's answers, in order.
const holdings = (contract: CPMMNumericContract, shares: number[]) =>
  shares.map(
    (s, i) =>
      ({
        id: `holding-${i}`,
        answerId: contract.answers[i].id,
        outcome: 'YES',
        shares: s,
        amount: s / 3,
      } as Bet)
  )

const sellButton = (host: HTMLElement) =>
  [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('Sell ')
  )

test('the numeric sell preview recovers when the selected range can be priced', async () => {
  const NumericSellPanel = await loadPanel()
  const contract = numericMarket()
  const { answers } = contract
  const userBets = holdings(contract, [10, 200])
  const order = (
    i: number,
    userId: string,
    outcome: 'YES' | 'NO',
    limitProb: number
  ) =>
    ({
      id: `order-${i}-${outcome}`,
      answerId: answers[i].id,
      userId,
      contractId: contract.id,
      outcome,
      limitProb,
      createdTime: 0,
      orderAmount: 500,
      amount: 0,
      shares: 0,
      probBefore: answers[i].prob,
      probAfter: answers[i].prob,
      fees: noFees,
      isRedemption: false,
      isFilled: false,
      isCancelled: false,
      fills: [],
    } satisfies LimitBet)
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async () => {}
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(
    async () => {}
  )
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input), window.location.href).pathname
      if (pathname.endsWith('/bets'))
        return Response.json([
          order(1, 'bidder', 'YES', 0.29),
          order(2, 'bidder', 'YES', 0.19),
          order(2, 'asker', 'NO', 0.21),
        ])
      if (pathname.endsWith('/users/by-id/balance'))
        return Response.json([
          { id: 'bidder', balance: 10 },
          { id: 'asker', balance: 1000 },
        ])
      throw new Error(`Unexpected API request: ${pathname}`)
    }
  )
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const sell = () => sellButton(host)
  try {
    await act(async () =>
      root.render(
        <NumericSellPanel
          contract={contract}
          contractMetrics={[]}
          userBets={userBets}
          cancel={() => {}}
        />
      )
    )
    assert.match(host.textContent ?? '', /current odds/)
    assert.equal(sell()?.disabled, true)
    assert.ok(
      host.querySelector('button[aria-label="Close probability distribution"]')
    )
    const upper = host.querySelectorAll<HTMLElement>('[role="slider"]')[1]
    assert.ok(upper)
    act(() => {
      upper.focus()
      upper.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
      )
    })
    assert.match(sell()?.textContent ?? '', /between 0 and 1/)
    assert.equal(sell()?.disabled, true)
    await act(() => new Promise((resolve) => setTimeout(resolve, 325)))
    assert.doesNotMatch(host.textContent ?? '', /current odds/)
    assert.equal(sell()?.disabled, false)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test.each([
  { behavior: 'excludes an answer holding rounding dust', status: 200 },
  { behavior: 'dismisses a stale quote', status: 409 },
])('the numeric sell panel $behavior', async ({ status }) => {
  const NumericSellPanel = await loadPanel()
  const contract = numericMarket()
  const [low, , high] = contract.answers
  // The middle bucket holds what an earlier sale left behind.
  const userBets = holdings(contract, [10, 1e-13, 200])
  const submitted: unknown[] = []
  const cancel = vi.fn()
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async () => {}
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(
    async () => {}
  )
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathname = new URL(String(input), window.location.href).pathname
      if (pathname.endsWith('/bets')) return Response.json([])
      if (pathname.endsWith('/users/by-id/balance')) return Response.json([])
      if (pathname.endsWith('/multi-sell')) {
        submitted.push(JSON.parse(String(init?.body)))
        if (status === 409)
          return Response.json(
            { message: 'Your positions changed.' },
            { status }
          )
        return Response.json([])
      }
      throw new Error(`Unexpected API request: ${pathname}`)
    }
  )
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <NumericSellPanel
          contract={contract}
          contractMetrics={[]}
          userBets={userBets}
          cancel={cancel}
        />
      )
    )
    const sell = sellButton(host)
    assert.match(sell?.textContent ?? '', /between 0 and 3/)
    assert.equal(sell?.disabled, false)
    await act(async () => sell?.click())
    assert.deepEqual(submitted, [
      {
        contractId: contract.id,
        answerIds: [low.id, high.id],
        requireAllAnswers: true,
      },
    ])
    assert.equal(cancel.mock.calls.length, status === 409 ? 1 : 0)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
