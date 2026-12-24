// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import type { User } from 'common/user'
import { Footer } from 'web/components/footer'
import { AuthContext } from 'web/lib/auth/auth-context'
import { ShowInvitesProvider } from 'web/hooks/use-show-invites'
import { AvatarMenu } from './avatar-menu'
import { AvatarMenuPanel } from './avatar-menu-panel'
import { PrimaryNavigation } from './primary-navigation'

const router = vi.hoisted(() => ({
  asPath: '/',
  pathname: '/',
  query: {} as Record<string, string>,
  prefetch: async () => {},
}))
vi.mock('next/router', () => ({ useRouter: () => router }))
const theme = vi.hoisted(() => ({ theme: 'auto', setTheme: vi.fn() }))
vi.mock('web/hooks/use-theme', () => ({ useTheme: () => theme }))
const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => {}), goToSignIn: vi.fn() }))
vi.mock('web/lib/auth/client', () => auth)
vi.mock('web/lib/service/analytics', () => ({
  track: async () => {},
  withTracking: (f: () => unknown) => async () => f(),
}))

const member = { id: 'm', name: 'Ada Lovelace', username: 'ada', balance: 1040 } as User
let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
})

async function mount(node: ReactNode, user: User | null, showInvites = false) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () =>
    root.render(
      <AuthContext.Provider value={user && { user, privateUser: undefined, authLoaded: true }}>
        <ShowInvitesProvider value={showInvites}>{node}</ShowInvitesProvider>
      </AuthContext.Provider>
    )
  )
  return container
}

const destinations = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('li > a, li > button'), (item) => [
    item.textContent,
    item.getAttribute('href'),
    item.getAttribute('aria-current'),
  ])

test('the navigation has five destinations, Club among them, and no More', async () => {
  router.asPath = '/club/leaderboard?period=month'
  const container = await mount(<PrimaryNavigation layout="bottom" className="" />, member)
  assert.deepEqual(destinations(container), [
    ['Markets', '/', null],
    ['My bets', '/me/bets', null],
    ['Create', '/create', null],
    ['Club', '/club', 'page'],
    ['Inbox', '/inbox', null],
  ])
})

test('a Member banned from posting has no Create, and a visitor can only sign in', async () => {
  router.asPath = '/inbox'
  const banned = await mount(<PrimaryNavigation layout="bottom" className="" />, {
    ...member,
    isBannedFromPosting: true,
  })
  assert.deepEqual(
    destinations(banned).map(([name, , current]) => [name, current]),
    [
      ['Markets', null],
      ['My bets', null],
      ['Club', null],
      ['Inbox', 'page'],
    ]
  )
  const visitor = await mount(<PrimaryNavigation layout="bottom" className="" />, null)
  assert.deepEqual(
    destinations(visitor).map(([name]) => name),
    ['Markets', 'Sign in']
  )
})

test('the sidebar adds Invite for a Member who may invite, and the bottom bar keeps to five', async () => {
  router.asPath = '/me/invitations'
  const sidebar = await mount(<PrimaryNavigation layout="sidebar" className="" />, member, true)
  assert.deepEqual(destinations(sidebar), [
    ['Markets', '/', null],
    ['My bets', '/me/bets', null],
    ['Create', '/create', null],
    ['Club', '/club', null],
    ['Inbox', '/inbox', null],
    ['Invite', '/me/invitations', 'page'],
  ])
  const bar = await mount(<PrimaryNavigation layout="bottom" className="" />, member, true)
  assert.deepEqual(
    destinations(bar).map(([name]) => name),
    ['Markets', 'My bets', 'Create', 'Club', 'Inbox']
  )
  const cannot = await mount(<PrimaryNavigation layout="sidebar" className="" />, member, false)
  assert.deepEqual(
    destinations(cannot).map(([name]) => name),
    ['Markets', 'My bets', 'Create', 'Club', 'Inbox']
  )
})

async function openMenu(container: HTMLElement) {
  const button = container.querySelector<HTMLButtonElement>('button[data-avatar-menu]')!
  await act(async () => {
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  return document.querySelector<HTMLElement>('[role="menu"]')
}

const menuItems = (menu: HTMLElement) =>
  Array.from(menu.querySelectorAll('[role="menuitem"]'), (item) => [
    item.textContent,
    item.getAttribute('href'),
  ])

test('the avatar menu opens from the keyboard with the Member’s pages, Theme and Sign out', async () => {
  const container = await mount(<AvatarMenuPanel user={member} layout="sidebar" />, member)
  const button = container.querySelector('button[data-avatar-menu]')!
  assert.match(button.textContent ?? '', /^AL?Ada LovelaceBalance Ṁ1,040/)
  assert.equal(button.getAttribute('aria-haspopup'), 'menu')

  const menu = await openMenu(container)
  assert.ok(menu, 'the menu opens')
  assert.deepEqual(menuItems(menu), [
    ['Your profile', '/ada'],
    ['Performance', '/ada/performance'],
    ['Send mana', '/send-mana'],
    ['Settings', '/settings'],
    ['Auto', null],
    ['Light', null],
    ['Dark', null],
    ['How it works', '/how-it-works'],
    ['Sign out', null],
  ])
  assert.equal(menu.querySelector('[aria-current="true"]')?.textContent, 'Auto')

  const dark = Array.from(menu.querySelectorAll('button')).find((b) => b.textContent === 'Dark')!
  await act(async () => dark.click())
  assert.deepEqual(theme.setTheme.mock.calls, [['dark']])

  const again = await openMenu(container)
  const leave = Array.from(again!.querySelectorAll('button')).find(
    (b) => b.textContent === 'Sign out'
  )!
  await act(async () => leave.click())
  assert.equal(auth.signOut.mock.calls.length, 1)
})

test('Invite follows the Invitation policy and Admin shows only for Admins', async () => {
  const admin = { ...member, role: 'admin' } as User
  const container = await mount(<AvatarMenuPanel user={admin} layout="header" />, admin, true)
  const menu = await openMenu(container)
  const names = menuItems(menu!).map(([name]) => name)
  assert.ok(names.includes('Invite'))
  const adminItem = names.findIndex((name) => name?.endsWith('Admin'))
  assert.ok(adminItem > names.indexOf('How it works'))
  assert.ok(adminItem < names.indexOf('Sign out'))
  assert.equal(menuItems(menu!).find(([name]) => name === 'Invite')?.[1], '/me/invitations')
})

test('the avatar shows as it will while its menu loads', async () => {
  const container = await mount(<AvatarMenu user={member} layout="sidebar" />, member)
  await vi.waitFor(() => {
    assert.ok(container.querySelector('button[data-avatar-menu]'), 'the menu loaded')
  })
  assert.match(container.textContent ?? '', /Ada Lovelace/)
})

test('the footer links How it works and Settings, and Invite when the Member may invite', async () => {
  const links = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('footer a'), (a) => [
      a.textContent,
      a.getAttribute('href'),
    ])
  const invites = await mount(<Footer />, member, true)
  assert.deepEqual(links(invites), [
    ['How it works', '/how-it-works'],
    ['Settings', '/settings'],
    ['Invite', '/me/invitations'],
  ])
  const none = await mount(<Footer />, member, false)
  assert.deepEqual(
    links(none).map(([name]) => name),
    ['How it works', 'Settings']
  )
})
