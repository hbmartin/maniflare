// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import { withWholeResolution } from 'common/api/answer-resolution'
import { useLiveAnswer } from 'web/hooks/use-answers'

// Each answer's read, answered when the test says
const reads: Record<string, (answer: Answer) => void> = {}
vi.mock('web/lib/api/api', () => ({
  api: (_path: string, props: { answerId: string }) =>
    new Promise((resolve) => {
      reads[props.answerId] = resolve
    }),
}))

// What each topic's subscriber does with a broadcast
type OnBroadcast = (message: { data: Record<string, unknown> }) => void
const listeners: Record<string, OnBroadcast> = {}
vi.mock('client-common/hooks/use-api-subscription', () => ({
  useApiSubscription: (opts: { topics: string[]; onBroadcast: OnBroadcast; enabled?: boolean }) => {
    if (opts.enabled ?? true) for (const topic of opts.topics) listeners[topic] = opts.onBroadcast
  },
}))

const answerOf = (id: string, props: Partial<Answer> = {}) =>
  ({
    id,
    contractId: 'market',
    text: `Answer ${id}`,
    prob: 0.5,
    resolutionRevision: 0,
    ...props,
  }) as Answer

let shown: Answer | undefined
function Shows(props: { answerId: string }) {
  shown = useLiveAnswer(props.answerId)
  return null
}

// An answer's update, which can be read before a newer resolution of the
// answer held, keeps that one's: never another answer's.
test("doesn't give an answer another's resolution while its own read is out", async () => {
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Shows answerId="a" />))
  await act(async () => reads.a(answerOf('a', { resolution: 'YES', resolutionRevision: 2 })))
  expect(shown).toMatchObject({ id: 'a', resolution: 'YES' })

  act(() => root.render(<Shows answerId="b" />))
  expect(shown).toBeFalsy()
  const edited = withWholeResolution(answerOf('b', { text: 'Answer b, edited' }))
  act(() => listeners['answer/b/update']({ data: { answer: edited } }))
  expect(shown).toMatchObject({ id: 'b', text: 'Answer b, edited', resolutionRevision: 0 })
  expect(shown?.resolution).toBeUndefined()

  act(() => root.unmount())
})
