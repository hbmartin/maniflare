import 'web/lib/util/test-dom'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { act, type ReactNode, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import type { PrivateUser, User } from 'common/user'
import { AuthContext } from 'web/components/auth-context'
import {
  NotificationsIcon,
  UnseenNotificationsProvider,
} from 'web/components/notifications-icon'
import { clearPersistentLocalState } from 'web/lib/util/persistent-local'

// A socket that never opens: the icons subscribe to live notifications, and
// these tests are about the fetch.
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

const user = { id: 'u1', username: 'u1', balance: 0 } as User
const privateUser = { id: 'u1' } as PrivateUser
const unseen = (id: string, title: string) => ({
  id,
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
  clearPersistentLocalState()
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/api/get-notifications')) notificationRequests++
    return new Response(
      JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')]),
      { headers: { 'content-type': 'application/json' } }
    )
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
      <NotificationsIcon solid />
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
  auth: { user: User; privateUser: PrivateUser }
) {
  act(() =>
    root.render(
      <AuthContext.Provider value={{ ...auth, authLoaded: true }}>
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
    'notifications-u1',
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
    'notifications-u1',
    JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')])
  )
  localStorage.setItem('notifications-u2', JSON.stringify([]))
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
  localStorage.setItem('notifications-seen-time', String(Date.now() - 10_000))
  localStorage.setItem(
    'notifications-u1',
    JSON.stringify([unseen('a', 'First'), unseen('b', 'Second')])
  )
  const old = (id: string, title: string) => ({
    ...unseen(id, title),
    createdTime: Date.now() - 100_000,
  })
  localStorage.setItem(
    'notifications-u2',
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
