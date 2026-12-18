import { groupBy, sumBy } from 'lodash'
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
    // From someone outside the Club, so no ranked Member's ledger changes.
    const transfer = (toId: string, amount: number, createdTime: number) =>
      t.insert('txns', {
        id: `t${txns++}`,
        created_time: createdTime,
        from_id: 'outsider',
        from_type: 'USER',
        to_id: toId,
        to_type: 'USER',
        amount,
        category: 'MANA_PAYMENT',
        data: '{}',
      })
    const bet = (userId: string, createdTime: number, fillTimes?: number[]) =>
      t.insert('contract_bets', {
        contract_id: 'c1',
        created_time: createdTime,
        data: JSON.stringify({
          userId,
          contractId: 'c1',
          amount: 10,
          ...(fillTimes && {
            limitProb: 0.5,
            fills: fillTimes.map((timestamp) => ({
              matchedBetId: 'other',
              amount: 10 / fillTimes.length,
              shares: 20 / fillTimes.length,
              timestamp,
            })),
          }),
        }),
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
    return { ...t, member, transfer, bet, snapshot }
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

  it('credits a Transfer received before the month to it, after a stale snapshot', async () => {
    const t = setUp()
    // Fay never bet. Her snapshots stopped in November while she was
    // inactive, before a Ṁ100 Transfer: on Dec 1 she had Ṁ1,100.
    t.member('fay', october, { balance: 1100, deposits: 1100 })
    t.snapshot('fay', Date.parse('2026-11-10T00:00:00Z'), 1000, 1000)
    t.transfer('fay', 100, Date.parse('2026-11-25T00:00:00Z'))

    const { entries } = await board(t, 'total-gain')
    expect(entries.find((e) => e.username === 'fay')?.score).toBe(0)
  })

  it('replays the ledger, not a snapshot, for a Member who hadn’t bet', async () => {
    const t = setUp()
    const snapshotTime = Date.parse('2026-11-20T00:00:00Z')
    // A snapshot is stamped after it reads the Balance. Gus's Ṁ100 Transfer
    // was stamped before his snapshot but committed after its read, so the
    // snapshot misses it.
    t.member('gus', october, { balance: 1100, deposits: 1100 })
    t.transfer('gus', 100, snapshotTime - 1)
    t.snapshot('gus', snapshotTime, 1000, 1000)
    // Hal's was stamped after his snapshot, on a clock running behind the
    // job's, and the snapshot already has it.
    t.member('hal', october, { balance: 1100, deposits: 1100 })
    t.transfer('hal', 100, snapshotTime + 1)
    t.snapshot('hal', snapshotTime, 1100, 1100)

    const { entries } = await board(t, 'total-gain')
    // Both had Ṁ1,100 on Dec 1 and have it now.
    expect(entries.find((e) => e.username === 'gus')?.score).toBe(0)
    expect(entries.find((e) => e.username === 'hal')?.score).toBe(0)
  })

  it('charges a paid answer to the month it was added, with or without a recent snapshot', async () => {
    const t = setUp()
    const marketTime = since - 10 * DAY
    const answerTime = marketTime + DAY
    t.insert('contracts', {
      id: 'paid-answers',
      data: JSON.stringify({ id: 'paid-answers', createdTime: marketTime }),
    })
    for (const [id, snapshotTime, snapshotBalance] of [
      ['recent', answerTime + 1, 950],
      ['stale', answerTime - 1, 1000],
      ['missing', undefined, 0],
    ] as const) {
      t.member(id, october, { balance: 950, deposits: 950 })
      if (snapshotTime !== undefined) t.snapshot(id, snapshotTime, snapshotBalance, snapshotBalance)
      t.insert('contract_liquidity', {
        contract_id: 'paid-answers',
        liquidity_id: id,
        data: JSON.stringify({
          userId: id,
          createdTime: answerTime,
          isAnte: true,
          answerId: id,
          amount: 50,
        }),
      })
    }
    t.member('provider', october, { balance: 850, deposits: 850 })
    for (const [amount, createdTime, isAnte] of [
      [100, marketTime, true],
      [50, answerTime, false],
    ] as const) {
      t.insert('txns', {
        id: `subsidy-${amount}`,
        created_time: createdTime,
        from_id: 'provider',
        from_type: 'USER',
        to_id: 'paid-answers',
        to_type: 'CONTRACT',
        amount,
        category: 'ADD_SUBSIDY',
        data: '{}',
      })
      t.insert('contract_liquidity', {
        contract_id: 'paid-answers',
        liquidity_id: `l-${amount}`,
        data: JSON.stringify({
          userId: 'provider',
          amount,
          createdTime,
          isAnte,
          answerId: 'initial',
        }),
      })
    }
    const { entries } = await board(t, 'total-gain')
    for (const username of ['recent', 'stale', 'missing', 'provider']) {
      expect(entries.find((e) => e.username === username)?.score).toBe(0)
    }
  })

  it('counts a Limit order from its first fill, not from when it was placed', async () => {
    const t = setUp()
    // Gil's order, placed in November, first filled on Dec 3: he hadn't bet
    // when the month began, so he is up Ṁ40 in it.
    t.member('gil', october, { balance: 1040, deposits: 1000 })
    t.bet('gil', Date.parse('2026-11-20T00:00:00Z'), [Date.parse('2026-12-03T00:00:00Z')])
    // Hal's, placed the same day, first filled on Nov 25: he had bet, and no
    // figure from Dec 1 stands.
    t.member('hal', october, { balance: 1040, deposits: 1000 })
    t.bet('hal', Date.parse('2026-11-20T00:00:00Z'), [
      Date.parse('2026-11-25T00:00:00Z'),
      Date.parse('2026-12-03T00:00:00Z'),
    ])

    const { entries } = await board(t, 'profit')
    const byName = Object.fromEntries(entries.map((e) => [e.username, e]))
    expect(byName.gil).toMatchObject({ score: 40, rank: 3 })
    expect(byName.hal).toMatchObject({ score: null, rank: null })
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

describeSqlite('the Leaderboard for a large Club', () => {
  // Each Member's figures were once looked up by rebuilding a map of every
  // Member, once per Member. The bound is loose on purpose: it catches a
  // return to that, not a slow machine. A third never bet, so Total gain
  // replays their ledgers (the review of #188): most have a few entries, and
  // ten run markets, each with 2,000 entries and 50 paid answers. On D1 this
  // fixture read about 180,000 rows for a month's Total gain, 62,000 of them
  // replaying ledgers, and 118,000 for Betting profit.
  it('ranks 3,000 Members quickly, with the ledgers of those who never bet', async () => {
    const t = testDatabase()
    const ids = Array.from({ length: 3000 }, (_, i) => `m${i}`)
    const neverBet = ids.slice(0, 1000)
    const creators = neverBet.slice(0, 10)
    t.insert(
      'users',
      ids.map((id, i) => ({
        id,
        username: id,
        created_time: october,
        data: JSON.stringify({ id, username: id }),
        balance: 1000 + i,
        total_deposits: 1000,
      }))
    )
    // Spread over October to December, two credits for each debit.
    const ledger = (id: string, count: number, category: string) =>
      Array.from({ length: count }, (_, i) => {
        const credit = i % 3 !== 2
        return {
          id: `t-${id}-${category}-${i}`,
          created_time: october + Math.floor(((i + 1) * (now - october)) / (count + 2)),
          from_id: credit ? 'BANK' : id,
          from_type: credit ? 'BANK' : 'USER',
          to_id: credit ? id : 'BANK',
          to_type: credit ? 'USER' : 'BANK',
          amount: 5,
          category,
          data: '{}',
        }
      })
    const txns = [
      ...ids.map((id) => ({
        id: `t-${id}`,
        created_time: october,
        from_id: 'BANK',
        from_type: 'BANK',
        to_id: id,
        to_type: 'USER',
        amount: 1000,
        category: 'SIGNUP_BONUS',
        data: '{}',
      })),
      ...neverBet.flatMap((id) => ledger(id, 10, 'QUEST_REWARD')),
      ...creators.flatMap((id) => ledger(id, 2000, 'UNIQUE_BETTOR_BONUS')),
    ]
    t.insert('txns', txns)
    t.insert(
      'contracts',
      creators.map((id) => ({
        id: `c-${id}`,
        data: JSON.stringify({ id: `c-${id}`, createdTime: october }),
      }))
    )
    // A paid answer each, added after its market was created.
    const antes = creators.flatMap((id) =>
      Array.from({ length: 50 }, (_, a) => ({
        userId: id,
        contractId: `c-${id}`,
        id: `l-${id}-${a}`,
        answerId: `a${a}`,
        createdTime: october + (a + 1) * DAY,
        amount: 10,
      }))
    )
    t.insert(
      'contract_liquidity',
      antes.map((l) => ({
        contract_id: l.contractId,
        liquidity_id: l.id,
        data: JSON.stringify({
          userId: l.userId,
          createdTime: l.createdTime,
          isAnte: true,
          answerId: l.answerId,
          amount: l.amount,
        }),
      }))
    )
    const bettors = ids.slice(1000)
    t.insert(
      'contract_bets',
      bettors.map((id) => ({
        contract_id: 'c1',
        created_time: Date.parse('2026-11-01T00:00:00Z'),
        data: JSON.stringify({ userId: id, contractId: 'c1', amount: 10 }),
      }))
    )
    t.insert(
      'user_portfolio_history',
      bettors.map((id, i) => ({
        user_id: id,
        ts: Date.parse('2026-11-20T00:00:00Z'),
        balance: 1000 + (i % 7),
        investment_value: 0,
        total_deposits: 1000,
      }))
    )

    const start = performance.now()
    const profit = await rankClubMembers(t.db, { kind: 'profit', since, now })
    const totalGain = await rankClubMembers(t.db, { kind: 'total-gain', since, now })
    const allTime = await rankClubMembers(t.db, { kind: 'total-gain', since: null, now })
    const elapsed = performance.now() - start

    expect(profit.entries).toHaveLength(3000)
    expect(totalGain.entries.every((e) => e.rank !== null)).toBe(true)
    expect(allTime.entries.every((e) => e.rank !== null)).toBe(true)
    expect(elapsed).toBeLessThan(5000)

    // The Mana a Member's ledger had given them by a time, replayed here in
    // JS from the fixture, so a replay that read nothing can't pass.
    const credits = groupBy(
      txns.filter((r) => r.to_type === 'USER'),
      (r) => r.to_id
    )
    const debits = groupBy(
      txns.filter((r) => r.from_type === 'USER'),
      (r) => r.from_id
    )
    const antesBy = groupBy(antes, (l) => l.userId)
    const ledgerNet = (id: string, time: number) =>
      sumBy(credits[id], (r) => (r.created_time <= time ? r.amount : 0)) -
      sumBy(debits[id], (r) => (r.created_time <= time ? r.amount : 0)) -
      sumBy(antesBy[id], (l) => (l.createdTime <= time ? l.amount : 0))

    // m<i> holds Ṁ1,000 + i of a Ṁ1,000 start and Ṁ1,000 deposited: live
    // Betting profit and Total gain are both i. A month's figure subtracts
    // what stood on Dec 1. For a bettor that is their Nov 20 snapshot.
    const scores = (board: typeof profit) =>
      Object.fromEntries(board.entries.map((e) => [e.username, e.score]))
    const expected = (monthStart: (id: string, i: number) => number) =>
      Object.fromEntries(ids.map((id, i) => [id, i - monthStart(id, i)]))
    const snapshotGain = (i: number) => (i - 1000) % 7
    expect(scores(profit)).toEqual(expected((_, i) => (i < 1000 ? 0 : snapshotGain(i))))
    expect(scores(totalGain)).toEqual(
      expected((id, i) => (i < 1000 ? ledgerNet(id, since) - 1000 : snapshotGain(i)))
    )
    expect(scores(allTime)).toEqual(expected(() => 0))
    // By hand: m10 had a net Ṁ15 of quest rewards by Dec 1, six Ṁ5 credits
    // and three Ṁ5 debits, and is up Ṁ10 now.
    expect(scores(totalGain).m10).toBe(-5)
  })
})
