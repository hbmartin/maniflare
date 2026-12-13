import 'web/lib/util/test-dom'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import type { Filter } from 'web/components/search'
import { useSearchResults } from './use-search-results'

const initialMarkets = Array.from({ length: 45 }, (_, index) => ({
  id: 'market-' + index,
  createdTime: 1000 - index,
}))

test('refreshes the loaded window, queues one update and recovers from a failure', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let markets = initialMarkets
  const requests: URLSearchParams[] = []
  let finishResponse: (() => void) | undefined
  let hold = false
  let fail = false
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const params = new URL(input, window.location.origin).searchParams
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
  })
  t.mock.method(console, 'error', () => {})

  const tick = (ms: number) => t.mock.timers.tick(ms)
  const view = await mount('browse-refresh', tick)
  try {
    assert.equal(view.ids().length, 40)
    await view.click('more')
    assert.equal(requests.at(-1)?.get('beforeId'), 'market-39')
    assert.equal(view.ids().length, 45)

    hold = true
    await view.click('refresh')
    assert.equal(requests.at(-1)?.get('limit'), '45')
    assert.equal(requests.at(-1)?.get('beforeId'), null)
    await view.click('refresh')
    await view.click('refresh')
    assert.equal(requests.length, 3)
    markets = [{ id: 'new', createdTime: 2000 }, ...markets]
    await act(async () => finishResponse?.())
    assert.equal(requests.length, 4)
    assert.equal(view.ids()[0], 'new')
    assert.equal(view.ids().length, 45)

    fail = true
    await view.click('refresh')
    assert.equal(view.ids()[0], 'new')
    assert.equal(view.hasRefreshError(), true)
    fail = false
    await view.click('retry')
    assert.equal(view.hasRefreshError(), false)
    assert.equal(view.ids().length, 45)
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

test('a late refresh cannot replace results for a new filter', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let release: (() => void) | undefined
  let refreshSignal: AbortSignal | null | undefined
  let hold = false
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init?: RequestInit) => {
      const params = new URL(input, window.location.origin).searchParams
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
  const view = await mount('browse-filter', (ms) => t.mock.timers.tick(ms))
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

function Probe({ persistPrefix, f }: { persistPrefix: string; f: Filter }) {
  const result = useSearchResults({
    persistPrefix,
    searchParams: {
      q: '',
      s: 'newest',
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
      <output>
        {(result.contracts ?? []).map((market) => market.id).join(',')}
      </output>
      <button id="refresh" onClick={result.refreshBrowseResults}>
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

async function mount(persistPrefix: string, tick: (ms: number) => void) {
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = async (f: Filter) => {
    await act(async () =>
      root.render(<Probe persistPrefix={persistPrefix} f={f} />)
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
    hasRefreshError: () => !!container.querySelector('#retry'),
    click: (id: string) =>
      act(async () =>
        container.querySelector<HTMLButtonElement>('#' + id)?.click()
      ),
    close: () => act(() => root.unmount()),
  }
}
