// @vitest-environment happy-dom

import { afterEach, beforeEach, test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act, type ReactNode, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useNotifications } from 'client-common/hooks/use-notifications'
import type { Notification } from 'common/notification'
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
  notificationRequests = 0
  navigation.pathname = '/home'
  clearPersistentLocalState()
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/api/get-notifications')) notificationRequests++
    return new Response(JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')]), {
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
})

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  globalThis.fetch = realFetch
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
  // Lets the fetched notifications land and render.
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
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

test('the incremental cursor comes from the cached list', () => {
  const after: (string | null)[] = []
  globalThis.fetch = (input) => {
    after.push(new URL(String(input), window.location.origin).searchParams.get('after'))
    return new Promise(() => {})
  }
  const first = document.createElement('div')
  const firstRoot = createRoot(first)
  roots.push(firstRoot)
  localStorage.setItem('latest-notification-time-u1', '500')
  renderAs(firstRoot, first, [], { user, privateUser })

  const second = document.createElement('div')
  const secondRoot = createRoot(second)
  roots.push(secondRoot)
  localStorage.setItem(
    'unseen-notifications-u1',
    JSON.stringify([{ ...unseen('regular', 'Regular'), createdTime: 200 }])
  )
  renderAs(secondRoot, second, [], { user, privateUser })
  assert.deepEqual(after, [null, '200'])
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
  await act(async () => pending.resolve(Response.json([unseen('old', 'Old')])))
  assert.equal(getPersistentLocalState('unseen-notifications-u1'), null)
  assert.equal(getPersistentLocalState('unseen-notifications-u2'), null)
  assert.equal(getPersistentLocalState('unseen-notifications-'), null)
  assert.equal(log.at(-1), '')
})

// Each request for notifications, by the cursor it sent.
function recordCursors() {
  const first = unseen('a', 'First')
  const cursors: (string | null)[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin)
    if (url.pathname.endsWith('/get-notifications')) cursors.push(url.searchParams.get('after'))
    return Response.json([first])
  }) as typeof fetch
  return { cursors, latest: String(first.createdTime) }
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))

test('the bell loads what is new on each page', async () => {
  const { cursors, latest } = recordCursors()
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  renderAs(root, container, [], { user, privateUser })
  await settle()
  navigation.pathname = '/browse'
  renderAs(root, container, [], { user, privateUser })
  await settle()
  assert.deepEqual(cursors, [null, latest])
})

test('the bell loads what is new when the page comes back into view', async () => {
  const { cursors, latest } = recordCursors()
  let hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  try {
    const container = document.createElement('div')
    const root = createRoot(container)
    roots.push(root)
    renderAs(root, container, [], { user, privateUser })
    await settle()
    hidden = true
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    assert.deepEqual(cursors, [null])
    hidden = false
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    assert.deepEqual(cursors, [null, latest])
  } finally {
    delete (document as { hidden?: boolean }).hidden
  }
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
  await render(true)
  await settle()
  // Once the member leaves the page, a new notification reaches only the bell.
  await render(false)
  act(() =>
    ClosedSocket.current.onmessage?.({
      data: JSON.stringify({
        type: 'broadcast',
        topic: 'user-notifications/u1',
        data: { notification: unseen('new', 'New') },
      }),
    })
  )
  assert.equal(container.querySelector('.bg-primary-500')?.textContent, '3')
  assert.deepEqual(
    getPersistentLocalState<Notification[]>('notifications-u1')?.map((n) => n.id),
    ['regular', 'older']
  )
})
