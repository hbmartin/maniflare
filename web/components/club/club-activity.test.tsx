// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Bet } from 'common/bet'
import type { Contract } from 'common/contract'
import type { ActivityPage } from 'web/lib/club-activity'
import { ClubActivity } from './club-activity'

const api = vi.hoisted(() => vi.fn())
vi.mock('web/lib/api/api', () => ({ api }))

// The Club's broadcasts, which the test sends.
type Broadcast = { topic: string; data: unknown }
const live = vi.hoisted(() => ({ send: undefined as ((message: Broadcast) => void) | undefined }))
vi.mock('client-common/hooks/use-api-subscription', () => ({
  useApiSubscription: (opts: { enabled?: boolean; onBroadcast: (m: Broadcast) => void }) => {
    live.send = opts.enabled ? opts.onBroadcast : undefined
  },
}))

const member = vi.hoisted(() => ({
  user: { id: 'me' },
  privateUser: { id: 'me', blockedUserIds: [], blockedGroupSlugs: [], blockedContractIds: [] },
}))
vi.mock('web/hooks/use-user', () => ({
  useUser: () => member.user,
  usePrivateUser: () => member.privateUser,
}))

// The lines themselves aren't what these tests are about.
const noDetails = vi.hoisted(() => new Map())
vi.mock('web/components/markets/use-market-card-details', () => ({
  useMarketCardDetails: () => noDetails,
}))
vi.mock('web/components/feed/feed-bets', () => ({ FeedBet: () => <span>a bet</span> }))
vi.mock('web/components/contract/contract-mention', () => ({ ContractMention: () => null }))
vi.mock('web/components/markets/market-card', () => ({ MarketResult: () => null }))

const market = { id: 'm1', createdTime: 0, creatorId: 'creator' } as Contract
const bet = (id: string, createdTime: number) =>
  ({ id, contractId: 'm1', createdTime, userId: 'u', amount: 10 }) as Bet
const page = (...bets: Bet[]): ActivityPage => ({
  bets,
  comments: [],
  newContracts: [],
  relatedContracts: [market],
  resolvedContracts: [],
  answerTexts: {},
  hasMore: false,
  activityCursor: '10:1:0:0:0:0',
})

const probe = (keys: string[] = [], hasMore = false): ActivityPage => ({
  ...page(),
  activityUpdate: { keys, hasMore },
})

let root: Root
let container: HTMLElement
let hidden = false

beforeEach(async () => {
  vi.useFakeTimers()
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  api.mockResolvedValue(page(bet('b1', 10)))
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root.render(<ClubActivity />))
})

afterEach(() => {
  act(() => root.unmount())
  api.mockReset()
  vi.useRealTimers()
})

const send = (topic: string, data: unknown) => act(() => live.send?.({ topic, data }))
const newBets = (...ids: string[]) => send('global/new-bet', { bets: ids.map((id) => bet(id, 99)) })
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
const pill = () => container.querySelector('[aria-live] button')?.textContent
const setHidden = (value: boolean) =>
  act(() => {
    hidden = value
    document.dispatchEvent(new Event('visibilitychange'))
  })

test('a burst of broadcasts is one read, and the pill counts what the server shows', async () => {
  expect(api).toHaveBeenCalledTimes(1)
  newBets('b2')
  newBets('b3', 'b4')
  // Nothing is counted until the server says what's new.
  expect(pill()).toBeUndefined()
  api.mockResolvedValue(probe(['bet-b3', 'bet-b2']))
  await wait(2000)
  expect(api).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenLastCalledWith(
    'get-site-activity',
    expect.objectContaining({ activityAfter: '10:1:0:0:0:0', offset: 0 }),
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  )
  expect(pill()).toBe('2 new')
  await wait(10_000)
  expect(api).toHaveBeenCalledTimes(2)
})

test('a broadcast the server would leave out anyway asks nothing', async () => {
  // A move in a market's chance isn't activity.
  send('global/updated-contract', { contract: { id: 'm1', prob: 0.4 } })
  await wait(2000)
  expect(api).toHaveBeenCalledTimes(1)
  // A read that finds nothing new shows no pill.
  newBets('b2')
  await wait(2000)
  expect(api).toHaveBeenCalledTimes(2)
  expect(pill()).toBeUndefined()
})

test('a hidden tab reads once it is shown again', async () => {
  setHidden(true)
  newBets('b2')
  await wait(10_000)
  expect(api).toHaveBeenCalledTimes(1)
  api.mockResolvedValue(probe(['bet-b2']))
  setHidden(false)
  await wait(2000)
  expect(api).toHaveBeenCalledTimes(2)
  expect(pill()).toBe('1 new')
})

test('a read that fails is tried again, further apart, and a few times only', async () => {
  newBets('b2')
  api.mockRejectedValue(new Error('offline'))
  await wait(2000)
  expect(api).toHaveBeenCalledTimes(2)
  // Then 4 s, 8 s and 16 s later, and no more.
  await wait(4000)
  expect(api).toHaveBeenCalledTimes(3)
  await wait(8000)
  expect(api).toHaveBeenCalledTimes(4)
  api.mockResolvedValue(probe(['bet-b2']))
  await wait(16_000)
  expect(api).toHaveBeenCalledTimes(5)
  expect(pill()).toBe('1 new')
  await wait(60_000)
  expect(api).toHaveBeenCalledTimes(5)
})

test('after its last try, a read gives up until the next broadcast', async () => {
  newBets('b2')
  api.mockRejectedValue(new Error('offline'))
  for (const ms of [2000, 4000, 8000, 16_000]) await wait(ms)
  expect(api).toHaveBeenCalledTimes(5)
  await wait(120_000)
  expect(api).toHaveBeenCalledTimes(5)
  api.mockResolvedValue(probe(['bet-b3']))
  newBets('b3')
  await wait(2000)
  expect(api).toHaveBeenCalledTimes(6)
  expect(pill()).toBe('1 new')
})

test('overflow and removed pending items reflect the latest probe', async () => {
  newBets('b2', 'b3')
  api.mockResolvedValue(probe(['bet-b2', 'bet-b3'], true))
  await wait(2000)
  expect(pill()).toBe('2+ new')

  send('global/updated-contract', {
    contract: { id: 'm1', resolution: 'CANCEL', resolutionTime: 30 },
  })
  api.mockResolvedValue(probe(['result-m1-30']))
  await wait(2000)
  expect(pill()).toBe('1 new')
})

test('rejection after switching filters does not restart the discarded probe', async () => {
  let rejectProbe!: (reason: unknown) => void
  api.mockReturnValueOnce(new Promise((_, reject) => (rejectProbe = reject)))
  newBets('b2')
  await wait(2000)
  const request = api.mock.lastCall?.[2]
  act(() => {
    const bets = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Bets')
    bets?.click()
  })
  expect(request.signal.aborted).toBe(true)
  await act(async () => rejectProbe(new Error('late failure')))
  await wait(4000)
  expect(api).toHaveBeenCalledTimes(3)
})
