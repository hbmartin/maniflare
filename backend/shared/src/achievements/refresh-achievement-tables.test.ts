import { describe, it, expect, beforeEach } from 'vitest'

import { DAY_MS } from 'common/util/time'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { refreshAchievementTables } from './refresh-achievement-tables'

// The refresh's SQL runs on the real D1 schema (node:sqlite with every
// migration), against what Manifold's Postgres views
// (backend/supabase/achievement_materialized_views.sql) would have given.

const describeSqlite = sqliteAvailable ? describe : describe.skip

const YEAR_MS = 365.25 * DAY_MS
const TABLES = [
  'mv_ach_volume',
  'mv_ach_comments',
  'mv_ach_leagues',
  'mv_ach_pnl',
  'mv_ach_txns_achievements',
  'mv_ach_creator_contracts',
  'mv_ach_creator_traders',
  'mv_ach_account_age',
]

describeSqlite('refreshAchievementTables', () => {
  let t: TestDatabase
  const NOW = Date.now()

  const user = (id: string, ageYears: number, data: object = {}) =>
    t.insert('users', {
      id,
      username: id,
      created_time: Math.round(NOW - ageYears * YEAR_MS),
      data: { id, ...data },
    })

  const contract = (id: string, creatorId: string, data: object) =>
    t.insert('contracts', {
      id,
      data: { id, slug: id, question: id, creatorId, ...data },
    })

  const metric = (
    userId: string,
    contractId: string,
    profit: number | null,
    data: { totalAmountInvested?: number; totalAmountSold?: number },
    answerId: string | null = null
  ) =>
    t.insert('user_contract_metrics', {
      user_id: userId,
      contract_id: contractId,
      answer_id: answerId,
      profit,
      data: { userId, contractId, answerId, profit, ...data },
    })

  let commentCount = 0
  const comment = (userId: string) => {
    const id = `comment-${commentCount++}`
    t.insert('contract_comments', {
      contract_id: 'm1',
      comment_id: id,
      data: { id, userId, contractId: 'm1', createdTime: NOW },
    })
  }

  const league = (
    userId: string,
    season: number,
    division: number,
    manaEarned: number
  ) =>
    t.insert('leagues', {
      user_id: userId,
      season,
      division,
      cohort: 'cohort',
      mana_earned: manaEarned,
    })

  let txnCount = 0
  const txn = (
    category: string,
    fromId: string,
    toId: string,
    data: object = {}
  ) =>
    t.insert('txns', {
      id: `txn-${txnCount++}`,
      category,
      amount: 10,
      from_id: fromId,
      from_type: fromId === 'BANK' ? 'BANK' : 'USER',
      to_id: toId,
      to_type: toId === 'BANK' ? 'BANK' : 'USER',
      data: { data },
    })

  // Each user's value, rank and percentile for one ranked column, by user id.
  const ranked = (
    table: string,
    value: string,
    rank: string,
    percentile: string
  ) =>
    t.query(
      `select user_id, ${value} as value, ${rank} as rank, ${percentile} as percentile
       from ${table} order by user_id`
    )

  const rows = (values: [string, number, number, number][]) =>
    values.map(([user_id, value, rank, percentile]) => ({
      user_id,
      value,
      rank,
      percentile,
    }))

  const count = (table: string) =>
    t.query<{ n: number }>(`select count(*) as n from ${table}`)[0].n

  beforeEach(() => {
    t = testDatabase()
    commentCount = 0
    txnCount = 0

    // Four users ranked over; d has nothing anywhere.
    user('a', 3, { creatorTraders: { allTime: 10 } })
    user('b', 1, { creatorTraders: { allTime: 3 } })
    user('c', 2)
    user('d', 0.5)

    contract('m1', 'a', { visibility: 'public', totalLiquidity: 100 })
    // Unlisted and deleted markets don't count as created, but their
    // liquidity does.
    contract('m2', 'a', { visibility: 'unlisted', totalLiquidity: 50 })
    contract('m3', 'b', {
      visibility: 'public',
      deleted: true,
      totalLiquidity: 20,
    })
    contract('m4', 'b', { visibility: 'public', totalLiquidity: 30 })

    metric('a', 'm1', 50, { totalAmountInvested: 100, totalAmountSold: 20 })
    metric('a', 'm2', -10, { totalAmountInvested: 30 })
    // Per-answer rows and metrics on a missing market don't count.
    metric('a', 'm4', 999, { totalAmountInvested: 1000 }, 'answer')
    metric('c', 'ghost', 300, { totalAmountInvested: 500 })
    metric('b', 'm1', -40, { totalAmountInvested: 200, totalAmountSold: 0 })
    metric('b', 'm4', 5, { totalAmountInvested: 10 })
    metric('c', 'm3', null, { totalAmountInvested: 5 })

    comment('a')
    comment('a')
    comment('a')
    comment('b')
    // An author with no users row isn't ranked.
    comment('stranger')

    league('a', 1, 3, 100)
    league('a', 2, 4, 300)
    league('a', 3, 6, 50)
    league('b', 1, 5, 500)
    league('b', 2, 2, -20)
    league('c', 1, 1, -5)

    txn('BETTING_STREAK_BONUS', 'BANK', 'a', { currentBettingStreak: 5 })
    txn('BETTING_STREAK_BONUS', 'BANK', 'a', { currentBettingStreak: 12 })
    txn('BETTING_STREAK_BONUS', 'BANK', 'b', { currentBettingStreak: 7 })
    // Mod tickets and charity are cut from this fork: always 0.
    txn('ADMIN_REWARD', 'BANK', 'c', { updateType: 'resolved' })
    txn('CHARITY', 'b', 'charity')

    // A row left from a user who is gone.
    t.insert('mv_ach_volume', {
      user_id: 'gone',
      total_volume_mana: 1,
      volume_rank: 1,
      volume_percentile: 100,
    })
  })

  it('ranks every user, in one batch', async () => {
    await t.run(() => refreshAchievementTables())

    expect(t.calls).toHaveLength(1)
    expect(t.calls[0]).toHaveLength(TABLES.length * 2)
    for (const table of TABLES) expect(count(table)).toBe(4)

    expect(
      ranked(
        'mv_ach_volume',
        'total_volume_mana',
        'volume_rank',
        'volume_percentile'
      )
    ).toEqual(
      rows([
        ['a', 150, 2, 75],
        ['b', 210, 1, 100],
        ['c', 5, 3, 50],
        ['d', 0, 4, 25],
      ])
    )

    expect(
      ranked(
        'mv_ach_comments',
        'number_of_comments',
        'comments_rank',
        'comments_percentile'
      )
    ).toEqual(
      rows([
        ['a', 3, 1, 100],
        ['b', 1, 2, 75],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
  })

  it('counts league seasons by division and the best season', async () => {
    await refreshAchievementTables(t.db)

    expect(
      t.query(
        `select user_id, seasons_gold_or_higher as gold,
           seasons_platinum_or_higher as platinum,
           seasons_diamond_or_higher as diamond, seasons_masters as masters
         from mv_ach_leagues order by user_id`
      )
    ).toEqual([
      { user_id: 'a', gold: 3, platinum: 2, diamond: 1, masters: 1 },
      { user_id: 'b', gold: 1, platinum: 1, diamond: 1, masters: 0 },
      { user_id: 'c', gold: 0, platinum: 0, diamond: 0, masters: 0 },
      { user_id: 'd', gold: 0, platinum: 0, diamond: 0, masters: 0 },
    ])
    expect(
      ranked(
        'mv_ach_leagues',
        'seasons_gold_or_higher',
        'seasons_gold_or_higher_rank',
        'seasons_gold_or_higher_percentile'
      )
    ).toEqual(
      rows([
        ['a', 3, 1, 100],
        ['b', 1, 2, 75],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      ranked(
        'mv_ach_leagues',
        'seasons_diamond_or_higher',
        'seasons_diamond_or_higher_rank',
        'seasons_diamond_or_higher_percentile'
      )
    ).toEqual(
      rows([
        ['a', 1, 1, 100],
        ['b', 1, 1, 100],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      ranked(
        'mv_ach_leagues',
        'seasons_masters',
        'seasons_masters_rank',
        'seasons_masters_percentile'
      )
    ).toEqual(
      rows([
        ['a', 1, 1, 100],
        ['b', 0, 2, 75],
        ['c', 0, 2, 75],
        ['d', 0, 2, 75],
      ])
    )
    // A losing season ranks below no season at all, as in Postgres.
    expect(
      ranked(
        'mv_ach_leagues',
        'largest_league_season_earnings',
        'largest_league_season_earnings_rank',
        'largest_league_season_earnings_percentile'
      )
    ).toEqual(
      rows([
        ['a', 300, 2, 75],
        ['b', 500, 1, 100],
        ['c', -5, 4, 25],
        ['d', 0, 3, 50],
      ])
    )
  })

  it('counts profitable and losing markets and ranks the biggest loss first', async () => {
    await refreshAchievementTables(t.db)

    const pnl = (column: string, rank: string, percentile: string) =>
      ranked('mv_ach_pnl', column, rank, percentile)
    expect(
      pnl(
        'profitable_markets_count',
        'profitable_markets_rank',
        'profitable_markets_percentile'
      )
    ).toEqual(
      rows([
        ['a', 1, 1, 100],
        ['b', 1, 1, 100],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      pnl(
        'unprofitable_markets_count',
        'unprofitable_markets_rank',
        'unprofitable_markets_percentile'
      )
    ).toEqual(
      rows([
        ['a', 1, 1, 100],
        ['b', 1, 1, 100],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      pnl(
        'largest_profitable_trade_value',
        'largest_profitable_trade_rank',
        'largest_profitable_trade_percentile'
      )
    ).toEqual(
      rows([
        ['a', 50, 1, 100],
        ['b', 5, 2, 75],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      pnl(
        'largest_unprofitable_trade_value',
        'largest_unprofitable_trade_rank',
        'largest_unprofitable_trade_percentile'
      )
    ).toEqual(
      rows([
        ['a', -10, 2, 75],
        ['b', -40, 1, 100],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
  })

  it('takes the longest streak from txns and zeroes the cut features', async () => {
    await refreshAchievementTables(t.db)

    expect(
      ranked(
        'mv_ach_txns_achievements',
        'longest_betting_streak',
        'longest_betting_streak_rank',
        'longest_betting_streak_percentile'
      )
    ).toEqual(
      rows([
        ['a', 12, 1, 100],
        ['b', 7, 2, 75],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    const zeroed = rows([
      ['a', 0, 1, 100],
      ['b', 0, 1, 100],
      ['c', 0, 1, 100],
      ['d', 0, 1, 100],
    ])
    expect(
      ranked(
        'mv_ach_txns_achievements',
        'mod_tickets_resolved',
        'mod_tickets_rank',
        'mod_tickets_percentile'
      )
    ).toEqual(zeroed)
    expect(
      ranked(
        'mv_ach_txns_achievements',
        'charity_donated_mana',
        'charity_donated_rank',
        'charity_donated_percentile'
      )
    ).toEqual(zeroed)
  })

  it('ranks creators by public markets, liquidity and traders', async () => {
    await refreshAchievementTables(t.db)

    expect(
      ranked(
        'mv_ach_creator_contracts',
        'total_markets_created',
        'markets_created_rank',
        'markets_created_percentile'
      )
    ).toEqual(
      rows([
        ['a', 1, 1, 100],
        ['b', 1, 1, 100],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      ranked(
        'mv_ach_creator_contracts',
        'total_liquidity_created_markets',
        'liquidity_rank',
        'liquidity_percentile'
      )
    ).toEqual(
      rows([
        ['a', 150, 1, 100],
        ['b', 50, 2, 75],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
    expect(
      ranked(
        'mv_ach_creator_traders',
        'creator_traders',
        'creator_traders_rank',
        'creator_traders_percentile'
      )
    ).toEqual(
      rows([
        ['a', 10, 1, 100],
        ['b', 3, 2, 75],
        ['c', 0, 3, 50],
        ['d', 0, 3, 50],
      ])
    )
  })

  it('ranks the oldest accounts first, in years', async () => {
    await refreshAchievementTables(t.db)

    const ages = ranked(
      'mv_ach_account_age',
      'account_age_years',
      'account_age_rank',
      'account_age_percentile'
    )
    expect(ages).toEqual([
      { user_id: 'a', value: expect.any(Number), rank: 1, percentile: 100 },
      { user_id: 'b', value: expect.any(Number), rank: 3, percentile: 50 },
      { user_id: 'c', value: expect.any(Number), rank: 2, percentile: 75 },
      { user_id: 'd', value: expect.any(Number), rank: 4, percentile: 25 },
    ])
    const years = ages.map(({ value }) => value as number)
    expect(years[0]).toBeCloseTo(3, 5)
    expect(years[1]).toBeCloseTo(1, 5)
    expect(years[2]).toBeCloseTo(2, 5)
    expect(years[3]).toBeCloseTo(0.5, 5)
  })

  it('replaces the previous rows on the next run', async () => {
    await refreshAchievementTables(t.db)
    expect(
      t.query(`select user_id from mv_ach_volume where user_id = 'gone'`)
    ).toEqual([])

    user('e', 0.1)
    for (let i = 0; i < 4; i++) comment('d')
    await refreshAchievementTables(t.db)

    for (const table of TABLES) expect(count(table)).toBe(5)
    expect(
      ranked(
        'mv_ach_comments',
        'number_of_comments',
        'comments_rank',
        'comments_percentile'
      )
    ).toEqual(
      rows([
        ['a', 3, 2, 80],
        ['b', 1, 3, 60],
        ['c', 0, 4, 40],
        ['d', 4, 1, 100],
        ['e', 0, 4, 40],
      ])
    )
  })

  it('leaves the old rows if any table fails to rebuild', async () => {
    await refreshAchievementTables(t.db)
    const before = t.query('select * from mv_ach_volume order by user_id')

    user('e', 0.1)
    t.sqlite.exec(
      `create trigger fail_account_age before insert on mv_ach_account_age
       begin select raise(abort, 'boom'); end`
    )
    await expect(refreshAchievementTables(t.db)).rejects.toThrow('boom')

    expect(t.query('select * from mv_ach_volume order by user_id')).toEqual(
      before
    )
    expect(count('mv_ach_account_age')).toBe(4)
  })
})
