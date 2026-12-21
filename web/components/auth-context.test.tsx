// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'

import type { User } from 'common/user'
import { useUser } from 'web/hooks/use-user'
import { AuthProvider } from './auth-context'

// The two reads of the signed-in User a page starts with, answered when the
// test says.
const reads = vi.hoisted(() => ({}) as Record<string, (user: object) => void>)
vi.mock('web/lib/api/api', () => ({
  api: (path: string) =>
    path === 'me/private'
      ? Promise.resolve({ id: 'ann' })
      : new Promise((resolve) => (reads[path] = resolve)),
}))
vi.mock('client-common/hooks/use-api-subscription', () => ({ useApiSubscription: () => {} }))
vi.mock('web/lib/auth/client', () => ({ goToOnboarding: vi.fn(), leaveDeadSession: vi.fn() }))

const ME = 'me'
const REALTIME = 'user/by-id/:id'
const read = (birthday: string, birthdayRevision: number, bio: string) =>
  ({ id: 'ann', balance: 100, birthday, birthdayRevision, bio }) as User

beforeEach(() => localStorage.clear())

async function page() {
  let user: User | null | undefined
  function Profile() {
    user = useUser()
    return null
  }
  const root = createRoot(document.createElement('div'))
  onTestFinished(() => act(() => root.unmount()))
  await act(async () =>
    root.render(
      <AuthProvider serverUser={read('03-05', 1, 'as the page loaded')}>
        <Profile />
      </AuthProvider>
    )
  )
  const answer = (path: string, user: User) => act(async () => reads[path](user))
  return { answer, user: () => user }
}

test.each([
  ['the first load', ME, REALTIME],
  ['the realtime read', REALTIME, ME],
])('a newer birthday from %s stays when the other read lands late', async (_, first, late) => {
  const { answer, user } = await page()
  await answer(first, read('06-10', 3, 'first'))
  expect(user()).toMatchObject({ birthday: '06-10', bio: 'first' })
  // Read before June 10 was saved. The rest of it is still taken.
  await answer(late, read('04-05', 2, 'late'))
  expect(user()).toMatchObject({ birthday: '06-10', birthdayRevision: 3, bio: 'late' })
})

test('a later read replaces the profile whole, with a newer birthday or a cleared field', async () => {
  const { answer, user } = await page()
  await answer(ME, read('04-05', 2, 'first'))
  const { bio: _, ...withoutBio } = read('', 3, '')
  await answer(REALTIME, withoutBio as User)
  expect(user()).toEqual(withoutBio)
})
