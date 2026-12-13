import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { onTestFinished, test, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import type { User } from 'common/user'

// Next loads SVG imports as React components in the browser.
async function loadDailyProfit() {
  const extensions = createRequire(import.meta.url).extensions
  const original = extensions['.svg']
  extensions['.svg'] = (module) => {
    module.exports = () => null
  }
  const { DailyProfit } = await import('./daily-profit').finally(() => {
    if (original) extensions['.svg'] = original
    else delete extensions['.svg']
  })
  return DailyProfit
}

const busy = () =>
  Response.json(
    { message: 'Daily Profit is busy.', details: { busy: true } },
    { status: 503 }
  )
// What Cloudflare sends when an isolate runs out of memory (error 1102).
const outOfMemory = () =>
  new Response('<html>Worker exceeded resource limits</html>', {
    status: 503,
    headers: { 'Content-Type': 'text/html' },
  })
const profit = (balance: number) =>
  Response.json({
    manaMetrics: [],
    contracts: [],
    manaProfit: 0,
    manaInvestmentValue: 50,
    balance,
  })

// Renders the widget for `userId`, answering its requests from `responses`.
async function setUp(userId: string, responses: Response[]) {
  const DailyProfit = await loadDailyProfit()
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'], now: 1_000_000 })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const requests: number[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    requests.push(Date.now())
    const response = responses.shift()
    assert.ok(response, 'an unexpected Daily Profit request')
    return response
  })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  // Lets a response land and the widget update.
  const settle = () =>
    act(() => new Promise((resolve) => setImmediate(resolve)))
  const render = async (balance: number) => {
    await act(async () =>
      root.render(
        <DailyProfit user={{ id: userId, balance } as User} isCurrentUser />
      )
    )
    await settle()
  }
  const wait = async (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
    await settle()
  }
  return { host, requests, render, wait }
}

test('retries a busy server in a moment, even after the balance changes', async () => {
  const { host, requests, render, wait } = await setUp('busy-user', [
    busy(),
    profit(101),
  ])
  await render(100)
  assert.equal(requests.length, 1)

  // A filled order changes the balance while the retry is pending.
  await render(101)
  await wait(4_999)
  assert.equal(requests.length, 1)
  await wait(1)
  assert.equal(requests.length, 2)
  assert.match(host.textContent ?? '', /151/)
})

test('waits the full minute after a 503 that is not the busy answer', async () => {
  const { host, requests, render, wait } = await setUp('oom-user', [
    outOfMemory(),
    profit(100),
  ])
  await render(100)
  assert.equal(requests.length, 1)

  await wait(5_000)
  assert.equal(requests.length, 1)
  assert.match(host.textContent ?? '', /---/)
  await wait(55_000)
  assert.equal(requests.length, 2)
  assert.match(host.textContent ?? '', /150/)
})
