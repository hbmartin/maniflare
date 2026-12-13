import 'web/lib/util/test-dom'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import {
  APIRealtimeClient,
  BroadcastHandler,
} from 'common/api/websocket-client'
import { useBrowseRefresh } from './use-browse-refresh'

test('refreshes on entry and return, batches new markets and polls only while visible', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let broadcast: BroadcastHandler | undefined
  t.mock.method(
    APIRealtimeClient.prototype,
    'subscribe',
    async (topics: string[], handler: BroadcastHandler) => {
      assert.deepEqual(topics, ['global/new-contract'])
      broadcast = handler
    }
  )
  const unsubscribe = t.mock.method(
    APIRealtimeClient.prototype,
    'unsubscribe',
    async () => {}
  )
  const container = document.createElement('div')
  const root = createRoot(container)
  let refreshes = 0
  function Probe({ visible }: { visible: boolean }) {
    useBrowseRefresh(true, visible, () => refreshes++)
    return null
  }
  const render = (visible: boolean) =>
    act(() => root.render(<Probe visible={visible} />))
  const tick = (ms: number) => act(() => t.mock.timers.tick(ms))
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
  assert.equal(unsubscribe.mock.callCount(), 1)
})
