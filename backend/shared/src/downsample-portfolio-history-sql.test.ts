import { describe, it, expect, beforeEach, vi } from 'vitest'

import { DAY_MS, HOUR_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { downsamplePortfolioHistory } from './downsample-portfolio-history'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('portfolio history downsampling', () => {
  let t: TestDatabase
  const NOW = Date.now()
  // Midnight UTC, 40 days ago.
  const OLD_DAY = NOW - (NOW % DAY_MS) - 40 * DAY_MS

  const point = (ts: number, balance: number) =>
    t.insert('user_portfolio_history', {
      user_id: 'u1',
      ts,
      balance,
      investment_value: 0,
      total_deposits: 100,
      loan_total: 0,
      // Snapshots from before profit stopped being written still carry it.
      profit: balance - 100,
    })

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    t.insert('users', {
      id: 'u1',
      username: 'u1',
      created_time: NOW - 90 * DAY_MS,
      data: { lastBetTime: NOW - DAY_MS },
    })
  })

  it('averages old busy days into six-hour points and archives the rest', async () => {
    // Hourly points for a whole old day: 24 become 4.
    for (let h = 0; h < 24; h++) point(OLD_DAY + h * HOUR_MS, 100 + h)
    // An old quiet day and a recent busy day stay as they are.
    for (let h = 0; h < 3; h++) point(OLD_DAY - DAY_MS + h * HOUR_MS, 50)
    for (let h = 0; h < 10; h++) point(NOW - 2 * DAY_MS + h * HOUR_MS, 70)

    await t.run(() => downsamplePortfolioHistory())

    const busy = t.query<{ ts: number; balance: number; profit: number }>(
      `select ts, balance, profit from user_portfolio_history
       where ts >= ${OLD_DAY} and ts < ${OLD_DAY + DAY_MS} order by ts`
    )
    expect(busy).toEqual([
      { ts: OLD_DAY, balance: 102.5, profit: 2.5 },
      { ts: OLD_DAY + 6 * HOUR_MS, balance: 108.5, profit: 8.5 },
      { ts: OLD_DAY + 12 * HOUR_MS, balance: 114.5, profit: 14.5 },
      { ts: OLD_DAY + 18 * HOUR_MS, balance: 120.5, profit: 20.5 },
    ])
    const count = (sql: string) => t.query<{ n: number }>(`select count(*) as n ${sql}`)[0].n
    expect(count(`from user_portfolio_history`)).toBe(4 + 3 + 10)
    expect(count(`from user_portfolio_history_archive`)).toBe(24)
    expect(count(`from portfolios_processed where user_id = 'u1'`)).toBe(1)

    // Revisited only after a week.
    point(OLD_DAY + 30 * 60 * 1000, 0)
    await t.run(() => downsamplePortfolioHistory())
    expect(count(`from user_portfolio_history_archive`)).toBe(24)
  })
})
