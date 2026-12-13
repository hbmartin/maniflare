import { describe, it, expect, beforeEach, vi } from 'vitest'

import { DAY_MS, MINUTE_MS } from 'common/util/time'
import type { SupabaseDirectClientTimeout } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { calculateImportanceScore } from './importance-score'

vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn(), warn: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The scoring job's own SQL on the D1 schema: the markets it picks, the
// day's discussion, likes, traders and voters, and the score write.
// importance-score.test.ts covers the scoring arithmetic.
describeSqlite('importance score SQL', () => {
  let t: TestDatabase
  const NOW = Date.now()

  const user = (id: string, isBot = false) =>
    t.insert('users', { id, username: id, data: {}, is_bot: isBot })
  const contract = (id: string, data: Record<string, unknown>) =>
    t.insert('contracts', {
      id,
      data: {
        id,
        slug: id,
        question: id,
        token: 'MANA',
        visibility: 'public',
        creatorId: 'creator',
        mechanism: 'cpmm-1',
        outcomeType: 'BINARY',
        createdTime: NOW - 2 * DAY_MS,
        closeTime: NOW + 30 * DAY_MS,
        prob: 0.5,
        probChanges: { day: 0, week: 0, month: 0 },
        uniqueBettorCount: 3,
        volume: 100,
        volume24Hours: 30,
        lastUpdatedTime: NOW - DAY_MS,
        ...data,
      },
    })
  const score = (id: string) =>
    t.query<{ importance_score: number; freshness_score: number }>(
      `select importance_score, freshness_score from contracts where id = '${id}'`
    )[0]

  beforeEach(() => {
    t = testDatabase()
    user('creator')
    user('u1')
    user('u2')
    user('bot', true)
  })

  it('scores a market people trade, like and discuss today', async () => {
    contract('hot', { lastBetTime: NOW - MINUTE_MS })
    contract('cold', { lastBetTime: NOW - 20 * DAY_MS })
    for (const [i, userId] of ['u1', 'u2', 'bot'].entries())
      t.insert('contract_bets', {
        bet_id: `b${i}`,
        contract_id: 'hot',
        created_time: NOW - MINUTE_MS,
        data: {
          id: `b${i}`,
          userId,
          contractId: 'hot',
          amount: 10,
          shares: 20,
        },
      })
    t.insert('user_reactions', {
      user_id: 'u1',
      content_id: 'hot',
      content_type: 'contract',
      content_owner_id: 'creator',
      created_time: NOW - MINUTE_MS,
    })
    t.insert('contract_comments', {
      contract_id: 'hot',
      comment_id: 'c1',
      data: { id: 'c1', userId: 'u2', createdTime: NOW - MINUTE_MS },
    })

    await t.run(() =>
      calculateImportanceScore(t.db as unknown as SupabaseDirectClientTimeout)
    )

    // Both are scored; today's activity puts the hot one ahead.
    expect(score('hot').importance_score).toBeGreaterThan(
      score('cold').importance_score
    )
    expect(score('hot').freshness_score).toBeGreaterThan(
      score('cold').freshness_score
    )
  })
})
