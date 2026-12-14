// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import { useFollowedRefresh, type FollowedView } from './use-followed-refresh'

const server = vi.hoisted(() => ({
  topics: ['b', 'a'],
  follows: { totalCount: 2, newest: 'm2' },
  calls: [] as string[],
}))
vi.mock('web/lib/api/api', () => ({
  api: async (path: string) => {
    server.calls.push(path)
    if (path === 'get-my-group-roles') return server.topics.map((groupId) => ({ groupId }))
    if (path === 'get-watched-markets')
      return {
        totalCount: server.follows.totalCount,
        contracts: server.follows.newest ? [{ id: server.follows.newest }] : [],
      }
    throw new Error('Unexpected ' + path)
  },
}))

afterEach(() => {
  server.topics = ['b', 'a']
  server.follows = { totalCount: 2, newest: 'm2' }
  server.calls.length = 0
})

function Probe(props: {
  prefix: string
  view: FollowedView | undefined
  visible: boolean
  refresh: () => boolean
}) {
  useFollowedRefresh({
    persistPrefix: props.prefix,
    memberId: 'member',
    view: props.view,
    visible: props.visible,
    ready: true,
    refresh: props.refresh,
  })
  return null
}

async function show(prefix: string, view: FollowedView, refresh: () => boolean) {
  const root = createRoot(document.createElement('div'))
  const render = (visible: boolean) =>
    act(async () =>
      root.render(<Probe prefix={prefix} view={view} visible={visible} refresh={refresh} />)
    )
  await render(true)
  return {
    // The tab hides and comes back.
    returnToTab: async () => {
      await render(false)
      await render(true)
    },
    close: () => act(() => root.unmount()),
  }
}

test('Followed topics start again only after the member’s Topics change', async () => {
  const refresh = vi.fn(() => true)
  const page = await show('followed', 'followed', refresh)
  await page.returnToTab()
  assert.equal(refresh.mock.calls.length, 0)
  await page.close()

  // Back to an unchanged list keeps it.
  const back = await show('followed', 'followed', refresh)
  assert.equal(refresh.mock.calls.length, 0)

  server.topics = ['a', 'b', 'c']
  await back.returnToTab()
  assert.equal(refresh.mock.calls.length, 1)
  await back.returnToTab()
  assert.equal(refresh.mock.calls.length, 1)
  await back.close()
})

test('a refresh the list could not take is tried again', async () => {
  const refresh = vi.fn(() => false)
  const page = await show('declined', 'followed', refresh)
  server.topics = ['a']
  await page.returnToTab()
  await page.returnToTab()
  assert.equal(refresh.mock.calls.length, 2)
  refresh.mockReturnValue(true)
  await page.returnToTab()
  await page.returnToTab()
  assert.equal(refresh.mock.calls.length, 3)
  await page.close()
})

test('Following starts again after a market is followed or unfollowed', async () => {
  const refresh = vi.fn(() => true)
  const page = await show('following', 'following', refresh)
  assert.deepEqual(server.calls, ['get-watched-markets'])
  await page.returnToTab()
  assert.equal(refresh.mock.calls.length, 0)

  // A bet follows a new market.
  server.follows = { totalCount: 3, newest: 'm3' }
  await page.returnToTab()
  assert.equal(refresh.mock.calls.length, 1)

  // An older one is unfollowed.
  server.follows = { totalCount: 2, newest: 'm3' }
  await page.returnToTab()
  assert.equal(refresh.mock.calls.length, 2)
  await page.close()
})
