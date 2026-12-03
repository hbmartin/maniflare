import { beforeAll, describe, expect, it } from 'vitest'

import { getInstanceMidnight } from 'common/loans'
import { creatorOf, DAY_MS, seedMarket, seedMetric } from './fixtures'
import {
  apiCall,
  captureLogs,
  json,
  member,
  operatorMember,
  seed,
  type Member,
} from './helpers'

// The loan reads through the Worker: what a User could borrow today, in a
// Market, for free, and what they owe. The steps share one database and run
// in order.

beforeAll(captureLogs)

describe('loans', () => {
  let alice: Member // holds a position worth 1,200, with 30 borrowed
  let carol: Member // created the Market

  const loanTxn = (category: string, amount: number, createdTime: number) => ({
    created_time: createdTime,
    from_id: 'BANK',
    from_type: 'BANK',
    to_id: alice.id,
    to_type: 'USER',
    amount,
    category,
    data: {},
  })

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice')
    carol = await member('carol')
    await seedMarket(creatorOf(carol, 'Carol'), 'mkt', {
      data: { uniqueBettorCount: 30, createdTime: Date.now() - 30 * DAY_MS },
    })
    // 2,400 YES shares at 50%: worth 1,200.
    await seedMetric(alice, 'mkt', {
      totalShares: { YES: 2400 },
      payout: 1200,
      invested: 1000,
      loan: 10,
      marginLoan: 20,
    })
    await seed('user_portfolio_history', {
      user_id: alice.id,
      ts: Date.now(),
      balance: 500,
      investment_value: 1200,
      total_deposits: 1000,
      loan_total: 30,
      profit: 200,
    })
  })

  it("limits a day's borrowing by what the User already took today", async () => {
    const midnight = getInstanceMidnight().getTime()
    await seed('txns', [
      loanTxn('MARGIN_LOAN', 30, Date.now()),
      loanTxn('LOAN', 5, midnight),
      loanTxn('MARGIN_LOAN', 400, midnight - 1), // yesterday's
    ])
    const next = await json(
      await apiCall(alice, 'get-next-loan-amount', { userId: alice.id })
    )
    expect(next.currentLoan).toBe(30)
    expect(next.todayLoans).toBe(35)
    expect(next.availableToday).toBeCloseTo(next.dailyLimit - 35)
    expect(next.dailyLimit).toBeGreaterThan(35)
  })

  it('tells what a User could borrow in one Market', async () => {
    const max = await json(
      await apiCall(alice, 'get-market-loan-max', { contractId: 'mkt' })
    )
    expect(max).toMatchObject({
      currentLoan: 30,
      currentFreeLoan: 10,
      currentMarginLoan: 20,
    })
    // Margin loans of the last 24 hours, including yesterday evening's.
    expect(max.todayLoans).toBe(430)
    await json(
      await apiCall(alice, 'get-market-loan-max', { contractId: 'nope' }),
      404
    )
  })

  it("tells whether today's free loan is still to claim", async () => {
    const free = await json(
      await apiCall(alice, 'get-free-loan-available', { userId: alice.id })
    )
    expect(free).toMatchObject({ canClaim: true, lastClaimTime: null })
  })

  it('totals what a User owes on margin', async () => {
    // Free loans aren't owed; no interest has accrued yet.
    expect(
      await json(await apiCall(alice, 'get-total-loan-amount', {}))
    ).toEqual({ totalOwed: 20 })
    expect(
      await json(await apiCall(carol, 'get-total-loan-amount', {}))
    ).toEqual({ totalOwed: 0 })
  })
})
