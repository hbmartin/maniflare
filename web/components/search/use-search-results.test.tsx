// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import type { Filter, Sort } from 'web/components/search'
import { isLiveBrowseView, useSearchResults } from './use-search-results'

const initialMarkets = Array.from({ length: 45 }, (_, index) => ({
  id: 'market-' + index,
  createdTime: 1000 - index,
}))

test('refreshes the loaded window, queues one update and recovers from a failure', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let markets = initialMarkets
  const requests: URLSearchParams[] = []
  let finishResponse: (() => void) | undefined
  let hold = false
  let fail = false
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL) => {
      const params = new URL(String(input), window.location.origin).searchParams
      requests.push(params)
      const lastId = params.get('beforeId')
      const start = lastId
        ? markets.findIndex((market) => market.id === lastId) + 1
        : 0
      const rows = markets.slice(start, start + Number(params.get('limit')))
      if (hold) {
        hold = false
        await new Promise<void>((resolve) => (finishResponse = resolve))
      }
      return fail
        ? Response.json({ message: 'Database unavailable' }, { status: 503 })
        : Response.json(rows)
    }
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})

  const tick = (ms: number) => vi.advanceTimersByTime(ms)
  const view = await mount('browse-refresh', tick)
  try {
    assert.equal(view.ids().length, 40)
    await view.click('more')
    assert.equal(requests.at(-1)?.get('beforeId'), 'market-39')
    assert.equal(view.ids().length, 45)

    hold = true
    await view.click('refresh')
    // One more than was loaded, to see whether there are more.
    assert.equal(requests.at(-1)?.get('limit'), '46')
    assert.equal(requests.at(-1)?.get('beforeId'), null)
    await view.click('refresh')
    await view.click('refresh')
    assert.equal(requests.length, 3)
    markets = [{ id: 'new', createdTime: 2000 }, ...markets]
    await act(async () => finishResponse?.())
    // The queued refresh fills a page, so it pages on to the window's end.
    assert.equal(requests.length, 5)
    assert.equal(requests.at(-1)?.get('beforeId'), 'market-44')
    assert.equal(view.ids()[0], 'new')
    // The new market goes on top, and no loaded market drops off the end.
    assert.equal(view.ids().length, 46)
    assert.equal(view.ids().at(-1), 'market-44')
    assert.equal(view.shouldLoadMore(), false)

    fail = true
    await view.click('refresh')
    assert.equal(view.ids()[0], 'new')
    assert.equal(view.hasRefreshError(), true)
    fail = false
    await view.click('retry')
    assert.equal(view.hasRefreshError(), false)
    assert.equal(view.ids().length, 46)
  } finally {
    view.close()
  }

  markets = [{ id: 'returned', createdTime: 3000 }, ...markets]
  const returned = await mount('browse-refresh', tick)
  try {
    assert.equal(returned.ids()[0], 'new')
    await returned.click('refresh')
    assert.equal(returned.ids()[0], 'returned')
  } finally {
    returned.close()
  }
})

test('a refresh keeps the end of the list, and finds markets past it', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let markets = initialMarkets
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL) => {
      const params = new URL(String(input), window.location.origin).searchParams
      const lastId = params.get('beforeId')
      const start = lastId
        ? markets.findIndex((market) => market.id === lastId) + 1
        : 0
      return Response.json(
        markets.slice(start, start + Number(params.get('limit')))
      )
    }
  )

  const view = await mount('browse-end', (ms) => vi.advanceTimersByTime(ms))
  try {
    assert.equal(view.ids().length, 40)
    assert.equal(view.shouldLoadMore(), true)
    // A refresh of a full page finds the next market past it: still more.
    await view.click('refresh')
    assert.equal(view.ids().length, 40)
    assert.equal(view.shouldLoadMore(), true)

    await view.click('more')
    assert.equal(view.ids().length, 45)
    assert.equal(view.shouldLoadMore(), false)
    // At the end, a refresh that finds the same markets leaves it the end.
    await view.click('refresh')
    assert.equal(view.ids().length, 45)
    assert.equal(view.shouldLoadMore(), false)

    // A market made in the same millisecond as the last one, after it in
    // the server's order (by id), is past the window.
    markets = [...markets, { id: 'market-zz', createdTime: 956 }]
    await view.click('refresh')
    assert.equal(view.ids().at(-1), 'market-44')
    assert.equal(view.shouldLoadMore(), true)
  } finally {
    view.close()
  }
})

