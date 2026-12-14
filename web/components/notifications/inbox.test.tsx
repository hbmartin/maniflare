// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

import { useGroupedNotifications } from 'client-common/hooks/use-notifications'
import type { Notification } from 'common/notification'
import type { User } from 'common/user'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { clearPersistentLocalState } from 'web/lib/util/persistent-local'

type Broadcast = { topic: string; data: Record<string, unknown> }
const subscriptions = vi.hoisted(() => [] as ((message: Broadcast) => void)[])
vi.mock('client-common/hooks/use-api-subscription', () => ({
  useApiSubscription: (opts: { onBroadcast: (message: Broadcast) => void }) => {
    subscriptions.push(opts.onBroadcast)
  },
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
    current = useGroupedNotifications(user, fetchNotifications, usePersistentLocalState, true)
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
    current = useGroupedNotifications(user, async () => notices, usePersistentLocalState, true)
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
