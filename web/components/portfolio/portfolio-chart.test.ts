import { describe, expect, it } from 'vitest'

import { chartPoints } from './portfolio-chart'

const at = (timestamp: number, balance: number, investmentValue: number, totalDeposits = 100) => ({
  timestamp,
  balance,
  investmentValue,
  totalDeposits,
})

describe('PortfolioChart', () => {
  it('plots Net worth or Betting profit, oldest first, ending at the live figure', () => {
    const history = [at(2, 90, 30), at(1, 100, 0)]
    expect(chartPoints(history, at(3, 80, 60), 'netWorth')).toEqual([
      { x: 1, y: 100 },
      { x: 2, y: 120 },
      { x: 3, y: 140 },
    ])
    expect(chartPoints(history, undefined, 'bettingProfit')).toEqual([
      { x: 1, y: 0 },
      { x: 2, y: 20 },
    ])
  })

  it('leaves out a live figure no newer than the last snapshot', () => {
    expect(chartPoints([at(5, 100, 0)], at(5, 1, 0), 'netWorth')).toEqual([{ x: 5, y: 100 }])
    expect(chartPoints([], at(5, 1, 0), 'netWorth')).toEqual([{ x: 5, y: 1 }])
  })
})