test('a refresh outside New starts again from the top', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const requests: URLSearchParams[] = []
  let round = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL) => {
      const params = new URL(String(input), window.location.origin).searchParams
      requests.push(params)
      round++
      return Response.json([{ id: 'random-' + round, createdTime: 1 }])
    }
  )
  const view = await mount(
    'browse-random',
    (ms) => vi.advanceTimersByTime(ms),
    {
      s: 'random',
    }
  )
  try {
    assert.deepEqual(view.ids(), ['random-1'])
    await view.click('refresh')
    assert.equal(requests.at(-1)?.get('limit'), '40')
    assert.deepEqual(view.ids(), ['random-2'])
  } finally {
    view.close()
  }
})

test('only New, without a term or the recent list, refreshes live', () => {
  const params = {
    q: '',
    s: 'newest' as Sort,
    f: 'open' as Filter,
    ct: 'ALL' as const,
    t: undefined,
    tf: '',
    gids: '',
    li: '',
    hb: '0' as const,
  }
  assert.equal(isLiveBrowseView(params), true)
  assert.equal(isLiveBrowseView({ ...params, tf: 'economics' }), true)
  for (const s of ['random', 'score', 'freshness-score', '24-hour-vol'])
    assert.equal(isLiveBrowseView({ ...params, s: s as Sort }), false)
  assert.equal(isLiveBrowseView({ ...params, q: 'rain' }), false)
  assert.equal(isLiveBrowseView({ ...params, tf: 'recent' }), false)
})

test('a late refresh cannot replace results for a new filter', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let release: (() => void) | undefined
  let refreshSignal: AbortSignal | null | undefined
  let hold = false
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const params = new URL(String(input), window.location.origin).searchParams
      if (hold) {
        hold = false
        refreshSignal = init?.signal
        await new Promise<void>((resolve) => (release = resolve))
        return Response.json([{ id: 'late', createdTime: 1 }])
      }
      const id = params.get('filter') === 'resolved' ? 'resolved' : 'old'
      return Response.json([{ id, createdTime: 1 }])
    }
  )
  const view = await mount('browse-filter', (ms) => vi.advanceTimersByTime(ms))
  try {
    assert.deepEqual(view.ids(), ['old'])
    hold = true
    await view.click('refresh')
    await view.render('resolved')
    assert.equal(refreshSignal?.aborted, true)
    assert.deepEqual(view.ids(), ['resolved'])
    await act(async () => release?.())
    assert.deepEqual(view.ids(), ['resolved'])
  } finally {
    view.close()
  }
})

test('a refresh says whether it started, which it does not in a hidden tab', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let requests = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    requests++
    return Response.json(initialMarkets.slice(0, 5))
  })
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)

  const view = await mount('browse-refresh-hidden', (ms) =>
    vi.advanceTimersByTime(ms)
  )
  try {
    assert.equal(requests, 1)
    await view.click('refresh')
    assert.equal(view.refreshStarted(), 'false')
    assert.equal(requests, 1)

    hidden.mockReturnValue(false)
    await view.click('refresh')
    assert.equal(view.refreshStarted(), 'true')
    assert.equal(requests, 2)
  } finally {
    await view.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

function Probe({
  persistPrefix,
  f,
  s,
}: {
  persistPrefix: string
  f: Filter
  s: Sort
}) {
  const result = useSearchResults({
    persistPrefix,
    searchParams: {
      q: '',
      s,
      f,
      ct: 'ALL',
      t: undefined,
      tf: '',
      gids: '',
      li: '',
      hb: '0',
    },
    isReady: true,
    includeUsersAndTopics: false,
  })
  return (
    <>
      <output data-more={String(result.shouldLoadMore)}>
        {(result.contracts ?? []).map((market) => market.id).join(',')}
      </output>
      <button
        id="refresh"
        onClick={(event) => {
          event.currentTarget.dataset.started = String(
            result.refreshBrowseResults()
          )
        }}
      >
        Refresh
      </button>
      <button id="more" onClick={result.loadMoreContracts}>
        More
      </button>
      {result.refreshError && (
        <button id="retry" onClick={result.retrySearch}>
          Retry
        </button>
      )}
    </>
  )
}

async function mount(
  persistPrefix: string,
  tick: (ms: number) => void,
  options: { s?: Sort } = {}
) {
  const { s = 'newest' } = options
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = async (f: Filter) => {
    await act(async () =>
      root.render(<Probe persistPrefix={persistPrefix} f={f} s={s} />)
    )
    await act(async () => tick(50))
  }
  await render('all')
  return {
    render,
    ids: () =>
      (container.querySelector('output')?.textContent || '')
        .split(',')
        .filter(Boolean),
    refreshStarted: () =>
      container.querySelector<HTMLButtonElement>('#refresh')?.dataset.started,
    hasRefreshError: () => !!container.querySelector('#retry'),
    shouldLoadMore: () =>
      container.querySelector('output')?.dataset.more === 'true',
    click: (id: string) =>
      act(async () =>
        container.querySelector<HTMLButtonElement>('#' + id)?.click()
      ),
    close: () => act(() => root.unmount()),
  }
}
