// @vitest-environment happy-dom

import { afterEach, beforeEach, test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act, type ReactNode, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useNotifications } from 'client-common/hooks/use-notifications'
import { unseenNotificationGroupKey, type Notification } from 'common/notification'
import { dateTimeFormat } from 'common/util/intl'
import type { PrivateUser, User } from 'common/user'
import { AuthContext } from 'web/lib/auth/auth-context'
import { NotificationsIcon, UnseenNotificationsProvider } from 'web/components/notifications-icon'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { clearPersistentLocalState, getPersistentLocalState } from 'web/lib/util/persistent-local'

// A socket that never opens: the icons subscribe to live notifications, and
// these tests are about the fetch.
class ClosedSocket {
  static current: ClosedSocket
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = ClosedSocket.CONNECTING
  onmessage?: (event: { data: string }) => void
  constructor() {
    ClosedSocket.current = this
  }
  close() {
    this.readyState = ClosedSocket.CLOSED
  }
  send() {}
}
;(globalThis as { WebSocket?: unknown }).WebSocket = ClosedSocket

// The page the navigation is on: the bell loads again when it changes.
const navigation = vi.hoisted(() => ({ pathname: '/home' }))
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => navigation.pathname,
}))

const user = { id: 'u1', username: 'u1', balance: 0 } as User
const privateUser = { id: 'u1' } as PrivateUser
const unseen = (id: string, title: string, userId = user.id) => ({
  id,
  userId,
  createdTime: Date.now() - 1000,
  isSeen: false,
  reason: 'comment_on_your_contract',
  sourceContractId: id,
  sourceTitle: title,
})

let notificationRequests = 0
let roots: Root[] = []
const realFetch = globalThis.fetch

beforeEach(() => {
  vi.useFakeTimers()
  notificationRequests = 0
  navigation.pathname = '/home'
  clearPersistentLocalState()
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/api/get-unseen-notifications')) notificationRequests++
    return Response.json({ count: 2 })
  }) as typeof fetch
})

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  globalThis.fetch = realFetch
  vi.useRealTimers()
})

async function mount(node: ReactNode) {
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(
      <AuthContext.Provider value={{ user, privateUser, authLoaded: true }}>
        {node}
      </AuthContext.Provider>
    )
  })
  await advance()
  return container
}

test('the icons under one provider fetch once and show the same count', async () => {
  const container = await mount(
    <UnseenNotificationsProvider>
      <NotificationsIcon />
      <NotificationsIcon />
    </UnseenNotificationsProvider>
  )
  assert.equal(notificationRequests, 1)
  const bubbles = Array.from(container.querySelectorAll('.bg-primary-500'))
  assert.deepEqual(
    bubbles.map((bubble) => bubble.textContent),
    ['2', '2']
  )
})

test('an icon outside a provider counts for itself', async () => {
  const container = await mount(<NotificationsIcon />)
  assert.equal(notificationRequests, 1)
  assert.equal(container.querySelector('.bg-primary-500')?.textContent, '2')
})

// The badges as each commit leaves them: layout effects run after React has
// changed the DOM, before the browser can paint.
function badges(container: HTMLElement) {
  return Array.from(container.querySelectorAll('.bg-primary-500'))
    .map((bubble) => bubble.textContent)
    .join(',')
}
function CommitLog(props: { container: HTMLElement; log: string[] }) {
  useLayoutEffect(() => {
    props.log.push(badges(props.container))
  })
  return null
}

const user2 = { id: 'u2', username: 'u2', balance: 0 } as User
const privateUser2 = { id: 'u2' } as PrivateUser

function renderAs(
  root: Root,
  container: HTMLElement,
  log: string[],
  auth: { user: User; privateUser: PrivateUser; authLoaded?: boolean } | null
) {
  act(() =>
    root.render(
      <AuthContext.Provider value={auth && { ...auth, authLoaded: auth.authLoaded ?? true }}>
        <UnseenNotificationsProvider>
          <NotificationsIcon />
          <CommitLog container={container} log={log} />
        </UnseenNotificationsProvider>
      </AuthContext.Provider>
    )
  )
}

test('a client-side mount shows the cached count on its first commit', () => {
  localStorage.setItem(
    'unseen-notifications-u1',
    JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')])
  )
  // The response never comes: the count is the cached one.
  globalThis.fetch = (() => new Promise(() => {})) as typeof fetch
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  const log: string[] = []
  renderAs(root, container, log, { user, privateUser })
  assert.equal(log[0], '2')
})

test("switching accounts never shows the last account's count", () => {
  localStorage.setItem(
    'unseen-notifications-u1',
    JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')])
  )
  localStorage.setItem('unseen-notifications-u2', JSON.stringify([]))
  globalThis.fetch = (() => new Promise(() => {})) as typeof fetch
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  const log: string[] = []
  renderAs(root, container, log, { user, privateUser })
  assert.equal(log.at(-1), '2')
  const before = log.length
  renderAs(root, container, log, { user: user2, privateUser: privateUser2 })
  assert.deepEqual(log.slice(before), [''])
})

