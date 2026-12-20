// @vitest-environment happy-dom

import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { MarketCardPage, MarketCardView } from 'common/api/market-card'
import { APIRealtimeClient, type BroadcastHandler } from 'common/api/websocket-client'
import type { PrivateUser } from 'common/user'
import { MarketsPage } from './markets-page'

let profile: Partial<PrivateUser>
vi.mock('web/hooks/use-user', () => ({
  useUser: () => ({ id: 'reader' }),
  usePrivateUser: () => profile,
}))
vi.mock('next/router', () => ({ useRouter: () => ({ query: {}, prefetch: async () => {} }) }))
vi.mock('web/components/search/search-query-state', () => ({
  isDefaultMarketsSearch: () => true,
  marketsSearchDefaults: {},
  useBrowseSearchQueryState: () => [{}, vi.fn(), true],
}))
vi.mock('web/components/search/use-search-results', () => ({ useSearchResults: () => ({}) }))
vi.mock('./use-market-row-snapshots', () => ({ useMarketRowSnapshots: () => undefined }))
vi.mock('web/components/layout/page', () => ({
  Page: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('web/components/home/home-questions', () => ({
  HomeQuestions: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('web/components/SEO', () => ({ SEO: () => null }))
vi.mock('web/components/nav/banner', () => ({ DowntimeBanner: () => null }))
vi.mock('web/components/home/home-sections', () => ({ HomeSections: () => null }))
vi.mock('web/components/home/latest-in-club', () => ({ LatestInClub: () => null }))
vi.mock('./market-controls', () => ({
  MarketControls: () => null,
  MarketsHeading: () => null,
  ChanceTip: () => null,
}))
vi.mock('web/components/home/club-ticker', () => ({ ClubTicker: () => null }))
vi.mock('./market-card', () => ({
  MarketCard: ({ market }: MarketCardView) => <li data-market-id={market.id}>{market.question}</li>,
}))

const card = (id: string): MarketCardView => ({
  market: {
    id,
    slug: id,
    question: id,
    creatorId: 'creator-' + id,
    creatorUsername: 'creator',
    creatorName: 'Creator',
    groupSlugs: ['topic-' + id],
    visibility: 'public',
    createdTime: 1,
    isResolved: false,
    mechanism: 'cpmm-1',
    uniqueBettorCount: 0,
    revision: 1,
    value: { kind: 'chance', probability: 0.5, change: 0 },
  },
  details: { id, bettors: [], comments: 0, seen: false },
  holding: false,
})
const initial: MarketCardPage = { cards: ['a', 'b', 'c', 'd', 'e'].map(card), missingIds: [] }
const target = document.createElement('div')
let root: ReturnType<typeof createRoot>
let send: BroadcastHandler | undefined
const render = (seed?: MarketCardPage) =>
  act(async () => {
    root.render(<MarketsPage cardPilot={{ initial: seed, renderedAt: 1, memberId: 'reader' }} />)
  })
const ids = () => Array.from(target.querySelectorAll('[data-market-id]'), (el) => el.textContent)

beforeEach(() => {
  profile = { id: 'reader' }
  root = createRoot(target)
  send = undefined
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  })
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(async (topics, handler) => {
    if (topics.includes('contract/a')) send = handler
  })
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockResolvedValue(undefined)
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('Home applies blocks immediately to mounted and saved cards, even during a stale read', async () => {
  let reply: ((response: Response) => void) | undefined
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    () => new Promise((resolve) => (reply = resolve))
  )
  await render(initial)
  expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e'])
  profile = {
    ...profile,
    blockedContractIds: ['a'],
    blockedUserIds: ['creator-b'],
    blockedByUserIds: ['creator-c'],
    blockedGroupSlugs: ['topic-d'],
  }
  await render(initial)
  expect(ids()).toEqual(['e'])
  expect(reply).toBeDefined()
  await act(async () => reply?.(Response.json({ ...initial, memberId: 'reader' })))
  expect(ids()).toEqual(['e'])

  await act(async () => root.unmount())
  root = createRoot(target)
  profile = { id: 'reader', blockedContractIds: ['e'] }
  await render()
  expect(ids()).toEqual([])
  await act(async () => reply?.(Response.json({ ...initial, memberId: 'reader' })))
  expect(ids()).toEqual(['a', 'b', 'c', 'd'])
})

test('the existing live region announces a delayed update without adding a row above the list', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ ...initial, memberId: 'reader' })
  )
  await render(initial)
  const status = target.querySelector('[role=status]')
  const list = target.querySelector('ul')
  const siblings = list?.parentElement?.childElementCount
  send?.({ type: 'broadcast', topic: 'contract/a', data: { revision: 2 } })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(status?.textContent).toContain('Updating markets')
  expect(status?.classList.contains('sr-only')).toBe(true)
  expect(target.querySelectorAll('[role=status]')).toHaveLength(1)
  expect(list?.parentElement?.childElementCount).toBe(siblings)
})
