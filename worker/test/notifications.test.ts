import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  getSourceUrl,
  unseenNotificationGroupKey,
  type Notification,
  type UnseenNotification,
} from 'common/notification'
import { HOUR_MS } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, seed, type Member } from './helpers'

// The notifications domain through the Worker: listing a User's
// notifications with the unread ones pinned, marking them seen or read, the
// notification settings, and dismissing a Mod's alert. The steps share one
// database and run in order.

const now = Date.now()
const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T
const ids = (ns: { id: string }[]) => ns.map((n) => n.id)

beforeAll(captureLogs)

describe('notifications', () => {
  let alice: Member
  let bob: Member

  const notify = (
    who: Member,
    id: string,
    props: Partial<Notification> & { createdTime: number }
  ) =>
    seed('user_notifications', {
      user_id: who.id,
      notification_id: id,
      data: {
        id,
        userId: who.id,
        reason: 'all_comments_on_my_markets',
        sourceType: 'comment',
        sourceUpdateType: 'created',
        sourceId: id,
        sourceUserName: 'x',
        sourceUserUsername: 'x',
        sourceUserAvatarUrl: '',
        sourceText: '',
        isSeen: false,
        ...props,
      },
    })
  const stored = (who: Member, id: string) =>
    one<{ data: string }>(
      `select data from user_notifications where user_id = ? and notification_id = ?`,
      who.id,
      id
    ).then((r) => JSON.parse(r.data) as Notification)
  const list = (who: Member, props: Record<string, unknown> = {}) =>
    apiCall(who, 'get-notifications', props).then((r) => json<Notification[]>(r))

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice')
    bob = await member('bob')
    // A pinned notification (kept until it's marked as read), two older
    // ones and a newer one, and one of alice's.
    await notify(bob, 'pinned', {
      createdTime: now - 3 * HOUR_MS,
      markedAsRead: false,
    })
    await notify(bob, 'old', { createdTime: now - 2 * HOUR_MS })
    await notify(bob, 'seen', { createdTime: now - HOUR_MS, isSeen: true })
    await notify(bob, 'new', { createdTime: now - HOUR_MS / 2 })
    await notify(alice, 'hers', { createdTime: now - HOUR_MS })
  })

  it("lists a User's notifications newest first, pinned ones always", async () => {
    expect(ids(await list(bob))).toEqual(['new', 'seen', 'old', 'pinned'])
    expect(ids(await list(bob, { limit: 1 }))).toEqual(['new', 'pinned'])
    expect(ids(await list(bob, { after: now - HOUR_MS - 5 * 60 * 1000 }))).toEqual([
      'new',
      'seen',
      'pinned',
    ])
  })

  const badgeCount = (who: Member, seenAfter = 0, timeZone = 'UTC') =>
    apiCall(who, 'get-unseen-notifications', { mode: 'count', seenAfter, timeZone }).then((res) =>
      json<{ count: number }>(res)
    )

  it('counts unseen groups across tied pages and keeps the legacy response bounded', async () => {
    const viewer = await member('badge_viewer')
    for (let i = 0; i < 29; i++)
      await notify(viewer, `notice-${i}`, { createdTime: now, sourceContractId: `market-${i}` })
    // All duplicates sort ahead of the distinct groups at the same timestamp.
    for (let i = 0; i < 145; i++)
      await notify(viewer, `z-duplicate-${i}`, { createdTime: now, sourceContractId: 'one-market' })
    await notify(viewer, 'seen', { createdTime: now, isSeen: true })
    expect(await badgeCount(viewer)).toEqual({ count: 30 })
    expect(await badgeCount(alice)).toEqual({ count: 1 })

    await notify(viewer, 'pinned', { createdTime: now - 1, markedAsRead: false })
    expect(await badgeCount(viewer)).toEqual({ count: 31 })
    expect(await badgeCount(viewer, now - 1)).toEqual({ count: 30 })
    expect(await badgeCount(viewer, now)).toEqual({ count: 0 })

    const rows = await apiCall(viewer, 'get-unseen-notifications').then((res) =>
      json<UnseenNotification[]>(res)
    )
    expect(rows).toHaveLength(128)
    expect(
      rows.every((row) => row.userId === viewer.id && row.sourceContractId === 'one-market')
    ).toBe(true)
    expect(ids(rows)).toEqual(
      Array.from({ length: 145 }, (_, i) => `z-duplicate-${i}`)
        .sort()
        .reverse()
        .slice(0, 128)
    )
    await json(await apiCall(viewer, 'markallnotifications', {}))
    expect(await badgeCount(viewer)).toEqual({ count: 0 })
  })

  it('groups notices by the browser calendar day across midnight and DST', async () => {
    const viewer = await member('badge_zone')
    const times = [
      '2026-11-01T06:59:59.999Z', // October 31 in Los Angeles
      '2026-11-01T07:00:00.000Z',
      '2026-11-01T08:30:00.000Z', // 01:30 before fall-back
      '2026-11-01T09:30:00.000Z', // 01:30 after fall-back
    ]
    for (const time of times)
      await notify(viewer, time, { createdTime: Date.parse(time), sourceContractId: 'same-market' })
    await notify(viewer, 'movement', {
      createdTime: Date.parse(times[2]),
      reason: 'market_movements',
    })
    await notify(viewer, 'followed', {
      createdTime: Date.parse(times[3]),
      reason: 'contract_from_followed_user',
    })
    // The movement and the new market are lines of their own, as the Inbox
    // shows them: a day's notices group by reason, not all together.
    expect(await badgeCount(viewer, 0, 'America/Los_Angeles')).toEqual({ count: 4 })
    expect(await badgeCount(viewer)).toEqual({ count: 3 })
    // A zone the Worker doesn't know counts by UTC days, rather than failing.
    expect(await badgeCount(viewer, 0, 'bogus')).toEqual({ count: 3 })
  })

  it('keeps day-only groups distinct from ordinary notices with no market', async () => {
    const viewer = await member('badge_group_kinds')
    const createdTime = Date.parse('2026-08-03T12:00:00Z')
    await notify(viewer, 'movement', {
      createdTime,
      reason: 'market_movements',
      sourceContractId: 'first-market',
    })
    await notify(viewer, 'followed-market', {
      createdTime,
      reason: 'contract_from_followed_user',
      sourceContractId: 'second-market',
    })
    await notify(viewer, 'follower', { createdTime, reason: 'on_new_follow' })
    await notify(viewer, 'invitation', { createdTime, reason: 'invitee_joined' })

    const expectBadgeGroups = async (count: number) => {
      const rows = await apiCall(viewer, 'get-unseen-notifications').then((res) =>
        json<UnseenNotification[]>(res)
      )
      const keys = new Set(rows.map((row) => unseenNotificationGroupKey(row, 'same-day')))
      expect(keys.size).toBe(count)
      expect(await badgeCount(viewer)).toEqual({ count })
    }
    await expectBadgeGroups(3)

    // The market and title are separate fields even when their concatenations match.
    await notify(viewer, 'first-market', { createdTime, sourceContractId: 'ab', sourceTitle: 'c' })
    await notify(viewer, 'second-market', { createdTime, sourceContractId: 'a', sourceTitle: 'bc' })
    await expectBadgeGroups(5)
  })

  it("counts a day's Transfers as one group, whatever title they were stored with", async () => {
    const viewer = await member('badge_transfers')
    const createdTime = Date.parse('2026-08-05T12:00:00Z')
    const transfer = { createdTime, sourceType: 'user', reason: 'mana_payment_received' } as const
    await notify(viewer, 'old-title', { ...transfer, sourceTitle: 'User payments' })
    await notify(viewer, 'new-title', { ...transfer, sourceTitle: 'Transfers' })
    expect(await badgeCount(viewer)).toEqual({ count: 1 })
  })

  it("counts a day's mana bonuses as one group, as the Inbox shows them", async () => {
    const viewer = await member('badge_bonuses')
    const createdTime = Date.parse('2026-08-04T12:00:00Z')
    const bonus = (id: string, props: Partial<Notification>) =>
      notify(viewer, id, {
        createdTime,
        sourceType: 'bonus',
        reason: 'unique_bettors_on_your_contract',
        ...props,
      })
    await bonus('first-bonus', { sourceContractId: 'first-market' })
    await bonus('second-bonus', { sourceContractId: 'second-market' })
    await notify(viewer, 'quest', {
      createdTime,
      sourceType: 'quest_reward',
      reason: 'quest_payout',
    })
    // A comment on a market a bonus came from is its own line.
    await notify(viewer, 'comment', { createdTime, sourceContractId: 'first-market' })

    const rows = await apiCall(viewer, 'get-unseen-notifications').then((res) =>
      json<UnseenNotification[]>(res)
    )
    expect(new Set(rows.map((row) => unseenNotificationGroupKey(row, 'same-day'))).size).toBe(2)
    expect(await badgeCount(viewer)).toEqual({ count: 2 })
  })

  it('groups notices by local day under each offset the zone used since', async () => {
    const viewer = await member('badge_seasons')
    for (const time of [
      '2026-07-01T06:59:59.999Z', // June 30 in Los Angeles (PDT)
      '2026-07-01T07:00:00.000Z', // July 1
      '2026-12-01T07:59:59.999Z', // November 30 (PST)
      '2026-12-01T08:00:00.000Z', // December 1
    ])
      await notify(viewer, time, { createdTime: Date.parse(time), sourceContractId: 'one-market' })
    expect(await badgeCount(viewer, 0, 'America/Los_Angeles')).toEqual({ count: 4 })
    expect(await badgeCount(viewer)).toEqual({ count: 2 })
  })

  it('marks notifications read', async () => {
    await json(await apiCall(bob, 'mark-notification-read', { notificationId: 'pinned' }))
    expect((await stored(bob, 'pinned')).markedAsRead).toBe(true)
    expect(ids(await list(bob, { limit: 1 }))).toEqual(['new'])

    await json(
      await apiCall(bob, 'mark-notifications-read', {
        notificationIds: ['old', 'seen', 'hers'],
      })
    )
    expect((await stored(bob, 'old')).markedAsRead).toBe(true)
    // Only the caller's own.
    expect((await stored(alice, 'hers')).markedAsRead).toBeUndefined()
    await json(await apiCall(bob, 'mark-notifications-read', { notificationIds: [] }))
  })

  it('marks the notifications a User opens seen, and only theirs', async () => {
    await json(await apiCall(bob, 'mark-notifications-seen', { notificationIds: ['old', 'hers'] }))
    expect((await stored(bob, 'old')).isSeen).toBe(true)
    expect((await stored(bob, 'new')).isSeen).toBe(false)
    expect((await stored(alice, 'hers')).isSeen).toBe(false)
    await json(await apiCall(bob, 'mark-notifications-seen', { notificationIds: [] }))
  })

  it("marks all of a User's notifications seen", async () => {
    await json(await apiCall(bob, 'markallnotifications', {}))
    for (const id of ['pinned', 'old', 'seen', 'new'])
      expect((await stored(bob, id)).isSeen).toBe(true)
    expect((await stored(alice, 'hers')).isSeen).toBe(false)

    await json(await apiCall(alice, 'mark-all-notifications-new', {}))
    expect((await stored(alice, 'hers')).isSeen).toBe(true)
  })

  it('shows and links to the current username on an existing notification', async () => {
    await notify(bob, 'follow', {
      createdTime: now,
      reason: 'on_new_follow',
      sourceType: 'follow',
      sourceId: alice.id,
      sourceUserName: 'Former name',
      sourceUserUsername: 'alice',
    })
    await notify(bob, 'snapshot', {
      createdTime: now,
      sourceUserName: 'Former name',
      sourceUserUsername: 'alice',
    })
    await json(await apiCall(alice, 'me/update', { username: 'alice_new' }))
    const notifications = await list(bob)
    const follow = notifications.find((n) => n.id === 'follow')!
    expect(follow).toMatchObject({
      sourceUserName: 'alice_new',
      sourceUserUsername: 'alice_new',
    })
    expect(getSourceUrl(follow)).toBe('/alice_new')
    expect(notifications.find((n) => n.id === 'snapshot')).toMatchObject({
      sourceUserName: 'alice',
      sourceUserUsername: 'alice',
    })
  })

  it('changes where a kind of notification goes', async () => {
    const destinations = () =>
      one<{ data: string }>(`select data from private_users where id = ?`, bob.id).then(
        (r) => JSON.parse(r.data).notificationPreferences?.all_comments_on_my_markets
      )
    const set = (medium: string, enabled: boolean) =>
      apiCall(bob, 'update-notif-settings', {
        type: 'all_comments_on_my_markets',
        medium,
        enabled,
      })
    await json(await set('email', false))
    expect(await destinations()).toEqual(['browser'])
    // Concurrent toggles keep each other's change.
    await Promise.all([set('email', true), set('browser', false)].map((r) => r.then(json)))
    expect(await destinations()).toEqual(['email'])
    await json(
      await apiCall(bob, 'update-notif-settings', {
        type: 'no_such_kind',
        medium: 'email',
        enabled: true,
      }),
      400
    )
  })

  it("dismisses a User's own active Mod alerts", async () => {
    await seed('user_bans', [
      { id: 1, user_id: bob.id, ban_type: 'modAlert', reason: 'Be nice' },
      { id: 2, user_id: bob.id, ban_type: 'modAlert', reason: 'Really' },
      { id: 3, user_id: alice.id, ban_type: 'modAlert', reason: 'You too' },
    ])
    const dismiss = (who: Member, alertId?: number) =>
      apiCall(who, 'dismiss-mod-alert', alertId ? { alertId } : {})
    await json(await dismiss(bob, 3), 400)
    await json(await dismiss(bob, 1))
    await json(await dismiss(bob, 1), 400)
    await json(await dismiss(bob))
    await json(await dismiss(bob), 400)
    const ended = await one<{ n: number }>(
      `select count(*) as n from user_bans where ended_by = ? and ended_at is not null`,
      bob.id
    )
    expect(ended.n).toBe(2)
  })
})