test('a second account with as many unseen notifications counts its own', () => {
  // Seen 10 s ago: the first account's two are newer, the second's older.
  localStorage.setItem('notifications-seen-time-u2', String(Date.now() - 10_000))
  localStorage.setItem(
    'unseen-notifications-u1',
    JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')])
  )
  const old = (id: string, title: string) => ({
    ...unseen(id, title, user2.id),
    createdTime: Date.now() - 100_000,
  })
  localStorage.setItem(
    'unseen-notifications-u2',
    JSON.stringify([old('c', 'Third'), old('d', 'Fourth')])
  )
  globalThis.fetch = (() => new Promise(() => {})) as typeof fetch
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  const log: string[] = []
  renderAs(root, container, log, { user, privateUser })
  assert.equal(log.at(-1), '2')
  renderAs(root, container, log, { user: user2, privateUser: privateUser2 })
  assert.equal(log.at(-1), '')
})

test('an unloaded bell leaves the notification list saved by the page', async () => {
  const data = [
    unseen('regular', 'Regular'),
    { ...unseen('pinned', 'Pinned'), markedAsRead: false },
  ] as Notification[]
  globalThis.fetch = () => new Promise(() => {})
  function NotificationPage() {
    useNotifications(user.id, async () => data, usePersistentLocalState, true)
    return null
  }
  await mount(
    <UnseenNotificationsProvider>
      <NotificationPage />
    </UnseenNotificationsProvider>
  )
  act(() =>
    ClosedSocket.current.onmessage?.({
      data: JSON.stringify({
        type: 'broadcast',
        topic: 'user-notification-status/u1',
        data: { type: 'marked_as_read', notificationIds: ['pinned'] },
      }),
    })
  )
  const saved = getPersistentLocalState<Notification[]>('notifications-u1')
  assert.deepEqual(saved, [data[0], { ...data[1], markedAsRead: true }])
})

test('the first badge preserves 30+ from the Inbox until the server reconciles it', async () => {
  const rows = Array.from({ length: 31 }, (_, i) => unseen(String(i), `Notice ${i}`))
  localStorage.setItem('notifications-u1', JSON.stringify(rows))
  localStorage.setItem('unseen-notifications-u1', JSON.stringify(rows.slice(1)))
  const pending = Promise.withResolvers<Response>()
  globalThis.fetch = () => pending.promise
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  const log: string[] = []
  renderAs(root, container, log, { user, privateUser })
  assert.equal(log[0], '30+')
  await act(async () => pending.resolve(Response.json({ count: 31 })))
  assert.equal(badges(container), '30+')
})

test('a superseded account request cannot update the current notification cache', async () => {
  const pending = Promise.withResolvers<Response>()
  let requests = 0
  globalThis.fetch = () => (++requests === 1 ? pending.promise : new Promise(() => {}))
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  const log: string[] = []
  renderAs(root, container, log, { user, privateUser, authLoaded: false })
  assert.equal(requests, 0)
  renderAs(root, container, log, { user, privateUser })
  assert.equal(requests, 1)
  renderAs(root, container, log, null)
  renderAs(root, container, log, { user: user2, privateUser: privateUser2 })
  await act(async () => pending.resolve(Response.json({ count: 9 })))
  assert.equal(getPersistentLocalState('unseen-notification-count-u1'), null)
  assert.equal(getPersistentLocalState('unseen-notification-count-u2'), null)
  assert.equal(getPersistentLocalState('unseen-notification-count-'), null)
  assert.equal(log.at(-1), '')
})

// The Worker test covers the SQL. The mock keeps the same scope and grouping.
function mockCount(rows: ReturnType<typeof unseen>[]) {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), window.location.origin)
    assert.equal(url.pathname, '/api/get-unseen-notifications')
    assert.equal(url.searchParams.get('mode'), 'count')
    const timeZone = url.searchParams.get('timeZone')!
    const seenAfter = Number(url.searchParams.get('seenAfter'))
    const day = dateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
    notificationRequests++
    const groups = new Set(
      rows
        .filter((n) => n.userId === user.id && !n.isSeen && n.createdTime > seenAfter)
        .map((n) => unseenNotificationGroupKey(n as Notification, day.format(n.createdTime)))
    )
    return Response.json({ count: Math.min(31, groups.size) })
  }
}

function broadcast(topic: string, data: object) {
  act(() =>
    ClosedSocket.current.onmessage?.({
      data: JSON.stringify({ type: 'broadcast', topic: `${topic}/u1`, data }),
    })
  )
}

const advance = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

test('a live notification triggers recovery of an older missed group', async () => {
  const first = { ...unseen('a', 'First'), createdTime: Date.now() - 3000 }
  const missed = { ...unseen('b', 'Missed'), createdTime: Date.now() - 2000 }
  const live = unseen('c', 'Live')
  const rows = [first]
  mockCount(rows)
  const container = await mount(<NotificationsIcon />)
  assert.equal(badges(container), '1')

  rows.push(missed, live)
  broadcast('user-notifications', { notification: live })
  assert.equal(badges(container), '1')
  await advance(500)
  assert.equal(badges(container), '3')
  assert.equal(notificationRequests, 2)
})

