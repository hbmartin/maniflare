// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

import { useGroupedNotifications } from 'client-common/hooks/use-notifications'
import type { Notification } from 'common/notification'
import type { User } from 'common/user'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { clearPersistentLocalState } from 'web/lib/util/persistent-local'
import {
  MarkNotificationSeenContext,
  unseenNotificationIds,
  useMarkNotificationSeen,
} from './mark-notification-seen'
import { NotificationFrame } from './notification-helpers'

type Broadcast = { topic: string; data: Record<string, unknown> }
const subscriptions = vi.hoisted(() => [] as ((message: Broadcast) => void)[])
vi.mock('client-common/hooks/use-api-subscription', () => ({
  useApiSubscription: (opts: { onBroadcast: (message: Broadcast) => void }) => {
    subscriptions.push(opts.onBroadcast)
  },
}))
vi.mock('./notification-dropdown', () => ({
  default: () => <button type="button">Notification options</button>,
}))

test('opening the inbox keeps updates unread and a failed refresh can be retried', async () => {
  clearPersistentLocalState()
  const user = { id: 'inbox', username: 'member' } as User
  const notice = {
    id: 'a',
    userId: user.id,
    createdTime: 100,
    sourceType: 'contract',
    reason: 'contract_from_followed_user',
    sourceTitle: 'Market',
    isSeen: false,
  } as Notification
  let current!: ReturnType<typeof useGroupedNotifications>
  const fetchNotifications = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([notice])
  function Inbox() {
    current = useGroupedNotifications(
      user,
      fetchNotifications,
      usePersistentLocalState,
      true,
      'UTC'
    )
    return null
  }
  const root = createRoot(document.createElement('div'))
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await act(async () => root.render(<Inbox />))
    assert.equal(current.loadFailed, true)
    await act(async () => current.retry())
    assert.equal(current.loadFailed, false)
    assert.equal(current.groupedNotifications?.[0].isSeen, false)
    assert.equal(current.groupedNewMarketNotifications?.[0].isSeen, false)
    act(() => current.markAllAsSeen(99))
    assert.equal(current.groupedNotifications?.[0].isSeen, false)
    act(() => current.markAllAsSeen(100))
    assert.equal(current.groupedNotifications?.[0].isSeen, true)
    assert.equal(current.groupedNewMarketNotifications?.[0].isSeen, true)
  } finally {
    act(() => root.unmount())
    consoleError.mockRestore()
  }
})

test('new markets group by creator, and notifications opened elsewhere turn seen', async () => {
  clearPersistentLocalState()
  const user = { id: 'groups', username: 'member' } as User
  const base = {
    userId: user.id,
    createdTime: 100,
    sourceContractId: 'm',
    sourceTitle: 'Market',
    isSeen: false,
  }
  const notices = [
    { ...base, id: 'new', reason: 'contract_from_followed_user', sourceUserUsername: 'Ann' },
    { ...base, id: 'comment', reason: 'all_comments_on_my_markets', sourceType: 'comment' },
    {
      ...base,
      id: 'other',
      reason: 'contract_from_followed_user',
      sourceContractId: 'n',
      sourceTitle: 'Another',
      sourceUserUsername: 'Ann',
    },
  ] as Notification[]
  let current!: ReturnType<typeof useGroupedNotifications>
  function Inbox() {
    current = useGroupedNotifications(
      user,
      async () => notices,
      usePersistentLocalState,
      true,
      'UTC'
    )
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Inbox />))
    const groups = current.groupedNotifications ?? []
    const ids = groups.map((g) => g.notifications.map((n) => n.id).sort())
    assert.deepEqual(ids.sort(), [['comment'], ['new', 'other']])

    act(() =>
      subscriptions.forEach((onBroadcast) =>
        onBroadcast({
          topic: `user-notification-status/${user.id}`,
          data: { type: 'marked_as_seen', notificationIds: ['comment'] },
        })
      )
    )
    const seen = (current.groupedNotifications ?? []).map((g) => [g.groupedById, g.isSeen])
    assert.deepEqual(
      seen.filter(([, isSeen]) => isSeen).map(([key]) => String(key).includes('Market')),
      [true]
    )
  } finally {
    act(() => root.unmount())
  }
})

