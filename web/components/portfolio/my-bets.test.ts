import { describe, expect, it } from 'vitest'

import type { Answer } from 'common/answer'
import type { LimitBet } from 'common/bet'
import { getDefaultMetric } from 'common/calculate-metrics'
import type { MarketContract } from 'common/contract'
import { isClosed, matchesBet, orders, positions, sideLabel } from './my-bets'

const binary = {
  id: 'c',
  question: 'Will it rain?',
  creatorUsername: 'Fran',
  creatorName: 'Francis',
  slug: 'will-it-rain',
  mechanism: 'cpmm-1',
  closeTime: 100,
} as MarketContract

const holding = {
  ...getDefaultMetric('u', 'c', null),
  id: 1,
  totalShares: { YES: 12.5, NO: 0 },
  totalAmountInvested: 9,
  totalAmountSold: 3,
  payout: 6.25,
  profit: 0.25,
}

describe('My bets', () => {
  it('keeps closed markets in Open until a result and uses the profit including previous sales', () => {
    const [row] = positions({ contracts: [binary], metricsByContract: { c: [holding] } })
    expect(isClosed(row, 100)).toBe(true)
    expect(row).toMatchObject({
      status: 'open',
      spent: 9,
      sold: 3,
      payout: 6.25,
      profit: 0.25,
      shares: [['YES', 12.5]],
      href: '/Fran/will-it-rain',
    })
    expect(matchesBet(row, ' @fran ', 100)).toBe(true)
    expect(matchesBet(row, 'NO', 100)).toBe(false)
  })

  it('distinguishes sales and cancellations from unfilled orders', () => {
    const sold = {
      ...holding,
      totalShares: { YES: 1e-10 },
      totalAmountSold: 10,
      payout: 0,
      profit: 1,
    }
    expect(positions({ contracts: [binary], metricsByContract: { c: [sold] } })[0].status).toBe(
      'sold'
    )
    const cancelled = { ...binary, isResolved: true, resolution: 'CANCEL' } as MarketContract
    const [row] = positions({
      contracts: [cancelled],
      metricsByContract: { c: [{ ...holding, payout: 4, profit: 0 }] },
    })
    // The refund is what went in less what was sold, not the cost of the
    // shares still held (payout 4).
    expect(row).toMatchObject({ status: 'cancelled', payout: 6, profit: 0 })
    // Sold above cost before the cancel: it takes mana back.
    const [soldFirst] = positions({
      contracts: [cancelled],
      metricsByContract: { c: [{ ...sold, totalAmountInvested: 9, totalAmountSold: 12 }] },
    })
    expect(soldFirst).toMatchObject({ status: 'cancelled', payout: -3 })
    expect(
      positions({
        contracts: [binary],
        metricsByContract: { c: [{ ...getDefaultMetric('u', 'c', null), id: 1 }] },
      })
    ).toEqual([])
  })

  it('shows each independent answer once, even when only one has a result', () => {
    const market = {
      ...binary,
      mechanism: 'cpmm-multi-2',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: [
        { id: 'a', text: 'Today', resolution: 'NO', resolutionTime: 75 },
        { id: 'b', text: 'Tomorrow' },
      ] as Answer[],
    } as MarketContract
    const rows = positions({
      contracts: [market],
      metricsByContract: {
        c: [holding, { ...holding, answerId: 'a' }, { ...holding, answerId: 'b' }],
      },
    })
    expect(rows.map((r) => [r.answer, r.status])).toEqual([
      ['Today', 'resolved'],
      ['Tomorrow', 'open'],
    ])
    expect(matchesBet(rows[1], 'tomorr', 80)).toBe(true)
  })

  it('accounts for partial fills and stops offering expired or closed orders', () => {
    const order = {
      id: 'bet',
      contractId: 'c',
      orderAmount: 10,
      fills: [{ amount: 2.5 }],
      expiresAt: 75,
    } as LimitBet
    const [row] = orders({ contracts: [binary], bets: [order] })
    expect(row).toMatchObject({ filled: 2.5, remaining: 7.5 })
    expect(matchesBet(row, '', 74)).toBe(true)
    expect(matchesBet(row, '', 75)).toBe(false)
    expect(matchesBet({ ...row, expiresAt: null }, '', 100)).toBe(false)
    expect(orders({ contracts: [binary], bets: [{ ...order, isCancelled: true }] })).toEqual([])
  })

  it('names sides, shares and limits the way numeric markets and stocks do', () => {
    const numeric = {
      ...binary,
      outcomeType: 'PSEUDO_NUMERIC',
      min: 0,
      max: 200,
      isLogScale: false,
    } as MarketContract
    const [position] = positions({ contracts: [numeric], metricsByContract: { c: [holding] } })
    expect(sideLabel(position.outcomeType, 'YES')).toBe('HIGHER')
    expect(matchesBet(position, 'higher', 0)).toBe(true)
    expect(matchesBet(position, 'yes', 0)).toBe(false)
    const order = { id: 'bet', contractId: 'c', orderAmount: 10, fills: [], limitProb: 0.25 }
    const [limit] = orders({ contracts: [numeric], bets: [order as unknown as LimitBet] })
    expect(limit.limitText).toBe('50')

    const stock = { ...binary, outcomeType: 'STONK' } as MarketContract
    const [stake] = positions({
      contracts: [stock],
      metricsByContract: { c: [{ ...holding, totalShares: { YES: 2500, NO: 0 } }] },
    })
    expect(sideLabel(stake.outcomeType, 'NO')).toBe('SHORT')
    expect(stake.shares[0][1]).toBeLessThan(2500)
  })
})
