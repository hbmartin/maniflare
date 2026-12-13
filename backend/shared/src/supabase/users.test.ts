import { describe, it, expect, beforeEach, vi } from 'vitest'

import { User } from 'common/user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { splitStatements } from 'shared/db/statements'
import { getBettingStreakResetTimeBeforeNow } from 'shared/utils'
import { broadcastUpdatedUser } from 'shared/websockets/helpers'
import {
  bulkIncrementBalances,
  bulkIncrementBalancesQuery,
  incrementBalance,
  projectBalances,
  incrementStreakQuery,
} from './users'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', () => ({
  broadcastUpdatedUser: vi.fn(),
  broadcastUpdatedPrivateUser: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('user balances and streaks', () => {
  let t: TestDatabase

  const user = (id: string, balance: number, data: Partial<User> = {}) =>
    t.insert('users', {
      id,
      username: id,
      balance,
      total_deposits: balance,
      data,
    })
  const row = (id: string) =>
    t.query<{ balance: number; total_deposits: number; data: string }>(
      `select balance, total_deposits, data from users where id = '${id}'`
    )[0]

  beforeEach(() => {
    vi.clearAllMocks()
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  it('adds the summed changes for each User in one statement', async () => {
    user('a', 100)
    user('b', 50)
    user('untouched', 10)
    const deltas = [
      { id: 'a', balance: -30 },
      { id: 'b', balance: 5, totalDeposits: 5 },
      { id: 'a', balance: 10, totalDeposits: -2 },
    ]
    // The new balances, read before writing.
    expect(await projectBalances(t.db, deltas)).toEqual(
      expect.arrayContaining([
        { id: 'a', balance: 80, total_deposits: 98 },
        { id: 'b', balance: 55, total_deposits: 55 },
      ])
    )
    const query = bulkIncrementBalancesQuery(deltas)
    expect(splitStatements(query)).toHaveLength(1)
    await t.db.multi(query)
    expect(row('a')).toMatchObject({ balance: 80, total_deposits: 98 })
    expect(row('b')).toMatchObject({ balance: 55, total_deposits: 55 })
    expect(row('untouched').balance).toBe(10)
  })

  it('changes nothing for no changes', async () => {
    user('a', 100)
    expect(await projectBalances(t.db, [])).toEqual([])
    await t.db.multi(bulkIncrementBalancesQuery([]))
    expect(row('a').balance).toBe(100)
  })

  it('broadcasts the new balances from bulkIncrementBalances', async () => {
    user('a', 100)
    await bulkIncrementBalances(t.db, [{ id: 'a', balance: 1.5 }])
    expect(broadcastUpdatedUser).toHaveBeenCalledWith({
      id: 'a',
      balance: 101.5,
      totalDeposits: 100,
    })
  })

  it('refuses a cash change rather than dropping it', () => {
    expect(() =>
      bulkIncrementBalancesQuery([{ id: 'a', cashBalance: 5 }])
    ).toThrow('Only mana')
  })

  it('increments one User and returns the new values', async () => {
    user('a', 100)
    const update = await incrementBalance(t.db, 'a', {
      balance: -25,
      totalDeposits: 3,
    })
    expect(update).toEqual({ id: 'a', balance: 75, totalDeposits: 103 })
    expect(row('a')).toMatchObject({ balance: 75, total_deposits: 103 })
  })

  it.each([
    ['the first bet since the reset', -1, 4, 5, 1],
    ['a later bet', 1, 4, 4, 0],
  ])(
    'records %s',
    async (_, offset, streakBefore, streakAfter, incremented) => {
      const lastBetTime = getBettingStreakResetTimeBeforeNow() + offset
      user('a', 0, { currentBettingStreak: streakBefore, lastBetTime })
      const newBetTime = Date.now()
      const streak = incrementStreakQuery(
        {
          id: 'a',
          currentBettingStreak: streakBefore,
          lastBetTime,
        } as User,
        newBetTime
      )
      expect(streak.incremented).toBe(!!incremented)
      await t.db.multi(streak.query)
      expect(JSON.parse(row('a').data)).toEqual({
        currentBettingStreak: streakAfter,
        lastBetTime: newBetTime,
      })
    }
  )
})
