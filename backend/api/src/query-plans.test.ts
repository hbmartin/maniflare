import { beforeEach, describe, expect, it, vi } from 'vitest'

import { format } from 'shared/db/format'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { testDatabase, type TestDatabase } from 'shared/test/d1'
import { seedMarket, seedUser } from 'shared/test/market-fixtures'
import { getTxnsMain } from './get-txns'
import { LATEST_BETTORS_SQL } from './market-row-details'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

// The reads that migration 0028's indexes are for, planned on the real
// schema: each reads its index in order and stops, rather than sorting the
// table.

let t: TestDatabase
beforeEach(() => {
  t = testDatabase()
  vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
})

const plan = (sql: string) =>
  t.query<{ detail: string }>('explain query plan ' + sql).map((row) => row.detail)

describe('Admin → Transactions', () => {
  it('reads the newest page from txns_created_time without sorting', async () => {
    const before = t.calls.length
    await t.run(() => getTxnsMain({ offset: 0, limit: 50 }, { uid: 'admin', role: 'admin' }))
    const [sql] = t.calls[before]
    const details = plan(sql)
    expect(details).toContainEqual(expect.stringContaining('USING INDEX txns_created_time'))
    expect(details.join('\n')).not.toContain('TEMP B-TREE')
  })
})

describe('a market row’s latest bettors', () => {
  const metric = (contractId: string, userId: string, lastBetTime: number) =>
    t.insert('user_contract_metrics', {
      user_id: userId,
      contract_id: contractId,
      data: { userId, contractId, lastBetTime },
      total_shares_yes: 1,
      total_shares_no: 0,
    })

  it('reads each market’s few newest from its index', () => {
    const details = plan(format(LATEST_BETTORS_SQL, [['m1', 'm2']]))
    expect(details).toContainEqual(
      expect.stringContaining('USING COVERING INDEX user_contract_metrics_latest_bettors')
    )
    // Only the handful of rows it returns are sorted, never a market's bettors.
    expect(details.filter((d) => d.includes('TEMP B-TREE'))).toEqual([
      'USE TEMP B-TREE FOR ORDER BY',
    ])
  })

  it('names the three latest per market, newest first, the later row first on a tie', async () => {
    for (const id of ['m1', 'm2']) seedMarket(t, { id })
    for (const id of ['a', 'b', 'c', 'd', 'e']) seedUser(t, id)
    metric('m1', 'a', 10)
    metric('m1', 'b', 40)
    metric('m1', 'c', 30)
    metric('m1', 'd', 20)
    metric('m2', 'a', 5)
    metric('m2', 'e', 5)
    const rows = await t.db.manyOrNone<{ contract_id: string; username: string }>(
      LATEST_BETTORS_SQL,
      [['m1', 'm2', 'none']]
    )
    expect(rows.map((r) => [r.contract_id, r.username])).toEqual([
      ['m1', 'b'],
      ['m1', 'c'],
      ['m1', 'd'],
      ['m2', 'e'],
      ['m2', 'a'],
    ])
  })
})
