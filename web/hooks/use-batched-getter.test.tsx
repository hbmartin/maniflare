import 'web/lib/util/test-dom'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import {
  useBatchedGetter,
  type BatchQueryParams,
} from 'client-common/hooks/use-batched-getter'

test('batches, answers and caches a User-dependent query per User', async () => {
  const requests: { userId?: string; ids: string[] }[] = []
  const handlers = {
    'contract-metrics': async ({ ids, userId }: BatchQueryParams) => {
      requests.push({ userId, ids: [...ids] })
      // Alice holds m1; Bob holds nothing.
      return userId === 'alice' ? ['m1'] : []
    },
  }
  const seen: Record<string, boolean[]> = { alice: [], bob: [] }
  function HasMetric(props: { userId: string }) {
    const [hasMetric] = useBatchedGetter<boolean>(
      handlers,
      'contract-metrics',
      'm1',
      false,
      true,
      props.userId
    )
    seen[props.userId].push(hasMetric)
    return null
  }

  const host = document.createElement('div')
  const root = createRoot(host)
  // Both mount in the same tick, so they would once have shared a batch.
  act(() =>
    root.render(
      <>
        <HasMetric userId="alice" />
        <HasMetric userId="bob" />
      </>
    )
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

  assert.deepEqual(
    requests.sort((a, b) => (a.userId ?? '').localeCompare(b.userId ?? '')),
    [
      { userId: 'alice', ids: ['m1'] },
      { userId: 'bob', ids: ['m1'] },
    ]
  )
  assert.equal(seen.alice.at(-1), true)
  assert.equal(seen.bob.at(-1), false)
  act(() => root.unmount())
})
