// @vitest-environment happy-dom

import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { APIRealtimeClient, BroadcastHandler } from 'common/api/websocket-client'
import { useBrowseRefresh } from './use-browse-refresh'

test('refreshes on entry and return, batches new markets and polls only while visible', () => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  })
  let broadcast: BroadcastHandler | undefined
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async (topics: string[], handler: BroadcastHandler) => {
      assert.deepEqual(topics, ['global/new-contract'])
      broadcast = handler
    }
  )
  const unsubscribe = vi
    .spyOn(APIRealtimeClient.prototype, 'unsubscribe')
    .mockImplementation(async () => {})
  const container = document.createElement('div')
  const root = createRoot(container)
  let refreshes = 0
  function Probe({ visible }: { visible: boolean }) {
    useBrowseRefresh(true, visible, () => refreshes++)
    return null
  }
  const render = (visible: boolean) => act(() => root.render(<Probe visible={visible} />))
  const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms))
  const marketCreated = () =>
    broadcast?.({ type: 'broadcast', topic: 'global/new-contract', data: {} })

  try {
    render(true)
    assert.equal(refreshes, 1)
    marketCreated()
    marketCreated()
    marketCreated()
    tick(249)
    assert.equal(refreshes, 1)
    tick(1)
    assert.equal(refreshes, 2)
    tick(59_750)
    assert.equal(refreshes, 3)

    marketCreated()
    render(false)
    marketCreated()
    tick(60_000)
    assert.equal(refreshes, 3)
    render(true)
    assert.equal(refreshes, 4)
  } finally {
    act(() => root.unmount())
  }
  tick(60_000)
  assert.equal(refreshes, 4)
  assert.equal(unsubscribe.mock.calls.length, 1)
})

test('refreshes a server seed first shown after the page was hidden', () => {
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(async () => {})
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(async () => {})
  let refreshes = 0
  function Probe({ enabled, visible }: { enabled: boolean; visible: boolean }) {
    useBrowseRefresh(enabled, visible, () => refreshes++, true)
    return null
  }
  const mount = () => {
    const root = createRoot(document.createElement('div'))
    return {
      render: (enabled: boolean, visible: boolean) =>
        act(() => root.render(<Probe enabled={enabled} visible={visible} />)),
      unmount: () => act(() => root.unmount()),
    }
  }

  const shown = mount()
  shown.render(true, true)
  assert.equal(refreshes, 0)
  shown.unmount()

  const hidden = mount()
  hidden.render(true, false)
  assert.equal(refreshes, 0)
  hidden.render(true, true)
  assert.equal(refreshes, 1)
  hidden.unmount()

  // Shown before the member's profile has loaded, which the refresh waits for.
  const waiting = mount()
  waiting.render(false, false)
  waiting.render(false, true)
  assert.equal(refreshes, 1)
  waiting.render(true, true)
  assert.equal(refreshes, 2)
  waiting.unmount()
})
