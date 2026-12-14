// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { CPMMContract } from 'common/contract'
import { getDefaultMetric } from 'common/calculate-metrics'
import { getNewContract } from 'common/new-contract'
import { getSaleResult } from 'common/sell-bet'
import type { User } from 'common/user'
import { ProfileBetsSummary } from './profile-bets-summary'
import type { BetsSummary } from './user-bet-summary'

const { summary, readMarket, api } = vi.hoisted(() => ({
  summary: vi.fn((_props: ComponentProps<typeof BetsSummary>) => null),
  readMarket: vi.fn(),
  api: vi.fn(),
}))
vi.mock('./user-bet-summary', () => ({ BetsSummary: summary }))
vi.mock('web/lib/api/contracts', () => ({ getContract: readMarket }))
vi.mock('web/lib/api/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('web/lib/api/api')>()),
  api,
}))

test('a new profile quote reflects a partial sale even without realtime', async () => {
  const user = { id: 'profile-member' } as User
  const initial = getNewContract({
    id: 'market',
    slug: 'market',
    creator: { id: 'creator', username: 'creator', name: 'Creator' },
    question: 'Will it rain?',
    outcomeType: 'BINARY',
    initialProb: 50,
    ante: 100,
    token: 'MANA',
    visibility: 'public',
  } as Parameters<typeof getNewContract>[0])
  if (initial.mechanism !== 'cpmm-1') throw new Error('Expected a binary CPMM')
  const market = {
    ...initial,
    lastUpdatedTime: 1,
    pool: { YES: 100, NO: 100 },
  }
  const position = {
    ...getDefaultMetric(user.id, market.id, null),
    id: 1,
    maxSharesOutcome: 'YES',
    totalShares: { YES: 100, NO: 0 },
    lastBetTime: 1,
  }
  const first = getSaleResult(market, 50, 'YES', [], {})
  const updatedMarket = { ...market, ...first.cpmmState, lastUpdatedTime: 2 }
  const updatedPosition = { ...position, totalShares: { YES: 50, NO: 0 }, lastBetTime: 2 }
  readMarket
    .mockResolvedValueOnce(market)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce(updatedMarket)
    .mockResolvedValueOnce(updatedMarket)
  api
    .mockResolvedValueOnce([position])
    .mockResolvedValueOnce([position])
    .mockResolvedValueOnce([updatedPosition])
    .mockResolvedValueOnce([])

  const root = createRoot(document.createElement('div'))
  const row = () => summary.mock.lastCall![0]
  try {
    await act(async () =>
      root.render(
        <ProfileBetsSummary className="" user={user} contract={market} metric={position} />
      )
    )
    expect(row().sellQuote?.status).toBe('ready')

    await act(async () => row().sellQuote?.refresh())
    expect(row().sellQuote?.status).toBe('failed')
    await act(async () => row().sellQuote?.refresh())
    expect(row().metric.totalShares.YES).toBe(50)
    expect(row().sellQuote?.status).toBe('ready')
    const refreshed = getSaleResult(row().contract as CPMMContract, 50, 'YES', [], {})
    expect(refreshed.saleValue).toBeCloseTo(16.274)
    expect(refreshed.saleValue).toBeLessThan(first.saleValue)
    await act(async () => row().sellQuote?.refresh())
    expect(row().includeSellButton).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
  }
})
