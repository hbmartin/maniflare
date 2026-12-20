// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, test, vi } from 'vitest'

import { monthOf, type ClubLeaderboard } from 'common/club-leaderboard'
import { ClubLeaderboardView } from './club-leaderboard'

const state = vi.hoisted(() => ({
  topic: undefined as { id: string; slug: string; name: string } | undefined,
  hasTopics: true as boolean | undefined,
  showInvites: false,
  requests: [] as unknown[],
}))

vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: 'me', username: 'me' }) }))
vi.mock('web/hooks/use-show-invites', () => ({ useShowInvites: () => state.showInvites }))
vi.mock('web/lib/member-timezone', () => ({ useMemberTimezone: () => 'UTC' }))
vi.mock('web/hooks/use-topic-from-router', () => ({
  useTopicFromRouter: () => ({
    topic: state.topic,
    setTopicSlug: () => {},
    topicLoading: false,
  }),
}))
vi.mock('web/hooks/use-api-getter', () => ({
  useAPIGetter: (_path: string, props: unknown) => {
    state.requests.push(props)
    return { data: undefined, error: undefined, loading: props !== undefined, refresh: () => {} }
  },
}))
vi.mock('web/components/topics/topic-selector', () => ({
  TopicPillSelector: () => <button type="button">All topics</button>,
}))
vi.mock('web/components/topics/no-topics', () => ({
  useClubHasTopics: () => state.hasTopics,
  NoTopicsYet: () => (
    <button type="button" disabled>
      No topics yet
    </button>
  ),
}))
vi.mock('web/components/widgets/avatar', () => ({ Avatar: () => null }))

const board: ClubLeaderboard = {
  since: null,
  entries: [
    { userId: 'a', username: 'alice', score: 50, rank: 1, hasBets: true, rankChange: 2 },
    { userId: 'me', username: 'me', score: 0, rank: 2, hasBets: true, rankChange: null },
    {
      userId: 'n',
      username: 'a_member_with_a_very_long_username',
      score: 0,
      rank: 2,
      hasBets: false,
      rankChange: -1,
    },
  ],
}

function render(initial: ClubLeaderboard = board) {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
    state.topic = undefined
    state.hasTopics = true
    state.showInvites = false
    state.requests = []
  })
  act(() => root.render(<ClubLeaderboardView initial={initial} />))
  return host
}

test('lists every Member, linking each name to their profile', () => {
  const host = render()
  const rows = [...host.querySelectorAll('ol[aria-label="Leaderboard"] > li')]
  assert.equal(rows.length, 3)
  const links = rows.map((r) => r.querySelector('a')?.getAttribute('href'))
  assert.deepEqual(links, ['/alice', '/me', '/a_member_with_a_very_long_username'])
  assert.match(rows[2].textContent ?? '', /no bets yet/)
  assert.doesNotMatch(rows[1].textContent ?? '', /no bets yet/)
  assert.match(rows[0].textContent ?? '', /up 2 this week/)
  assert.match(rows[2].textContent ?? '', /down 1 this week/)
  // The default view comes from the server: nothing to load.
  assert.deepEqual(state.requests, [undefined])
})

test('shows the Member their rank, and an Invite button when they can invite', () => {
  state.showInvites = true
  const host = render()
  assert.match(host.textContent ?? '', /Your rank\s*Betting profit\s*#2 of 3/)
  const invite = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Invite')
  assert.equal(invite?.getAttribute('href'), '/me/invitations')
})

test('ranks a topic by Betting profit, all time only', () => {
  state.topic = { id: 't1', slug: 'rain', name: 'Rain' }
  const host = render()
  const radio = (name: string) =>
    [...host.querySelectorAll('[role="radio"]')].find((b) => b.textContent === name)!
  assert.equal(radio('This month').getAttribute('aria-disabled'), 'true')
  assert.equal(radio('Total gain').getAttribute('aria-disabled'), 'true')
  assert.deepEqual(state.requests.at(-1), { kind: 'profit', period: 'all-time', topicId: 't1' })
  assert.match(host.textContent ?? '', /Betting profit on Rain markets:/)
  assert.match(host.textContent ?? '', /isn’t split by topic/)
})

test('lists a Member with no figure for the period last, and counts only the ranked', () => {
  const host = render({
    since: null,
    entries: [
      ...board.entries,
      { userId: 'h', username: 'hal', score: null, rank: null, hasBets: true, rankChange: null },
    ],
  })
  const rows = [...host.querySelectorAll('ol[aria-label="Leaderboard"] > li')]
  assert.match(rows[3].textContent ?? '', /no history for this period/)
  assert.match(rows[3].textContent ?? '', /^–/)
  assert.match(host.textContent ?? '', /Your rank\s*Betting profit\s*#2 of 3/)
})

test('offers a disabled "No topics yet" when the Club has none', () => {
  state.hasTopics = false
  const host = render()
  const none = [...host.querySelectorAll('button')].find((b) => b.textContent === 'No topics yet')
  assert.equal(none?.disabled, true)
})

// Last: the view chosen stays for later mounts.
test('loads the other views', () => {
  const host = render()
  const radio = (name: string) =>
    [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === name)!
  act(() => radio('Total gain').click())
  act(() => radio('This month').click())
  assert.deepEqual(state.requests.at(-1), {
    kind: 'total-gain',
    period: 'month',
    month: monthOf(new Date(), 'UTC'),
    timeZone: 'UTC',
  })
  assert.equal(radio('This month').getAttribute('aria-checked'), 'true')
})
