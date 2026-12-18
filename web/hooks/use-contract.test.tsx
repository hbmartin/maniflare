// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import { withWholeResolution } from 'common/api/answer-resolution'
import { APIRealtimeClient } from 'common/api/websocket-client'
import type { CPMMMultiContract, Contract } from 'common/contract'
import { useLiveContractWithStatus } from 'web/hooks/use-contract'

// Each read of the market, answered when the test says
const reads: ((markets: Contract[]) => void)[] = []
vi.mock('web/lib/api/api', () => ({
  api: () =>
    new Promise((resolve) => {
      reads.push(resolve)
    }),
}))
vi.mock('web/hooks/use-page-visible', () => ({ useIsPageVisible: () => true }))

// The socket's subscriptions: what each hears, and the acknowledgment of its
// topics, which comes again when a lost connection is back.
type Subscription = {
  topics: string[]
  handler: (message: { topic: string; data: Record<string, unknown> }) => void
  acknowledged?: () => void
}
let subscriptions: Subscription[] = []
beforeEach(() => {
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(
    async (topics, handler, acknowledged) => {
      subscriptions.push({ topics, handler: handler as Subscription['handler'], acknowledged })
    }
  )
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(async () => {})
})
afterEach(() => {
  subscriptions = []
  reads.length = 0
})

const answerOf = (id: string, props: Partial<Answer> = {}) =>
  ({
    id,
    contractId: 'market',
    text: `Answer ${id}`,
    poolYes: 100,
    poolNo: 100,
    p: 0.5,
    prob: 0.5,
    resolutionRevision: 0,
    ...props,
  }) as Answer

const marketOf = (answers: Answer[]) =>
  ({
    id: 'market',
    slug: 'market',
    mechanism: 'cpmm-multi-2',
    outcomeType: 'MULTIPLE_CHOICE',
    shouldAnswersSumToOne: false,
    answers,
  }) as unknown as CPMMMultiContract

let shown: CPMMMultiContract | undefined
function Shows(props: { market: CPMMMultiContract }) {
  shown = useLiveContractWithStatus(props.market).contract
  return null
}
const batch = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

// The page's socket dropped while the creator reopened a1 and an answer was
// added. A trade on a1 after it reconnects sends a1's pools, not its
// resolution, and nothing of the new answer.
test('reads the market again once its topics are followed again', async () => {
  const resolved = answerOf('a1', { resolution: 'YES', prob: 1, resolutionRevision: 1 })
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Shows market={marketOf([resolved])} />))
  await batch()
  await act(async () => reads[0]([marketOf([resolved])]))

  const [subscription] = subscriptions
  expect(subscription.topics).toContain('contract/market/updated-answers')
  const trade = { id: 'a1', poolYes: 80, poolNo: 120, prob: 0.6, volume: 20 }
  act(() =>
    subscription.handler({
      topic: 'contract/market/updated-answers',
      data: { answers: [trade] },
    })
  )
  expect(shown!.answers[0]).toMatchObject({ resolution: 'YES', prob: 0.6 })

  act(() => subscription.acknowledged!())
  await batch()
  expect(reads).toHaveLength(2)
  const reopened = answerOf('a1', { ...trade, resolutionRevision: 2 })
  const added = answerOf('a2')
  await act(async () => reads[1]([marketOf([reopened, added])]))
  expect(shown!.answers).toEqual([reopened, added])

  // It drops again, and a2 resolves while the read after it is out: the
  // read, made before the resolution, keeps it.
  act(() => subscription.acknowledged!())
  await batch()
  const resolution = { id: 'a2', resolution: 'YES' as const, prob: 1, resolutionRevision: 1 }
  act(() =>
    subscription.handler({
      topic: 'contract/market/updated-answers',
      data: { answers: [withWholeResolution(resolution)] },
    })
  )
  await act(async () => reads[2]([marketOf([reopened, added])]))
  expect(shown!.answers[1]).toMatchObject(resolution)

  act(() => root.unmount())
})