test('a resume clears a notification marked seen during a disconnect', async () => {
  const rows = [unseen('a', 'First')]
  mockCount(rows)
  let hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  try {
    const container = await mount(<NotificationsIcon />)
    assert.equal(badges(container), '1')
    hidden = true
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    rows[0] = { ...rows[0], isSeen: true }
    assert.equal(notificationRequests, 1)
    hidden = false
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await advance(500)
    assert.equal(badges(container), '')
    assert.equal(notificationRequests, 2)
  } finally {
    delete (document as { hidden?: boolean }).hidden
  }
})

test('successful snapshots update during continuous live traffic and coalesce trailing work', async () => {
  const requests: ReturnType<typeof Promise.withResolvers<Response>>[] = []
  globalThis.fetch = () => {
    const pending = Promise.withResolvers<Response>()
    requests.push(pending)
    return pending.promise
  }
  const container = await mount(<NotificationsIcon />)
  for (let i = 0; i < 4; i++) {
    broadcast('user-notifications', { notification: unseen('new-' + i, 'New') })
    assert.equal(requests.length, i + 1)
    await act(async () => requests[i].resolve(Response.json({ count: i + 2 })))
    assert.equal(badges(container), String(i + 2))
    await advance(499)
    assert.equal(requests.length, i + 1)
    await advance(1)
    assert.equal(requests.length, i + 2)
  }

  broadcast('user-notification-status', { type: 'marked_as_seen', since: Date.now() })
  await act(async () => requests[4].resolve(Response.json({ count: 5 })))
  await advance(500)
  await act(async () => requests[5].resolve(Response.json({ count: 0 })))
  assert.equal(badges(container), '')
  const cached = getPersistentLocalState<{ count: number }>('unseen-notification-count-u1')
  assert.equal(cached?.count, 0)
})

test('a deadline releases a queued route refresh and ignores the late result', async () => {
  const stalled = Promise.withResolvers<Response>()
  let signal: AbortSignal | null | undefined
  globalThis.fetch = (_input, init) => {
    notificationRequests++
    if (notificationRequests === 1) {
      signal = init?.signal
      return stalled.promise
    }
    return Promise.resolve(Response.json({ count: 2 }))
  }
  const container = await mount(<NotificationsIcon />)
  navigation.pathname = '/browse'
  const root = roots.at(-1)!
  await act(async () =>
    root.render(
      <AuthContext.Provider value={{ user, privateUser, authLoaded: true }}>
        <NotificationsIcon />
      </AuthContext.Provider>
    )
  )
  await advance(9999)
  assert.equal(notificationRequests, 1)
  await advance(1)
  assert.equal(signal?.aborted, true)
  assert.equal(notificationRequests, 2)
  assert.equal(badges(container), '2')
  await act(async () => stalled.resolve(Response.json({ count: 9 })))
  assert.equal(badges(container), '2')
})

test('opening Inbox invalidates an older cutoff before the next badge request', async () => {
  const stalled = Promise.withResolvers<Response>()
  const cutoffs: number[] = []
  globalThis.fetch = (input) => {
    const url = new URL(String(input), window.location.origin)
    cutoffs.push(Number(url.searchParams.get('seenAfter')))
    return cutoffs.length === 1 ? stalled.promise : Promise.resolve(Response.json({ count: 1 }))
  }
  const container = await mount(<NotificationsIcon />)
  const root = roots.at(-1)!
  const show = async (path: string) => {
    navigation.pathname = path
    await act(async () =>
      root.render(
        <AuthContext.Provider value={{ user, privateUser, authLoaded: true }}>
          <NotificationsIcon />
        </AuthContext.Provider>
      )
    )
  }
  const inboxOpened = Date.now()
  await show('/notifications')
  await show('/home')
  await act(async () => stalled.resolve(Response.json({ count: 9 })))
  assert.deepEqual(cutoffs, [0, inboxOpened])
  assert.equal(badges(container), '1')
})

test("the bell never writes over the Notifications page's list", async () => {
  const page = [unseen('regular', 'Regular'), unseen('older', 'Older')] as Notification[]
  function NotificationPage() {
    useNotifications(user.id, async () => page, usePersistentLocalState, true)
    return null
  }
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  const render = (showPage: boolean) =>
    act(async () =>
      root.render(
        <AuthContext.Provider value={{ user, privateUser, authLoaded: true }}>
          <UnseenNotificationsProvider>
            <NotificationsIcon />
            {showPage && <NotificationPage />}
          </UnseenNotificationsProvider>
        </AuthContext.Provider>
      )
    )
  const rows = [unseen('a', 'First'), unseen('b', 'Second')]
  mockCount(rows)
  await render(true)
  await advance()
  // Once the member leaves the page, a new notification reaches only the bell.
  await render(false)
  const newNotification = unseen('new', 'New')
  rows.push(newNotification)
  broadcast('user-notifications', { notification: newNotification })
  await advance(500)
  assert.equal(badges(container), '3')
  assert.deepEqual(
    getPersistentLocalState<Notification[]>('notifications-u1')?.map((n) => n.id),
    ['regular', 'older']
  )
})
