import { describe, expect, it } from 'vitest'

import { rankClubMembers } from 'shared/club-leaderboard'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'

const describeSqlite = sqliteAvailable ? describe : describe.skip

const DAY = 24 * 60 * 60 * 1000
const since = Date.parse('2026-12-01T00:00:00Z')
const now = Date.parse('2026-12-20T00:00:00Z')
const october = Date.parse('2026-10-01T00:00:00Z')

// A month's figure is the live figure minus the one that stood when the
// month began (decision 5 of the Stage 1–5 review fixes).
describeSqlite('the Leaderboard over a period', () => {
  const setUp = () => {
    const t = testDatabase()
    const member = (
      id: string,
      joined: number,
      money: { balance: number; deposits: number; starting?: number }
    ) => {
      t.insert('users', {
        id,
        username: id,
        created_time: joined,
        data: JSON.stringify({ id, username: id }),
        balance: money.balance,
        total_deposits: money.deposits,
      })
      txn(id, money.starting ?? 1000, joined, 'SIGNUP_BONUS')
    }
    let txns = 0
    const txn = (toId: string, amount: number, createdTime: number, category = 'QUEST_REWARD') =>
      t.insert('txns', {
        id: `t${txns++}`,
        created_time: createdTime,
        from_id: 'BANK',
        from_type: 'BANK',
        to_id: toId,
        to_type: 'USER',
        amount,
        category,
        data: '{}',
      })
    const bet = (userId: string, createdTime: number) =>
      t.insert('contract_bets', {
        contract_id: 'c1',
        created_time: createdTime,
        data: JSON.stringify({ userId, contractId: 'c1', amount: 10 }),
      })
    const snapshot = (userId: string, ts: number, balance: number, deposits: number) =>
      t.insert('user_portfolio_history', {
        user_id: userId,
        ts,
        balance,
        investment_value: 0,
        total_deposits: deposits,
      })

    // Ana joined in October, got a Ṁ20 bonus in November, first bet on
    // Dec 5, and is up Ṁ50: no snapshot stood on Dec 1.
    member('ana', october, { balance: 1070, deposits: 1020 })
    txn('ana', 20, Date.parse('2026-11-10T00:00:00Z'))
    bet('ana', Date.parse('2026-12-05T00:00:00Z'))
    // Ben joined in October and never bet.
    member('ben', october, { balance: 1000, deposits: 1000 })
    // Cat joined during December and is up Ṁ30.
    member('cat', Date.parse('2026-12-10T00:00:00Z'), { balance: 1030, deposits: 1000 })
    bet('cat', Date.parse('2026-12-11T00:00:00Z'))
    // Dan bet in November, but no snapshot stood on Dec 1.
    member('dan', october, { balance: 1200, deposits: 1000 })
    bet('dan', Date.parse('2026-11-01T00:00:00Z'))
    snapshot('dan', since + 2 * DAY, 1100, 1000)
    // Eve was down Ṁ100 on Nov 20 and is up Ṁ20 now.
    member('eve', october, { balance: 1020, deposits: 1000 })
    bet('eve', Date.parse('2026-11-01T00:00:00Z'))
    snapshot('eve', Date.parse('2026-11-20T00:00:00Z'), 900, 1000)
    return t
  }

  const board = (t: TestDatabase, kind: 'profit' | 'total-gain') =>
    rankClubMembers(t.db, { kind, since, now })

  it('measures Betting profit from the figure that stood when the month began', async () => {
    const { entries } = await board(setUp(), 'profit')
    expect(entries.map((e) => [e.username, e.score, e.rank, e.hasBets])).toEqual([
      ['eve', 120, 1, true],
      // No Bets before Dec 1: her December starts from zero.
      ['ana', 50, 2, true],
      // Joined in December: counts from joining.
      ['cat', 30, 3, true],
      // Never bet: still listed, with no bets.
      ['ben', 0, 4, false],
      // Bet before Dec 1, with no figure from then: listed last, unranked.
      ['dan', null, null, true],
    ])
  })

  it('measures Total gain from the Mana the ledger had given a Member who hadn’t bet', async () => {
    const { entries } = await board(setUp(), 'total-gain')
    const byName = Object.fromEntries(entries.map((e) => [e.username, e.score]))
    // Live Total gain Ṁ70, less the Ṁ20 bonus she had on Dec 1.
    expect(byName.ana).toBe(50)
    expect(byName.ben).toBe(0)
    expect(byName.cat).toBe(30)
    expect(byName.eve).toBe(120)
    expect(byName.dan).toBeNull()
  })

  it('ranks all time from zero, with everyone ranked', async () => {
    const { entries } = await rankClubMembers(setUp().db, { kind: 'profit', since: null, now })
    expect(entries.map((e) => [e.username, e.score, e.rank])).toEqual([
      ['dan', 200, 1],
      ['ana', 50, 2],
      ['cat', 30, 3],
      ['eve', 20, 4],
      ['ben', 0, 5],
    ])
  })
})
