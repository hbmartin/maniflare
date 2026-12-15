// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { followedTopicsBasis } from 'common/api/market-search-types'
import { APIRealtimeClient } from 'common/api/websocket-client'
import type { Filter, SearchType, Sort } from 'web/components/search/search-filters'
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
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const params = new URL(String(input), window.location.origin).searchParams
    requests.push(params)
    const lastId = params.get('beforeId')
    const start = lastId ? markets.findIndex((market) => market.id === lastId) + 1 : 0
    const rows = markets.slice(start, start + Number(params.get('limit')))
    if (hold) {
      hold = false
      await new Promise<void>((resolve) => (finishResponse = resolve))
    }
    return fail
      ? Response.json({ message: 'Database unavailable' }, { status: 503 })
      : Response.json(rows)
  })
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
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const params = new URL(String(input), window.location.origin).searchParams
    const lastId = params.get('beforeId')
    const start = lastId ? markets.findIndex((market) => market.id === lastId) + 1 : 0
    return Response.json(markets.slice(start, start + Number(params.get('limit'))))
  })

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
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const params = new URL(String(input), window.location.origin).searchParams
    requests.push(params)
    round++
    return Response.json([{ id: 'random-' + round, createdTime: 1 }])
  })
  const view = await mount('browse-random', (ms) => vi.advanceTimersByTime(ms), {
    s: 'random',
  })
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
  assert.equal(isLiveBrowseView({ ...params, tf: 'followed' }), false)
})

test('default Followed topics stay where the reader is, without live refreshes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  const subscribe = vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockResolvedValue(undefined)
  let requests = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('get-my-group-roles')) {
      return Response.json([{ groupId: 'topic' }])
    }
    requests++
    return followedPage(initialMarkets.slice(0, 40), ['topic'])
  })
  const view = await mount('browse-followed-untimed', (ms) => vi.advanceTimersByTime(ms), {
    tf: 'followed',
    memberId: 'member',
    enableLiveRefresh: true,
  })
  try {
    assert.equal(requests, 1)
    await act(async () => vi.advanceTimersByTime(3 * 60_000))
    assert.equal(requests, 1)
    assert.equal(
      subscribe.mock.calls.some(([topics]) => topics.includes('global/new-contract')),
      false
    )
  } finally {
    await view.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

test('ranked Followed commits with its Topics and keeps results on an unchanged return', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  const membershipResponses: (() => void)[] = []
  let searches = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('get-my-group-roles')) {
      await new Promise<void>((resolve) => membershipResponses.push(resolve))
      return Response.json([{ groupId: 'topic', role: 'member' }])
    }
    searches++
    return followedPage([{ id: 'market', createdTime: 1 }], ['topic'])
  })

  const view = await mount('browse-followed-basis', (ms) => vi.advanceTimersByTime(ms), {
    memberId: 'member',
    s: 'score',
    tf: 'followed',
  })
  try {
    // The first page brings the Topics it was read from: no second read.
    assert.equal(membershipResponses.length, 0)
    assert.equal(searches, 1)
    assert.deepEqual(view.ids(), ['market'])

    await act(async () => setVisible(false))
    assert.equal(membershipResponses.length, 0)
    await act(async () => setVisible(true))
    assert.equal(membershipResponses.length, 1)
    await act(async () => membershipResponses[0]())
    assert.equal(searches, 1)
    assert.deepEqual(view.ids(), ['market'])
    assert.equal(view.hasRefreshError(), false)
  } finally {
    await view.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

test('Followed topics refresh on return when the Topics changed as the first page was read', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  // The member swapped Topics just after the search read them: the page and
  // its Topics are the old ones, and every later membership read is new.
  let searchTopic = 'old'
  let searches = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('get-my-group-roles')) return Response.json([{ groupId: 'new' }])
    searches++
    const page = followedPage([{ id: searchTopic + '-market', createdTime: 1 }], [searchTopic])
    searchTopic = 'new'
    return page
  })

  const view = await mount('browse-followed-swap-mid-read', (ms) => vi.advanceTimersByTime(ms), {
    memberId: 'member',
    s: 'score',
    tf: 'followed',
  })
  try {
    assert.deepEqual(view.ids(), ['old-market'])
    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.equal(searches, 2)
    assert.deepEqual(view.ids(), ['new-market'])

    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.equal(searches, 2)
  } finally {
    await view.close()
  }
})

