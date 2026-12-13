import { describe, it, expect, beforeEach, vi } from 'vitest'

import { deliverMovementDigest } from 'shared/email/movement-digests'
import { getEnv } from 'shared/runtime/context'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { expireLimitOrders } from './expire-limit-orders'
import { getBetsWithFilter } from './supabase/bets'
import { getUnfilledBets } from 'api/helpers/bets'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// SQLite uses a partial index only when the query's WHERE has the index's
// own terms: `is_filled = 0` doesn't imply the index's `is_filled = false`.
// An expression index is used only for the same expression, so
// `data ->> '$.x'` misses an index on `data ->> 'x'`. These run the queries
// the code sends and check their plans.
describeSqlite('query plans', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  /** The plan of each statement the call sent that mentions `marker`. */
  const plansOf = async (marker: string, call: () => Promise<unknown>) => {
    const before = t.calls.length
    await t.run(call)
    const sqls = t.calls
      .slice(before)
      .flat()
      .filter((sql) => sql.includes(marker))
    expect(sqls.length).toBeGreaterThan(0)
    return sqls.map((sql) =>
      t
        .query<{ detail: string }>(`explain query plan ${sql}`)
        .map((r) => r.detail)
        .join(' | ')
    )
  }

  it('finds expired limit orders by the expiring orders index', async () => {
    const [plan] = await plansOf('expires_at <', () => expireLimitOrders())
    expect(plan).toContain('contract_bets_expiring_limit_orders')
  })

  it("checks the member's other digests by index when claiming a delivery", async () => {
    const deliver = () =>
      deliverMovementDigest({ ...getEnv(), EMAIL_DELIVERY: 'log' }, 'digest')
    // Whether a newer digest replaced it, or an older one went out recently.
    const [drop] = await plansOf("set state = 'failed'", deliver)
    expect(drop).toContain('movement_digests_user_id_day (user_id=? AND day>?)')
    expect(drop).toContain('movement_digests_user_id_day (user_id=? AND day<?)')
    // Claim and deadline lookups both scope live sends to this member.
    const [claim] = await plansOf('returning email_job', deliver)
    const [deadline] = await plansOf('as older_sending_at', deliver)
    for (const plan of [claim, deadline]) {
      expect(plan).toContain(
        'movement_digests_user_id_day (user_id=? AND day<?)'
      )
    }
  })

  it("finds a market's open limit orders by a limit order index", async () => {
    for (const plan of [
      ...(await plansOf('is_filled', () => getUnfilledBets(t.db, 'c1'))),
      ...(await plansOf('is_filled', () =>
        getBetsWithFilter(t.db, { contractId: 'c1', kinds: 'open-limit' })
      )),
    ])
      expect(plan).toMatch(
        /^SEARCH contract_bets USING INDEX contract_bets_contract_(open_)?limit_orders/
      )
  })
})
