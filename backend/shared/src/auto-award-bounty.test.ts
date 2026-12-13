import { describe, it, expect, beforeEach, vi } from 'vitest'

import { DAY_MS } from 'common/util/time'
import { awardBounty } from 'shared/bounty'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { autoAwardBounty } from '../../scheduler/src/jobs/auto-award-bounty'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/bounty', () => ({ awardBounty: vi.fn() }))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn(), warn: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The hourly payout of auto-bounties to liked comments.
describeSqlite('auto-award-bounty', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    vi.mocked(awardBounty).mockReset()
  })

  it('pays the other awards when one fails, then reports the failure', async () => {
    t.insert('contracts', {
      id: 'q',
      data: {
        id: 'q',
        outcomeType: 'BOUNTIED_QUESTION',
        bountyLeft: 1000,
        isAutoBounty: true,
        creatorId: 'asker',
        createdTime: Date.now() - DAY_MS,
      },
    })
    for (const [id, userId] of [
      ['c1', 'banned'],
      ['c2', 'helper'],
    ])
      t.insert('contract_comments', {
        contract_id: 'q',
        comment_id: id,
        likes: 1,
        data: { id, userId, createdTime: Date.now() },
      })
    vi.mocked(awardBounty)
      .mockRejectedValueOnce(new Error('User is banned'))
      .mockResolvedValue({} as never)

    await expect(
      t.run(() =>
        autoAwardBounty({ runId: 'bounty-run', startedAt: Date.now() })
      )
    ).rejects.toThrow('1 bounty awards failed')
    expect(vi.mocked(awardBounty).mock.calls.map(([a]) => a.toUserId)).toEqual([
      'banned',
      'helper',
    ])
  })
  it('commits a successful award once across retries with another award failing', async () => {
    const real = await vi.importActual<typeof import('shared/bounty')>(
      'shared/bounty'
    )
    vi.mocked(awardBounty).mockImplementation(real.awardBounty)
    const startedAt = Date.now()
    for (const id of ['asker', 'blocked-asker', 'helper']) {
      t.insert('users', {
        id,
        username: id,
        data: id === 'blocked-asker' ? { isBannedFromPosting: true } : {},
      })
    }
    for (const [id, creatorId] of [
      ['eligible', 'asker'],
      ['blocked', 'blocked-asker'],
    ]) {
      t.insert('contracts', {
        id,
        data: {
          id,
          creatorId,
          outcomeType: 'BOUNTIED_QUESTION',
          mechanism: 'none',
          bountyLeft: 1000,
          isAutoBounty: true,
          createdTime: startedAt - 3 * DAY_MS,
        },
      })
      t.insert('contract_comments', {
        contract_id: id,
        comment_id: id,
        likes: 1,
        data: { id, contractId: id, userId: 'helper', createdTime: startedAt },
      })
    }

    const run = () =>
      t.run(() => autoAwardBounty({ runId: 'same-attempt', startedAt }))
    await expect(run()).rejects.toThrow('1 bounty awards failed')
    await expect(run()).rejects.toThrow('1 bounty awards failed')
    expect(
      t.query("select amount from txns where category = 'BOUNTY_AWARDED'")
    ).toEqual([{ amount: 50 }])
    expect(t.query("select balance from users where id = 'helper'")).toEqual([
      { balance: 50 },
    ])
    expect(
      t.query(
        "select data ->> 'bountyLeft' as left from contracts where id = 'eligible'"
      )
    ).toEqual([{ left: 950 }])
  })
})
