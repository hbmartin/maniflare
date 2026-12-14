import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { getSourceUrl, type Notification, type UnseenNotification } from 'common/notification'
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

  it('returns the entire unseen badge snapshot for the caller', async () => {
    const viewer = await member('badge-viewer')
    const input = Array.from({ length: 31 }, (_, i) => `notice-${i}`)
    for (const id of input) await notify(viewer, id, { createdTime: now, sourceContractId: id })
    await notify(viewer, 'pinned', { createdTime: now - 1, markedAsRead: false })
    await notify(viewer, 'seen', { createdTime: now, isSeen: true })
    await notify(alice, 'someone-elses', { createdTime: now })
    const snapshot = () =>
      apiCall(viewer, 'get-unseen-notifications', {}).then((res) => json<UnseenNotification[]>(res))

    const rows = await snapshot()
    expect(ids(rows).sort()).toEqual([...input, 'pinned'].sort())
    expect(rows.every((row) => row.userId === viewer.id)).toBe(true)
    expect(rows.find((row) => row.id === input[0])).toEqual({
      id: input[0],
      userId: viewer.id,
      reason: 'all_comments_on_my_markets',
      createdTime: now,
      sourceContractId: input[0],
    })
    await json(await apiCall(viewer, 'markallnotifications', {}))
    expect(await snapshot()).toEqual([])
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
