import { describe, it, expect, beforeEach, vi } from 'vitest'

import { HOUR_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { sendMarketMovementNotifications } from './send-market-movement-notifications'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn(), warn: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The market movement job on the D1 schema: the markets that moved, their
// time-weighted probability before and now, and who follows them and wants
// to hear.
describeSqlite('market movement SQL', () => {
  let t: TestDatabase
  const NOW = Date.now()

  const user = (id: string, movements: string[]) => {
    t.insert('users', { id, username: id, data: {} })
    t.insert('private_users', {
      id,
      data: {
        id,
        notificationPreferences: {
          market_movements: movements,
          opt_out_all: [],
        },
        blockedUserIds: [],
        blockedByUserIds: [],
        blockedContractIds: [],
        blockedGroupSlugs: [],
      },
    })
    t.insert('contract_follows', { contract_id: 'm1', follow_id: id })
  }
  let n = 0
  const bet = (ago: number, probAfter: number) => {
    const id = `b${n++}`
    t.insert('contract_bets', {
      bet_id: id,
      contract_id: 'm1',
      created_time: NOW - ago,
      data: { id, contractId: 'm1', userId: 'trader', amount: 10, probAfter },
    })
  }

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  it('tells followers who want it that a market moved', async () => {
    t.insert('contracts', {
      id: 'm1',
      data: {
        id: 'm1',
        slug: 'm1',
        question: 'Will it rain?',
        creatorId: 'creator',
        creatorUsername: 'creator',
        mechanism: 'cpmm-1',
        outcomeType: 'BINARY',
        visibility: 'public',
        createdTime: NOW - 72 * HOUR_MS,
        lastBetTime: NOW - HOUR_MS,
        prob: 0.7,
      },
    })
    // 30% for the whole day before, then 70% for the last hour and a half.
    bet(30 * HOUR_MS, 0.3)
    bet(1.5 * HOUR_MS, 0.7)
    user('fan', ['browser'])
    user('quiet', [])

    await t.run(() => sendMarketMovementNotifications())

    const records = t.query<{
      user_id: string
      prev_val: number
      new_val: number
    }>(`select user_id, prev_val, new_val from contract_movement_notifications`)
    expect(records).toHaveLength(1)
    expect(records[0].user_id).toBe('fan')
    expect(records[0].prev_val).toBeCloseTo(0.3)
    // Now: 30% for the first half hour of the two, then 70%.
    expect(records[0].new_val).toBeCloseTo(0.6)
    expect(
      t.query(
        `select user_id from user_notifications where data ->> 'reason' = 'market_movements'`
      )
    ).toEqual([{ user_id: 'fan' }])
  })
})
