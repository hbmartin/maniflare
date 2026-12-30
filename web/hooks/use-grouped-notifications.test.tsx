// @vitest-environment happy-dom

import { test } from 'vitest'
import assert from 'node:assert/strict'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { useGroupedNotifications } from 'client-common/hooks/use-notifications'
import type { Notification } from 'common/notification'
import type { User } from 'common/user'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { clearPersistentLocalState } from 'web/lib/util/persistent-local'

// A socket that never opens: these tests are about the fetched list.
class ClosedSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = ClosedSocket.CONNECTING
  close() {
    this.readyState = ClosedSocket.CLOSED
  }
  send() {}
}
;(globalThis as { WebSocket?: unknown }).WebSocket = ClosedSocket

const user = { id: 'g1', username: 'g1', balance: 0 } as User
const notification = (id: string, createdTime: number) =>
  ({
    id,
    userId: user.id,
    createdTime,
    isSeen: false,
    reason: 'comment_on_your_contract',
    sourceType: 'comment',
    sourceContractId: id,
    sourceTitle: id,
  }) as unknown as Notification

test('groups the notifications again only when the list changes', async () => {
  clearPersistentLocalState()
  const results: ReturnType<typeof useGroupedNotifications>[] = []
  let rerender = () => {}
  function Notifications() {
    const [, setTick] = useState(0)
    rerender = () => setTick((t) => t + 1)
    results.push(
      useGroupedNotifications(
        user,
        async () => [notification('a', 2), notification('b', 1)],
        usePersistentLocalState,
        true,
        'UTC'
      )
    )
    return null
  }

  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Notifications />))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const loaded = results.at(-1)!
  assert.deepEqual(
    loaded.groupedNotifications?.flatMap((g) => g.notifications.map((n) => n.id)),
    ['a', 'b']
  )

  act(() => rerender())
  act(() => rerender())
  assert.equal(results.at(-1), loaded)
  act(() => root.unmount())
})

test("lists a followed Member's new market under New markets when its rules mention you", async () => {
  clearPersistentLocalState()
  const mention = (id: string, createdTime: number, data?: Notification['data']) => ({
    ...notification(id, createdTime),
    reason: 'tagged_user' as const,
    sourceType: 'contract' as const,
    data,
  })
  let grouped: ReturnType<typeof useGroupedNotifications> | undefined
  function Notifications() {
    grouped = useGroupedNotifications(
      user,
      async () => [mention('followed', 2, { isNewFromFollowedUser: true }), mention('edit', 1)],
      usePersistentLocalState,
      true,
      'UTC'
    )
    return null
  }

  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Notifications />))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const ids = (groups?: { notifications: Notification[] }[]) =>
    groups?.flatMap((g) => g.notifications.map((n) => n.id))
  assert.deepEqual(ids(grouped?.groupedNewMarketNotifications), ['followed'])
  assert.deepEqual(ids(grouped?.groupedMentionNotifications), ['followed', 'edit'])
  act(() => root.unmount())
})
