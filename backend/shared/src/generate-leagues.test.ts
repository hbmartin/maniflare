import { describe, it, expect, beforeEach, vi } from 'vitest'

import { addToLeagueIfNotInOne, placeSeasonBettors } from 'shared/generate-leagues'
import { createLeagueChangedNotifications } from 'shared/create-notification'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'

vi.mock('shared/supabase/leagues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/leagues')>()),
  getEffectiveCurrentSeason: vi.fn(async () => 44),
}))
vi.mock('shared/create-notification', () => ({
  createLeagueChangedNotifications: vi.fn(async () => {}),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// A new instance's first season has no cohorts: the rollover finds no
// earlier season to place anyone from. Members join as they bet.
describeSqlite('joining a league by betting', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createLeagueChangedNotifications).mockClear()
  })

  const leagues = () =>
    t.query<{ user_id: string; division: number; cohort: string }>(
      `select user_id, division, cohort from leagues where season = 44 order by user_id`
    )

  it("starts a division's first cohort, and puts the next bettor in it", async () => {
    const alice = await addToLeagueIfNotInOne(t.db, 'alice')
    const bob = await addToLeagueIfNotInOne(t.db, 'bob')

    expect(alice).toMatchObject({ season: 44, division: 1 })
    expect(alice?.cohort).toBeTruthy()
    expect(bob?.cohort).toBe(alice?.cohort)
    expect(leagues()).toEqual([
      { user_id: 'alice', division: 1, cohort: alice?.cohort },
      { user_id: 'bob', division: 1, cohort: alice?.cohort },
    ])
    expect(createLeagueChangedNotifications).toHaveBeenCalledTimes(2)
  })

  it('leaves a member already in the season where they are', async () => {
    const first = await addToLeagueIfNotInOne(t.db, 'alice')
    const again = await addToLeagueIfNotInOne(t.db, 'alice')

    expect(again).toEqual({ season: 44, division: 1, cohort: first?.cohort })
    expect(leagues()).toHaveLength(1)
    expect(createLeagueChangedNotifications).toHaveBeenCalledTimes(1)
  })

  it('places two joins at once once, telling the Member once', async () => {
    // Both bets read "not in a league" before either inserts. The first
    // proposes a cohort of its own, the second another: only one is stored.
    const [first, second] = await Promise.all([
      addToLeagueIfNotInOne(t.db, 'alice'),
      addToLeagueIfNotInOne(t.db, 'alice'),
    ])

    expect(leagues()).toHaveLength(1)
    const [stored] = leagues()
    expect(first).toEqual({ season: 44, division: 1, cohort: stored.cohort })
    expect(second).toEqual(first)
    expect(createLeagueChangedNotifications).toHaveBeenCalledTimes(1)
  })

  it('reports the stored place when another join won the race', async () => {
    // A join that read "not in a league" just before another stored them.
    const select = t.db.oneOrNone.bind(t.db)
    const spy = vi.spyOn(t.db, 'oneOrNone').mockImplementationOnce(async (...args) => {
      const none = await select(...(args as Parameters<typeof select>))
      t.insert('leagues', { user_id: 'alice', season: 44, division: 1, cohort: 'calm-cats' })
      return none
    })

    const alice = await addToLeagueIfNotInOne(t.db, 'alice')

    spy.mockRestore()
    expect(alice).toEqual({ season: 44, division: 1, cohort: 'calm-cats' })
    expect(leagues()).toEqual([{ user_id: 'alice', division: 1, cohort: 'calm-cats' }])
    expect(createLeagueChangedNotifications).not.toHaveBeenCalled()
  })

  it('starts a new cohort in a division nobody has reached yet', async () => {
    t.insert('leagues', { user_id: 'carol', season: 44, division: 1, cohort: 'calm-cats' })
    t.insert('user_portfolio_history_latest', {
      user_id: 'dave',
      ts: Date.now(),
      balance: 4000,
      investment_value: 500,
      total_deposits: 1000,
      loan_total: 0,
      last_calculated: Date.now(),
    })

    const dave = await addToLeagueIfNotInOne(t.db, 'dave')

    expect(dave).toMatchObject({ division: 2 })
    expect(dave?.cohort).not.toBe('calm-cats')
  })

  it("places this season's bettors who aren't in a league yet", async () => {
    const start = Date.parse('2026-12-01T08:00:00Z')
    const member = (id: string, isBot = false) =>
      t.insert('users', {
        id,
        username: id,
        data: JSON.stringify({ id, username: id }),
        is_bot: isBot ? 1 : 0,
      })
    const bet = (userId: string, createdTime: number) =>
      t.insert('contract_bets', {
        contract_id: 'c1',
        created_time: createdTime,
        data: JSON.stringify({ userId, contractId: 'c1', amount: 10 }),
      })
    member('alice')
    member('bob')
    member('carol')
    member('robot', true)
    bet('alice', start + 1000)
    bet('alice', start + 2000)
    bet('bob', start - 1000) // last season
    bet('carol', start + 3000)
    bet('robot', start + 4000)
    t.insert('leagues', { user_id: 'carol', season: 44, division: 1, cohort: 'calm-cats' })

    expect(await placeSeasonBettors(t.db, 44, start)).toBe(1)
    expect(leagues().map((l) => l.user_id)).toEqual(['alice', 'carol'])
    expect(await placeSeasonBettors(t.db, 44, start)).toBe(0)
  })
})
