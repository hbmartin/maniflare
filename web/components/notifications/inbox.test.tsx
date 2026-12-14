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

vi.mock('client-common/hooks/use-api-subscription', () => ({ useApiSubscription: () => {} }))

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
