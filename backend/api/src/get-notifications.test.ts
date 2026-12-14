import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { getUnseenNotifications } from './get-notifications'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const DAY = 86_400_000
const start = Date.parse('2026-12-01T00:00:00Z')

describe.skipIf(!sqliteAvailable)('the unseen notification count', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  const notify = (count: number, notice: (i: number) => Record<string, unknown>) =>
    t.insert(
      'user_notifications',
      Array.from({ length: count }, (_, i) => ({
        user_id: 'viewer',
        notification_id: `notice-${i}`,
        data: {
          id: `notice-${i}`,
          userId: 'viewer',
          reason: 'all_comments_on_my_markets',
          isSeen: false,
          ...notice(i),
        },
      }))
    )

  // The count, and how many D1 round trips it took.
  const badge = async (timeZone = 'UTC') => {
    const before = t.calls.length
    const result = await t.run(() =>
      getUnseenNotifications(
        { mode: 'count', seenAfter: 0, timeZone },
        { uid: 'viewer' } as never,
        new Request('https://example.test/api/get-unseen-notifications')
      )
    )
    return { ...result, queries: t.calls.length - before }
  }

  it('counts thousands of notices in a few groups in two queries', async () => {
    // Ten UTC days of comments on two markets, the shape that used to page.
    const spacing = (10 * DAY) / 3000
    notify(3000, (i) => ({ createdTime: start + i * spacing, sourceContractId: `market-${i % 2}` }))
    expect(await badge()).toEqual({ count: 20, queries: 2 })
    // The same ten days touch eleven Los Angeles days.
    expect(await badge('America/Los_Angeles')).toEqual({ count: 22, queries: 2 })
  })

  it('stops one group past the badge limit', async () => {
    notify(500, (i) => ({ createdTime: start + i, sourceContractId: `market-${i}` }))
    expect(await badge()).toEqual({ count: 31, queries: 2 })
  })

  it('reads nothing more when there is nothing unseen', async () => {
    expect(await badge()).toEqual({ count: 0, queries: 1 })
  })

  it('counts by UTC days in a zone this runtime does not know', async () => {
    // 23:00 and 01:00 UTC: two UTC days, one Los Angeles day.
    notify(2, (i) => ({
      createdTime: start + DAY + (i ? 1 : -1) * 3_600_000,
      sourceContractId: 'm',
    }))
    expect(await badge('America/Los_Angeles')).toEqual({ count: 1, queries: 2 })
    expect(await badge('Not/A_Zone')).toEqual({ count: 2, queries: 2 })
  })
})
