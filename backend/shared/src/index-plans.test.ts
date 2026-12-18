import { describe, it, expect, beforeEach, vi } from 'vitest'

import { deliverMovementDigest } from 'shared/email/movement-digests'
import { getEnv } from 'shared/runtime/context'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { expireLimitOrders } from './expire-limit-orders'
import { getBetsWithFilter } from './supabase/bets'
import { getUnfilledBets } from 'api/helpers/bets'
import { rankClubMembers } from 'shared/club-leaderboard'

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
    const deliver = () => deliverMovementDigest({ ...getEnv(), EMAIL_DELIVERY: 'log' }, 'digest')
    // Whether a newer digest replaced it, or an older one went out recently.
    const [drop] = await plansOf("set state = 'failed'", deliver)
    expect(drop).toContain('movement_digests_user_id_day (user_id=? AND day>?)')
    expect(drop).toContain('movement_digests_user_id_day (user_id=? AND day<?)')
    // Claim and deadline lookups both scope live sends to this member.
    const [claim] = await plansOf('returning email_job', deliver)
    const [deadline] = await plansOf('as older_sending_at', deliver)
    for (const plan of [claim, deadline]) {
      expect(plan).toContain('movement_digests_user_id_day (user_id=? AND day<?)')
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

  // A Member who hadn't bet by a cutoff has their whole ledger replayed to it
  // (club-leaderboard.ts). That reads their own rows, never the whole ledger.
  it('replays Total gain from each Member’s own ledger, by index', async () => {
    const since = Date.parse('2026-12-01T00:00:00Z')
    const now = Date.parse('2026-12-20T00:00:00Z')
    // A month's figure and the ranking a week ago each replay the ledger.
    const plans = await plansOf('with standing as materialized', () =>
      rankClubMembers(t.db, { kind: 'total-gain', since, now })
    )
    expect(plans).toHaveLength(2)
    for (const plan of plans) {
      expect(plan).toContain('txns_to_created_time (to_id=? AND created_time<?)')
      expect(plan).toContain('txns_from_created_time (from_id=? AND created_time<?)')
      expect(plan).toContain('contract_liquidity_user_id (user_id=? AND created_time<?)')
      // Only the ranked Members, and their standings, are scanned.
      expect(plan.match(/SCAN \w+/g)).toEqual(['SCAN u', 'SCAN s'])
    }
  })
})