test("a day's mana bonuses group together, apart from their markets' other updates", async () => {
  clearPersistentLocalState()
  const user = { id: 'bonuses', username: 'member' } as User
  const at = new Date(2026, 11, 16, 12).getTime()
  const base = { userId: user.id, createdTime: at, isSeen: false }
  const notices = [
    { ...base, id: 'a', sourceType: 'bonus', sourceContractId: 'm', sourceText: '10' },
    { ...base, id: 'b', sourceType: 'bonus', sourceContractId: 'n', sourceText: '15' },
    { ...base, id: 'q', sourceType: 'quest_reward', reason: 'quest_payout', sourceText: '50' },
    { ...base, id: 'c', sourceType: 'comment', sourceContractId: 'm', sourceTitle: 'Market' },
    { ...base, id: 'old', sourceType: 'bonus', createdTime: at - 2 * 86_400_000 },
  ] as Notification[]
  let current!: ReturnType<typeof useGroupedNotifications>
  function Inbox() {
    current = useGroupedNotifications(
      user,
      async () => notices,
      usePersistentLocalState,
      true,
      'UTC'
    )
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Inbox />))
    const groups = (current.groupedNotifications ?? []).map((g) =>
      g.notifications.map((n) => n.id).sort()
    )
    assert.deepEqual(groups.sort(), [['a', 'b', 'q'], ['c'], ['old']])
  } finally {
    act(() => root.unmount())
  }
})

test('an Inbox link submits each unread member once, then retries only a failed batch', async () => {
  const notices = Array.from({ length: 102 }, (_, n) => ({
    id: String(n),
    isSeen: n === 0,
  })) as Notification[]
  const writes: string[][] = []
  let fail = true
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, options) => {
    const { notificationIds } = JSON.parse(String(options?.body))
    writes.push(notificationIds)
    return fail && notificationIds.includes('101')
      ? Response.json({ message: 'Unavailable' }, { status: 503 })
      : Response.json({ success: true })
  })
  const onFailure = vi.fn()
  const host = document.createElement('div')
  const root = createRoot(host)
  function Inbox() {
    const [seen, setSeen] = useState<string[]>([])
    const notification = {
      ...notices[0],
      data: {
        relatedNotifications: notices.map((notice) => ({
          ...notice,
          isSeen: notice.isSeen || seen.includes(notice.id),
        })),
      },
    }
    const markSeen = useMarkNotificationSeen(
      true,
      (ids) => setSeen((current) => [...current, ...ids]),
      onFailure
    )
    return (
      <MarkNotificationSeenContext.Provider value={markSeen}>
        <NotificationFrame
          notification={notification}
          highlighted={unseenNotificationIds(notification).length > 0}
          link="/market"
          icon={<span />}
        >
          Update
        </NotificationFrame>
      </MarkNotificationSeenContext.Provider>
    )
  }

  try {
    await act(async () => root.render(<Inbox />))
    const link = host.querySelector('a')!
    link.addEventListener('click', (event) => event.preventDefault())
    assert.ok(host.textContent?.includes('Unread'))
    await act(async () =>
      link.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    )
    await act(async () => host.querySelector('button')?.click())
    assert.equal(writes.length, 0)

    await act(async () => {
      link.click()
      link.click()
    })
    assert.deepEqual(
      writes.map((batch) => batch.length),
      [100, 1]
    )
    assert.deepEqual(writes[1], ['101'])
    assert.equal(onFailure.mock.calls.length, 1)
    assert.ok(host.textContent?.includes('Unread'))

    fail = false
    await act(async () =>
      link.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    )
    assert.deepEqual(writes[2], ['101'])
    assert.equal(host.textContent?.includes('Unread'), false)
  } finally {
    await act(async () => root.unmount())
    fetch.mockRestore()
  }
})

