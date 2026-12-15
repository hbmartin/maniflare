// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import type { AnalyticsPeriod } from 'common/api/admin-types'
import { useAnalyticsReport } from './use-analytics-report'

afterEach(() => vi.restoreAllMocks())

function Probe(props: { period: AnalyticsPeriod; userId?: string }) {
  const { report, error, retry } = useAnalyticsReport(props.period, props.userId)
  return (
    <>
      <output>
        {error ? 'error' : !report ? 'loading' : report.available ? report.period : 'unavailable'}
      </output>
      <button onClick={retry}>Retry</button>
    </>
  )
}

/** Answers each request when told to, with the period and member it asked for. */
function holdRequests() {
  const pending: { url: URL; answer: (status?: number) => void }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input), window.location.origin)
    const status = await new Promise<number>((resolve) =>
      pending.push({ url, answer: (status = 200) => resolve(status) })
    )
    return status === 200
      ? Response.json({ available: true, period: url.searchParams.get('period') })
      : Response.json({ message: 'Unavailable' }, { status })
  })
  return pending
}

async function mount(props: { period: AnalyticsPeriod; userId?: string }) {
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = (next: typeof props) =>
    act(async () =>
      root.render(<Probe key={JSON.stringify([next.period, next.userId ?? null])} {...next} />)
    )
  await render(props)
  return {
    render,
    shown: () => container.querySelector('output')?.textContent,
    retry: () => act(async () => container.querySelector('button')?.click()),
    close: () => act(() => root.unmount()),
  }
}

test("shows only the report it asked for, never another member's or period's", async () => {
  const pending = holdRequests()
  const view = await mount({ period: 'day' })
  try {
    assert.equal(view.shown(), 'loading')
    await act(async () => pending[0].answer())
    assert.equal(view.shown(), 'day')

    await view.render({ period: 'week', userId: 'member' })
    assert.equal(view.shown(), 'loading')
    assert.equal(pending[1].url.searchParams.get('userId'), 'member')
    await act(async () => pending[1].answer())
    assert.equal(view.shown(), 'week')

    // A late answer for an earlier choice is dropped.
    await view.render({ period: 'month' })
    await view.render({ period: 'day' })
    await act(async () => pending[2].answer())
    assert.equal(view.shown(), 'loading')
    await act(async () => pending[3].answer())
    assert.equal(view.shown(), 'day')
  } finally {
    await view.close()
  }
})

test('reads afresh when the page opens again', async () => {
  const pending = holdRequests()
  const first = await mount({ period: 'day' })
  await act(async () => pending[0].answer())
  await first.close()
  const again = await mount({ period: 'day' })
  try {
    assert.equal(pending.length, 2)
    assert.equal(again.shown(), 'loading')
  } finally {
    await again.close()
  }
})

test('loads a new report when returning to a previous selection mid-flight', async () => {
  const pending = holdRequests()
  const day = { period: 'day' as const, userId: 'member' }
  const view = await mount(day)
  try {
    await act(async () => pending[0].answer())
    assert.equal(view.shown(), 'day')
    await view.render({ ...day, period: 'week' })
    await view.render(day)
    assert.equal(pending.length, 3)
    assert.equal(view.shown(), 'loading')
    await act(async () => pending[1].answer())
    assert.equal(view.shown(), 'loading')
    await act(async () => pending[2].answer())
    assert.equal(view.shown(), 'day')
  } finally {
    await view.close()
  }
})

test('says when the report failed, and retries', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const pending = holdRequests()
  const view = await mount({ period: 'day' })
  try {
    await act(async () => pending[0].answer(503))
    assert.equal(view.shown(), 'error')
    await view.retry()
    assert.equal(view.shown(), 'loading')
    await act(async () => pending[1].answer())
    assert.equal(view.shown(), 'day')
  } finally {
    await view.close()
  }
})
