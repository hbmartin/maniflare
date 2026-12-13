import { describe, it, expect, beforeEach, vi } from 'vitest'

import { DAY_MS, HOUR_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { cleanOldNotifications } from '../../scheduler/src/jobs/clean-old-notifications'
import { resetBettingStreaksInternal } from '../../scheduler/src/jobs/reset-betting-streaks'
import { unbanUsers } from '../../scheduler/src/jobs/unban-users'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The small scheduler jobs' SQL on the D1 schema.
describeSqlite('scheduler job SQL', () => {
  let t: TestDatabase
  const NOW = Date.now()
  const userData = (id: string) =>
    JSON.parse(
      t.query<{ data: string }>(`select data from users where id = '${id}'`)[0]
        .data
    )

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('uses a freeze for a missed day, or resets the streak', async () => {
    const user = (id: string, data: Record<string, unknown>) => {
      t.insert('users', { id, username: id, data: { id, ...data } })
      t.insert('private_users', {
        id,
        data: {
          id,
          notificationPreferences: {
            betting_streaks: ['browser'],
            opt_out_all: [],
          },
        },
      })
    }
    user('frozen', {
      currentBettingStreak: 5,
      streakForgiveness: 2,
      lastBetTime: NOW - 2 * DAY_MS,
    })
    user('reset', {
      currentBettingStreak: 3,
      streakForgiveness: 0,
      lastBetTime: NOW - 2 * DAY_MS,
    })
    user('fresh', {
      currentBettingStreak: 4,
      streakForgiveness: 1,
      lastBetTime: NOW - HOUR_MS,
    })

    await t.run(() => resetBettingStreaksInternal())

    expect(userData('frozen')).toMatchObject({
      currentBettingStreak: 5,
      streakForgiveness: 1,
      lastStreakFreezeTime: expect.any(Number),
    })
    expect(userData('reset')).toMatchObject({ currentBettingStreak: 0 })
    expect(userData('fresh')).toMatchObject({
      currentBettingStreak: 4,
      streakForgiveness: 1,
    })
    const notified = t.query<{ user_id: string; data: string }>(
      `select user_id, data from user_notifications`
    )
    expect(notified.map((n) => n.user_id)).toEqual(['frozen'])
    expect(JSON.parse(notified[0].data).data).toMatchObject({
      streak: 5,
      freezesRemaining: 1,
    })
  })

  it('ends expired bans', async () => {
    t.insert('user_bans', {
      user_id: 'u1',
      ban_type: 'posting',
      end_time: NOW - HOUR_MS,
    })
    t.insert('user_bans', {
      user_id: 'u1',
      ban_type: 'trading',
      end_time: NOW + DAY_MS,
    })
    t.insert('user_bans', { user_id: 'u1', ban_type: 'marketControl' })

    await t.run(() => unbanUsers())

    expect(
      t.query(
        `select ban_type, ended_by, ended_at > ${NOW - 1} as ended
         from user_bans order by id`
      )
    ).toEqual([
      { ban_type: 'posting', ended_by: 'system', ended: 1 },
      { ban_type: 'trading', ended_by: null, ended: null },
      { ban_type: 'marketControl', ended_by: null, ended: null },
    ])
  })

  it('keeps each User to their newest 1000 notifications', async () => {
    for (let i = 0; i < 1003; i++)
      t.insert('user_notifications', {
        user_id: 'busy',
        notification_id: `n${i}`,
        data: { id: `n${i}`, createdTime: NOW - i * 1000 },
      })
    t.insert('user_notifications', {
      user_id: 'calm',
      notification_id: 'c',
      data: { id: 'c', createdTime: 0 },
    })

    await t.run(() => cleanOldNotifications())

    const left = t.query<{ user_id: string; n: number }>(
      `select user_id, count(*) as n
       from user_notifications group by user_id order by user_id`
    )
    expect(left.map((r) => [r.user_id, r.n])).toEqual([
      ['busy', 1000],
      ['calm', 1],
    ])
    expect(
      t.query(
        `select notification_id from user_notifications
         where notification_id in ('n999', 'n1000')`
      )
    ).toEqual([{ notification_id: 'n999' }])
  })
})
