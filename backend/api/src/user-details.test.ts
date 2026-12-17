import { describe, expect, it, vi } from 'vitest'

import { sqliteAvailable, testDatabase } from 'shared/test/d1'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/member-money', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/member-money')>()),
  getMoneyRanking: vi.fn(async () => {
    throw new Error('D1 refused the statement')
  }),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn() }),
}))

import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getProfileStats } from './user-details'

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('a profile’s header figures', () => {
  it('still show, without a rank, when the ranking fails', async () => {
    const t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    t.insert('users', {
      id: 'ana',
      username: 'ana',
      data: JSON.stringify({ id: 'ana', username: 'ana' }),
      balance: 1050,
      total_deposits: 1000,
    })
    const stats = await (getProfileStats as (props: { userId: string }) => Promise<unknown>)({
      userId: 'ana',
    })
    expect(stats).toEqual({
      bettingProfit: 50,
      profitRank: null,
      rankedCount: 0,
      marketsCreated: 0,
      calibrationMarkets: 0,
    })
  })
})