test('a followed membership change stays pending across a failed refresh and remount', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  let groupId = 'initial'
  let fail = false
  let listRequests = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('get-my-group-roles')) return Response.json([{ groupId }])
    listRequests++
    return fail
      ? Response.json({ message: 'Unavailable' }, { status: 503 })
      : followedPage([{ id: groupId, createdTime: 1 }], [groupId])
  })
  const show = () =>
    mount('browse-followed-retry', (ms) => vi.advanceTimersByTime(ms), {
      memberId: 'member',
      tf: 'followed',
      s: 'score',
    })

  const page = await show()
  try {
    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.equal(listRequests, 1)
    await act(async () => setVisible(false))
    groupId = 'replacement'
    fail = true
    await act(async () => setVisible(true))
    assert.equal(page.hasRefreshError(), true)
    assert.deepEqual(page.ids(), ['initial'])
  } finally {
    await page.close()
  }

  fail = false
  const back = await show()
  try {
    assert.deepEqual(back.ids(), ['replacement'])
    assert.equal(listRequests, 3)
  } finally {
    await back.close()
  }
})

test('Followed topics keep their list when a return check fails, and clear it once one succeeds', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  let rolesFail = true
  let listRequests = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('get-my-group-roles')) {
      return rolesFail
        ? Response.json({ message: 'Unavailable' }, { status: 503 })
        : Response.json([{ groupId: 'topic' }])
    }
    listRequests++
    return followedPage([{ id: 'market-' + listRequests, createdTime: 1 }], ['topic'])
  })

  const view = await mount('browse-followed-roles-fail', (ms) => vi.advanceTimersByTime(ms), {
    memberId: 'member',
    tf: 'followed',
    s: 'score',
  })
  try {
    assert.deepEqual(view.ids(), ['market-1'])
    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.deepEqual(view.ids(), ['market-1'])
    assert.equal(view.hasRefreshError(), true)

    // The Topics are what the list was read from: nothing to reload.
    rolesFail = false
    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.equal(listRequests, 1)
    assert.deepEqual(view.ids(), ['market-1'])
    assert.equal(view.hasRefreshError(), false)
  } finally {
    await view.close()
  }
})

test('Followed topics read their first page and its Topics in one request', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const urls: URL[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    urls.push(new URL(String(input), window.location.origin))
    return followedPage([{ id: 'followed', createdTime: 1 }], ['topic'])
  })

  const view = await mount('browse-followed-one-request', (ms) => vi.advanceTimersByTime(ms), {
    memberId: 'member',
    tf: 'followed',
    s: 'score',
  })
  try {
    assert.deepEqual(
      urls.map((url) => url.pathname),
      ['/api/search-followed-markets']
    )
    const params = urls[0].searchParams
    assert.equal(params.get('limit'), '40')
    assert.equal(params.get('offset'), '0')
    assert.equal(params.has('topicSlug'), false)
    assert.equal(params.has('gids'), false)
    assert.deepEqual(view.ids(), ['followed'])
  } finally {
    await view.close()
  }
})

test('Following reads what it follows with its first page', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  let fingerprint = 'first'
  const requests: URLSearchParams[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const params = new URL(String(input), window.location.origin).searchParams
    requests.push(params)
    return Response.json({
      contracts: params.get('limit') === '0' ? [] : [{ id: fingerprint, createdTime: 1 }],
      totalCount: 1,
      ...(params.get('includeFollowFingerprint') === 'true' && { followFingerprint: fingerprint }),
    })
  })
  const sent = () =>
    requests.map((params) =>
      [params.get('limit'), params.get('offset'), params.get('includeFollowFingerprint')].join()
    )

  const view = await mount('browse-following-fingerprint', (ms) => vi.advanceTimersByTime(ms), {
    memberId: 'member',
    t: 'Following',
  })
  try {
    assert.deepEqual(sent(), ['40,0,true'])
    assert.deepEqual(view.ids(), ['first'])

    // An unchanged check keeps the list.
    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.deepEqual(sent(), ['40,0,true', '0,,true'])

    fingerprint = 'second'
    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.deepEqual(sent(), ['40,0,true', '0,,true', '0,,true', '40,0,true'])
    assert.deepEqual(view.ids(), ['second'])
  } finally {
    await view.close()
  }
})

