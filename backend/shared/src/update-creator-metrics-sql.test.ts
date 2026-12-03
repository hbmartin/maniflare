import { DAY_MS, HOUR_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { updateCreatorMetricsCore } from './update-creator-metrics-core'

jest.mock('shared/supabase/init', () => ({
  ...jest.requireActual('shared/supabase/init'),
  createSupabaseDirectClient: jest.fn(),
}))
jest.mock('shared/utils', () => ({
  ...jest.requireActual('shared/utils'),
  log: Object.assign(jest.fn(), { error: jest.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The creator metrics job on the D1 schema: which creators it picks, their
// totals over their markets, and the traders on them by period.
describeSqlite('creator metrics SQL', () => {
  let t: TestDatabase
  const NOW = Date.now()

  beforeEach(() => {
    t = testDatabase()
    jest.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    for (const id of ['alice', 'u1', 'u2'])
      t.insert('users', { id, name: id, username: id, data: {} })
  })

  it("records a creator's totals and counts each trader once per period", async () => {
    t.insert('contracts', {
      id: 'm1',
      view_count: 7,
      data: {
        id: 'm1',
        creatorId: 'alice',
        outcomeType: 'BINARY',
        closeTime: NOW + DAY_MS,
        volume: 50,
        uniqueBettorCount: 2,
        collectedFees: { creatorFee: 1.5 },
      },
    })
    const bets: [string, number][] = [
      ['u1', HOUR_MS],
      ['u1', 2 * HOUR_MS],
      ['u2', 3 * DAY_MS],
    ]
    for (const [i, [userId, ago]] of bets.entries())
      t.insert('contract_bets', {
        bet_id: `b${i}`,
        contract_id: 'm1',
        created_time: NOW - ago,
        data: { id: `b${i}`, userId, contractId: 'm1', amount: 10 },
      })

    await t.run(() => updateCreatorMetricsCore())

    expect(
      t.query(
        `select user_id, views, volume, unique_bettors, fees_earned
         from creator_portfolio_history`
      )
    ).toEqual([
      {
        user_id: 'alice',
        views: 7,
        volume: 50,
        unique_bettors: 2,
        fees_earned: 1.5,
      },
    ])
    const [alice] = t.query<{ data: string }>(
      `select data from users where id = 'alice'`
    )
    expect(JSON.parse(alice.data).creatorTraders).toEqual({
      daily: 1,
      weekly: 2,
      monthly: 2,
      allTime: 2,
    })
  })
})
