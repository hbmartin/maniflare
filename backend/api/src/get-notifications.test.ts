import { beforeEach, describe, expect, it, vi } from 'vitest'

import { unseenNotificationGroupKey, type UnseenNotification } from 'common/notification'
import { calendarDay } from 'common/util/dates'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { testDatabase, type TestDatabase } from 'shared/test/d1'
import { getNotifications, getUnseenNotifications } from './get-notifications'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const DAY = 86_400_000
const start = Date.parse('2026-12-01T00:00:00Z')

describe('the unseen notification count', () => {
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

  const unseen = (props: Parameters<typeof getUnseenNotifications>[0]) =>
    t.run(() =>
      getUnseenNotifications(
        props,
        { uid: 'viewer' } as never,
        new Request('https://example.test/api/get-unseen-notifications')
      )
    )

  // The count, and how many D1 round trips it took.
  const badge = async (timeZone = 'UTC') => {
    const before = t.calls.length
    const result = (await unseen({ mode: 'count', seenAfter: 0, timeZone })) as { count: number }
    return { ...result, queries: t.calls.length - before }
  }

  // The count a client works out from the newest unseen notices, as tabs
  // without the server's count do.
  const clientCount = async (timeZone: string) => {
    const rows = (await unseen({ seenAfter: 0, timeZone: 'UTC' })) as UnseenNotification[]
    return new Set(
      rows.map((row) => unseenNotificationGroupKey(row, calendarDay(row.createdTime, timeZone)))
    ).size
  }

  it('groups notices in SQL as the client does, a line each as the Inbox shows them', async () => {
    const day = start + 12 * 3_600_000
    const notices: Record<string, unknown>[] = [
      // A Transfer and a market movement on the same day are two lines, and
      // a Transfer stored under the old title joins the day's Transfers.
      { reason: 'mana_payment_received', sourceType: 'mana_payment', sourceTitle: 'Transfers' },
      { reason: 'mana_payment_received', sourceType: 'mana_payment', sourceTitle: 'User payments' },
      { reason: 'market_movements', sourceContractId: 'm1', sourceTitle: 'One' },
      { reason: 'market_movements', sourceContractId: 'm2', sourceTitle: 'Two' },
      // New markets are a line for each creator.
      { reason: 'contract_from_followed_user', sourceUserId: 'ann', sourceContractId: 'm3' },
      { reason: 'contract_from_followed_user', sourceUserId: 'ann', sourceContractId: 'm4' },
      { reason: 'contract_from_followed_user', sourceUserId: 'bob', sourceContractId: 'm5' },
      // A day's mana bonuses are one line, whatever market they came from.
      { reason: 'unique_bettors_on_your_contract', sourceType: 'bonus', sourceContractId: 'm1' },
      { reason: 'unique_bettors_on_your_contract', sourceType: 'bonus', sourceContractId: 'm2' },
      { reason: 'quest_payout', sourceType: 'quest_reward' },
      // Other notices are a line for each market, apart from its movements.
      { sourceContractId: 'm1', sourceTitle: 'One' },
      { sourceContractId: 'm1', sourceTitle: 'One' },
      { sourceContractId: 'm2', sourceTitle: 'Two' },
      // Notices with no market share a line, apart from the day-only ones.
      { reason: 'on_new_follow' },
      { reason: 'invitee_joined' },
      // The market and title are separate, even when their concatenations match.
      { sourceContractId: 'ab', sourceTitle: 'c' },
      { sourceContractId: 'a', sourceTitle: 'bc' },
    ]
    notify(notices.length + 1, (i) =>
      i < notices.length
        ? { createdTime: day + i, ...notices[i] }
        : // The next day's Transfer is a line of its own.
          { createdTime: day + DAY, reason: 'mana_payment_received', sourceType: 'mana_payment' }
    )
    for (const timeZone of ['UTC', 'America/Los_Angeles']) {
      expect((await badge(timeZone)).count).toBe(11)
      expect(await clientCount(timeZone)).toBe(11)
    }
  })

  it('recovers the same legacy creator for the Inbox, badge and lightweight list', async () => {
    const creators = { 'market-a': 'ann', 'market-b': 'bob', 'market-c': 'cat' }
    for (const [id, creatorId] of Object.entries(creators)) {
      t.insert('contracts', { id, data: { id, creatorId } })
    }
    // Older notices only stored the market; the third names its creator.
    const markets = ['market-a', 'market-b', 'market-a', 'market-c']
    notify(markets.length, (i) => ({
      createdTime: start + i + 1,
      sourceType: 'contract',
      sourceUpdateType: 'created',
      reason: 'contract_from_followed_user',
      sourceContractId: markets[i],
      ...(i === 2 && { sourceUserId: 'ann' }),
    }))

    const result = await t.run(() =>
      getNotifications(
        { limit: 10 },
        { uid: 'viewer' } as never,
        new Request('https://example.test/api/get-notifications')
      )
    )
    const inbox = Array.isArray(result) ? result : result.result
    expect(inbox.map((row) => row.sourceUserId)).toEqual(['cat', 'ann', 'bob', 'ann'])
    const lightweight = (await unseen({ seenAfter: 0, timeZone: 'UTC' })) as UnseenNotification[]
    expect(lightweight.map((row) => row.sourceUserId)).toEqual(['cat', 'ann', 'bob', 'ann'])
    const groups = new Set(
      inbox.map((row) => unseenNotificationGroupKey(row, calendarDay(row.createdTime, 'UTC')))
    )
    expect(groups.size).toBe(3)
    expect((await badge()).count).toBe(groups.size)
    expect(await clientCount('UTC')).toBe(groups.size)
  })

  it('counts thousands of notices in one UTC query or two local-time queries', async () => {
    // Ten UTC days of comments on two markets, the shape that used to page.
    const spacing = (10 * DAY) / 3000
    notify(3000, (i) => ({ createdTime: start + i * spacing, sourceContractId: `market-${i % 2}` }))
    expect(await badge()).toEqual({ count: 20, queries: 1 })
    // The same ten days touch eleven Los Angeles days.
    expect(await badge('America/Los_Angeles')).toEqual({ count: 22, queries: 2 })
  })

  it('stops one group past the badge limit', async () => {
    notify(500, (i) => ({ createdTime: start + i, sourceContractId: `market-${i}` }))
    expect(await badge()).toEqual({ count: 31, queries: 1 })
    expect(await badge('America/Los_Angeles')).toEqual({ count: 31, queries: 2 })
  })

  it('reads nothing more when there is nothing unseen', async () => {
    expect(await badge()).toEqual({ count: 0, queries: 1 })
    expect(await badge('America/Los_Angeles')).toEqual({ count: 0, queries: 1 })
  })

  it('counts by UTC days in a zone this runtime does not know', async () => {
    // 23:00 and 01:00 UTC: two UTC days, one Los Angeles day.
    notify(2, (i) => ({
      createdTime: start + DAY + (i ? 1 : -1) * 3_600_000,
      sourceContractId: 'm',
    }))
    expect(await badge('America/Los_Angeles')).toEqual({ count: 1, queries: 2 })
    expect(await badge('Not/A_Zone')).toEqual({ count: 2, queries: 1 })
  })

  it('only checks the offset at the timestamp of a single old notice', async () => {
    notify(1, () => ({ createdTime: Date.parse('2019-08-01T00:00:00Z') }))
    const formats = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    try {
      expect(await badge()).toEqual({ count: 1, queries: 1 })
      expect(await badge('Not/A_Zone')).toEqual({ count: 1, queries: 1 })
      expect(formats).not.toHaveBeenCalled()
      expect(await badge('America/Los_Angeles')).toEqual({ count: 1, queries: 2 })
      expect(formats).toHaveBeenCalledTimes(1)
    } finally {
      formats.mockRestore()
    }
  })

  it('uses the partial index for both boundary seeks and the actual count query', async () => {
    notify(2, (i) => ({ createdTime: start + i * DAY }))
    expect(await badge('America/Los_Angeles')).toEqual({ count: 2, queries: 2 })
    const indexSeeks = (sql: string) =>
      t
        .query<{ detail: string }>(`explain query plan ${sql}`)
        .filter(({ detail }) =>
          /SEARCH user_notifications USING (?:COVERING )?INDEX user_notifications_unseen_created/.test(
            detail
          )
        )
    const [bounds, count] = t.calls.flat()
    expect(indexSeeks(bounds)).toHaveLength(2)
    expect(indexSeeks(count)).toHaveLength(1)
  })
})
