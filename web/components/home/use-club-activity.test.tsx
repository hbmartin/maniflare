// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { APIResponse } from 'common/api/schema'
import { useClubActivity } from './use-club-activity'

type Activity = APIResponse<'get-site-activity'>

const page = vi.hoisted(() => ({
  shown: 0,
  reads: [] as { resolve: (activity: unknown) => void }[],
}))
vi.mock('web/lib/api/api', () => ({
  api: () => new Promise((resolve) => page.reads.push({ resolve })),
}))
vi.mock('web/hooks/use-user', () => ({ usePrivateUser: () => ({ id: 'me', blockedUserIds: [] }) }))
vi.mock('web/hooks/use-page-visible', () => ({
  useIsPageVisible: () => true,
  usePageShownCount: () => page.shown,
}))
vi.mock('client-common/hooks/use-api-subscription', () => ({ useApiSubscription: () => {} }))

// Activity told apart by its one bet's id.
const activity = (id: string) => ({ bets: [{ id }] }) as unknown as Activity
const shownBet = (a: Activity | undefined) =>
  (a as unknown as { bets: { id: string }[] }).bets[0].id

test('a read begun on an earlier visit never shows over the next visit’s activity', async () => {
  let shown: Activity | undefined
  function Home(props: { rendered: Activity }) {
    shown = useClubActivity(props.rendered, true)
    return null
  }
  const root = createRoot(document.createElement('div'))
  // Markets, then Following and back: each visit renders with the server's
  // activity, filtered for the Member then.
  const next = activity('next visit')
  await act(async () => root.render(<Home rendered={activity('first visit')} />))
  expect(page.reads).toHaveLength(1)
  await act(async () => root.render(<Home rendered={next} />))
  await act(async () => page.reads[0].resolve(activity('read on the first visit')))
  expect(shownBet(shown)).toBe('next visit')
  // A read begun on this visit shows.
  page.shown++
  await act(async () => root.render(<Home rendered={next} />))
  expect(page.reads).toHaveLength(2)
  await act(async () => page.reads[1].resolve(activity('read on the next visit')))
  expect(shownBet(shown)).toBe('read on the next visit')
  act(() => root.unmount())
})