test('Following keeps its second page when an unchanged return check runs', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  const follows = initialMarkets.slice(0, 41)
  const requests: URLSearchParams[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const params = new URL(String(input), window.location.origin).searchParams
    requests.push(params)
    const offset = Number(params.get('offset') ?? 0)
    return Response.json({
      contracts: follows.slice(offset, offset + Number(params.get('limit'))),
      totalCount: follows.length,
      ...(params.get('includeFollowFingerprint') === 'true' && { followFingerprint: 'same' }),
    })
  })
  const sent = () =>
    requests.map((params) =>
      [params.get('limit'), params.get('offset'), params.get('includeFollowFingerprint')].join()
    )

  const view = await mount('browse-following-pages', (ms) => vi.advanceTimersByTime(ms), {
    memberId: 'member',
    t: 'Following',
  })
  try {
    assert.equal(view.ids().length, 40)
    assert.equal(view.shouldLoadMore(), true)
    await view.click('more')
    // Only the first page carries the fingerprint.
    assert.deepEqual(sent(), ['40,0,true', '40,40,'])
    assert.equal(view.ids().length, 41)
    assert.equal(view.shouldLoadMore(), false)

    await act(async () => setVisible(false))
    await act(async () => setVisible(true))
    assert.deepEqual(sent(), ['40,0,true', '40,40,', '0,,true'])
    assert.equal(view.ids().length, 41)
  } finally {
    await view.close()
  }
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

test('a refresh says whether it was accepted, which it is not in a hidden tab', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let requests = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    requests++
    return Response.json(initialMarkets.slice(0, 5))
  })
  const setVisible = mockVisibility(false)

  const view = await mount('browse-refresh-hidden', (ms) => vi.advanceTimersByTime(ms))
  try {
    assert.equal(requests, 1)
    await view.click('refresh')
    assert.equal(view.refreshAccepted(), 'false')
    assert.equal(requests, 1)

    await act(async () => setVisible(true))
    assert.equal(requests, 1)
    await view.click('refresh')
    assert.equal(view.refreshAccepted(), 'true')
    assert.equal(requests, 2)
  } finally {
    await view.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

test('ranked Followed refreshes on return when pagination finishes in a hidden tab', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  const updated = { id: 'newly-followed', createdTime: 2000 }
  const requests: URLSearchParams[] = []
  let finishMore: (() => void) | undefined
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const params = new URL(String(input), window.location.origin).searchParams
    requests.push(params)
    if (requests.length === 1) return Response.json(initialMarkets.slice(0, 40))
    if (params.get('offset') === '40') {
      await new Promise<void>((resolve) => (finishMore = resolve))
      return Response.json(initialMarkets.slice(40))
    }
    return Response.json([updated])
  })

  const view = await mount('browse-followed-queued', (ms) => vi.advanceTimersByTime(ms), {
    s: 'score',
    tf: 'followed',
  })
  try {
    assert.equal(view.ids().length, 40)
    await view.click('more')
    assert.equal(requests.at(-1)?.get('offset'), '40')
    await view.click('refresh')
    assert.equal(view.refreshAccepted(), 'true')
    assert.equal(requests.length, 2)

    await act(async () => setVisible(false))
    await act(async () => finishMore?.())
    assert.equal(view.ids().length, 45)
    assert.equal(requests.length, 2)

    await act(async () => setVisible(true))
    assert.equal(requests.length, 3)
    assert.equal(requests.at(-1)?.get('offset'), '0')
    assert.deepEqual(view.ids(), [updated.id])
  } finally {
    await view.close()
  }
})

