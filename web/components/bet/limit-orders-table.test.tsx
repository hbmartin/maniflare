// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { APIRealtimeClient } from 'common/api/websocket-client'
import type { User } from 'common/user'

test('the real table moves orders out of Open at their exact deadlines', async () => {
  // Next loads SVG imports in the app. Give Node a placeholder for those icons.
  const svgLoader = require.extensions['.svg']
  require.extensions['.svg'] = (module) => {
    module.exports = () => null
  }
  let LimitOrdersTable: typeof import('./limit-orders-table').LimitOrdersTable
  try {
    ;({ LimitOrdersTable } = await import('./limit-orders-table'))
  } finally {
    if (svgLoader) require.extensions['.svg'] = svgLoader
    else delete require.extensions['.svg']
  }

  const start = 1_000_000
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout'],
    now: start,
  })
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async () => {}
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(
    async () => {}
  )
  const user = { id: 'deadline-user' } as User
  const contract = {
    creatorUsername: 'creator',
    mechanism: 'cpmm-1',
    outcomeType: 'BINARY',
    prob: 0.5,
    token: 'MANA',
  }
  const expiringMarket = {
    ...contract,
    id: 'expiry',
    slug: 'expiry',
    question: 'Order expires',
  }
  const closingMarket = {
    ...contract,
    id: 'close',
    slug: 'close',
    question: 'Market closes',
    closeTime: start + 1000,
  }
  const order = {
    createdTime: start,
    userId: user.id,
    fills: [],
    orderAmount: 20,
    limitProb: 0.4,
    outcome: 'YES',
  }
  const expiringOrder = {
    ...order,
    id: 'e',
    contractId: 'expiry',
    expiresAt: start + 500,
  }
  const closingOrder = { ...order, id: 'c', contractId: 'close' }
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input) => {
    const expired =
      new URL(String(input), window.location.origin).searchParams.get(
        'includeExpired'
      ) === 'true'
    const data = expired
      ? { bets: [expiringOrder], contracts: [expiringMarket] }
      : {
          bets: [expiringOrder, closingOrder],
          contracts: [expiringMarket, closingMarket],
        }
    return Response.json(data)
  }
  const container = document.createElement('div')
  const root = createRoot(container)
  const renderTable = (includeExpired: boolean) =>
    act(async () =>
      root.render(
        <LimitOrdersTable
          query={undefined}
          user={user}
          isYourBets
          includeExpired={includeExpired}
          includeFilled={false}
          includeCancelled={false}
          filter="open"
        />
      )
    )
  try {
    await renderTable(false)
    assert.match(container.textContent ?? '', /Order expires/)
    assert.match(container.textContent ?? '', /Market closes/)
    act(() => vi.advanceTimersByTime(500))
    assert.doesNotMatch(container.textContent ?? '', /Order expires/)
    assert.match(container.textContent ?? '', /Market closes/)
    act(() => vi.advanceTimersByTime(500))
    assert.doesNotMatch(container.textContent ?? '', /Market closes/)

    await renderTable(true)
    assert.match(container.textContent ?? '', /Order expires/)
    assert.match(container.textContent ?? '', /Expired/)
  } finally {
    act(() => root.unmount())
    globalThis.fetch = realFetch
  }
})