test("notices group by the calendar day of the Member's timezone, not the device's", async () => {
  clearPersistentLocalState()
  const user = { id: 'zones', username: 'member' } as User
  const base = {
    userId: user.id,
    sourceType: 'comment',
    reason: 'all_comments_on_my_markets',
    sourceContractId: 'm',
    sourceTitle: 'Market',
    isSeen: true,
  }
  const notices = [
    // 11:30pm and 12:30am on either side of midnight in Los Angeles: one UTC day.
    { ...base, id: 'evening', createdTime: Date.parse('2025-12-16T07:30:00Z') },
    { ...base, id: 'morning', createdTime: Date.parse('2025-12-16T08:30:00Z') },
  ] as Notification[]
  const groupsIn = async (timeZone: string) => {
    let current!: ReturnType<typeof useGroupedNotifications>
    function Inbox() {
      current = useGroupedNotifications(
        user,
        async () => notices,
        usePersistentLocalState,
        true,
        timeZone
      )
      return null
    }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(<Inbox />))
      return (current.groupedNotifications ?? []).map((g) => g.notifications.map((n) => n.id))
    } finally {
      act(() => root.unmount())
    }
  }
  assert.deepEqual(await groupsIn('UTC'), [['morning', 'evening']])
  assert.deepEqual(await groupsIn('America/Los_Angeles'), [['morning'], ['evening']])
})

test("a day's Transfers are one group, whatever title each was stored with", async () => {
  clearPersistentLocalState()
  const user = { id: 'transfers', username: 'member' } as User
  const base = {
    userId: user.id,
    createdTime: Date.parse('2025-12-16T12:00:00Z'),
    sourceType: 'user',
    reason: 'mana_payment_received',
    isSeen: false,
  }
  const notices = [
    { ...base, id: 'before', sourceTitle: 'User payments' },
    { ...base, id: 'after', sourceTitle: 'Transfers' },
  ] as Notification[]
  let current!: ReturnType<typeof useGroupedNotifications>
  function Inbox() {
    current = useGroupedNotifications(
      user,
      async () => notices,
      usePersistentLocalState,
      true,
      'UTC'
    )
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Inbox />))
    const groups = (current.groupedNotifications ?? []).map((g) =>
      g.notifications.map((n) => n.id).sort()
    )
    assert.deepEqual(groups, [['after', 'before']])
  } finally {
    act(() => root.unmount())
  }
})

test('the Mentions tab has every comment that names the Member, however it ends', async () => {
  clearPersistentLocalState()
  const user = { id: 'mentioned', username: 'Ada' } as User
  const comment = (id: string, sourceText: string, reason = 'comment_on_contract_you_follow') =>
    ({
      id,
      userId: user.id,
      createdTime: 100,
      sourceType: 'comment',
      reason,
      sourceText,
      // Each in a group of its own.
      sourceTitle: `Market ${id}`,
      sourceContractId: id,
      isSeen: false,
    }) as unknown as Notification
  let current!: ReturnType<typeof useGroupedNotifications>
  const fetchNotifications = vi
    .fn()
    .mockResolvedValue([
      comment('end', 'Ask @Ada'),
      comment('comma', '@ada, you in?'),
      comment('longer', 'Ask @Adam'),
      comment('address', 'ada@ada.test'),
      comment('traders', '@traders it’s closing', 'tagged_all_traders'),
    ])
  function Inbox() {
    current = useGroupedNotifications(
      user,
      fetchNotifications,
      usePersistentLocalState,
      true,
      'UTC'
    )
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Inbox />))
    const ids = current.groupedMentionNotifications
      ?.flatMap((g) => g.notifications)
      .map((n) => n.id)
    assert.deepEqual(ids?.sort(), ['comma', 'end', 'traders'])
  } finally {
    act(() => root.unmount())
  }
})