test('ranked Followed refreshes on return when the tab hides before the refresh effect', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const setVisible = mockVisibility()
  let requests = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json([
      {
        id: ++requests === 1 ? 'formerly-followed' : 'newly-followed',
        createdTime: 1,
      },
    ])
  )

  const view = await mount(
    'browse-followed-hidden-before-effect',
    (ms) => vi.advanceTimersByTime(ms),
    { s: 'score', tf: 'followed' }
  )
  try {
    await view.click('refresh', () => setVisible(false))
    assert.equal(view.refreshAccepted(), 'true')
    assert.equal(requests, 1)
    assert.deepEqual(view.ids(), ['formerly-followed'])

    await act(async () => setVisible(true))
    assert.equal(requests, 2)
    assert.deepEqual(view.ids(), ['newly-followed'])
  } finally {
    await view.close()
  }
})

test('New combines a pending refresh with its live refresh on return', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockResolvedValue(undefined)
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockResolvedValue(undefined)
  const setVisible = mockVisibility()
  const first = { id: 'first', createdTime: 1 }
  const updated = { id: 'updated', createdTime: 2 }
  let requests = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json(++requests === 1 ? [first] : [updated, first])
  )

  const view = await mount('browse-live-return', (ms) => vi.advanceTimersByTime(ms), {
    enableLiveRefresh: true,
  })
  try {
    await view.click('refresh', () => setVisible(false))
    assert.equal(requests, 1)

    await act(async () => setVisible(true))
    assert.equal(requests, 2)
    assert.deepEqual(view.ids(), [updated.id, first.id])
  } finally {
    await view.close()
  }
})

/** search-followed-markets' answer: a page and the Topics it was read from. */
function followedPage(contracts: { id: string; createdTime: number }[], topics: string[]) {
  return Response.json({ contracts, followedBasis: followedTopicsBasis(topics) })
}

function mockVisibility(initiallyVisible = true) {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(!initiallyVisible)
  return (visible: boolean) => {
    hidden.mockReturnValue(!visible)
    document.dispatchEvent(new Event('visibilitychange'))
  }
}

function Probe({
  persistPrefix,
  f,
  s,
  t,
  tf,
  enableLiveRefresh,
  memberId,
}: {
  persistPrefix: string
  f: Filter
  s: Sort
  t?: SearchType
  tf: string
  enableLiveRefresh?: boolean
  memberId?: string
}) {
  const result = useSearchResults({
    persistPrefix,
    memberId,
    searchParams: {
      q: '',
      s,
      f,
      ct: 'ALL',
      t,
      tf,
      gids: '',
      li: '',
      hb: '0',
    },
    isReady: true,
    enableLiveRefresh,
    includeUsersAndTopics: false,
  })
  return (
    <>
      <output data-more={String(result.shouldLoadMore)} data-error={String(result.searchError)}>
        {(result.contracts ?? []).map((market) => market.id).join(',')}
      </output>
      <button
        id="refresh"
        onClick={(event) => {
          event.currentTarget.dataset.accepted = String(result.refreshBrowseResults())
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
  options: {
    s?: Sort
    t?: SearchType
    tf?: string
    enableLiveRefresh?: boolean
    memberId?: string
  } = {}
) {
  const { s = 'newest', t, tf = '', enableLiveRefresh, memberId } = options
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = async (f: Filter) => {
    await act(async () =>
      root.render(
        <Probe
          persistPrefix={persistPrefix}
          f={f}
          s={s}
          t={t}
          tf={tf}
          enableLiveRefresh={enableLiveRefresh}
          memberId={memberId}
        />
      )
    )
    await act(async () => tick(50))
  }
  await render('all')
  return {
    render,
    ids: () => (container.querySelector('output')?.textContent || '').split(',').filter(Boolean),
    refreshAccepted: () => container.querySelector<HTMLButtonElement>('#refresh')?.dataset.accepted,
    hasRefreshError: () => !!container.querySelector('#retry'),
    hasSearchError: () => container.querySelector('output')?.dataset.error === 'true',
    shouldLoadMore: () => container.querySelector('output')?.dataset.more === 'true',
    click: (id: string, afterClick?: () => void) =>
      act(async () => {
        container.querySelector<HTMLButtonElement>('#' + id)?.click()
        afterClick?.()
      }),
    close: () => act(() => root.unmount()),
  }
}
