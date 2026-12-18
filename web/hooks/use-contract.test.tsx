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
const failures: ((error: Error) => void)[] = []
vi.mock('web/lib/api/api', () => ({
  api: () =>
    new Promise((resolve, reject) => {
      reads.push(resolve)
      failures.push(reject)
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
  failures.length = 0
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
  // read, made before the resolution, has it replayed over it.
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

// What a test's page hears on the market's topics
const hear = (topic: string, data: Record<string, unknown>) =>
  act(() => subscriptions[0].handler({ topic: `contract/market${topic}`, data }))

// Each case: the page follows the market again and reads it, and what it
// hears while the read is out was made after the read, so the read lacks it.
async function whileReadIsOut(heard: () => void, read: CPMMMultiContract) {
  act(() => subscriptions[0].acknowledged!())
  await batch()
  heard()
  await act(async () => reads.at(-1)!([read]))
}

async function showsMarket(market: CPMMMultiContract) {
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Shows market={market} />))
  await batch()
  await act(async () => reads[0]([market]))
  return root
}

test("keeps a trade heard while the market's read is out", async () => {
  const market = marketOf([answerOf('a1')])
  const root = await showsMarket(market)
  const trade = { id: 'a1', poolYes: 60, poolNo: 140, prob: 0.7, volume: 40 }
  await whileReadIsOut(() => hear('/updated-answers', { answers: [trade] }), market)
  expect(shown!.answers[0]).toMatchObject(trade)
  act(() => root.unmount())
})

test("keeps the market's resolution heard while its read is out", async () => {
  const market = marketOf([answerOf('a1')])
  const root = await showsMarket(market)
  const resolution = { id: 'market', isResolved: true, resolution: 'CANCEL' }
  await whileReadIsOut(() => hear('', { contract: resolution }), market)
  expect(shown).toMatchObject(resolution)
  act(() => root.unmount())
})

test("keeps an answer's edit heard while the market's read is out", async () => {
  const market = marketOf([answerOf('a1')])
  const root = await showsMarket(market)
  const edit = { id: 'a1', text: 'Answer a1, edited' }
  await whileReadIsOut(() => hear('/updated-answers', { answers: [edit] }), market)
  expect(shown!.answers[0]).toMatchObject(edit)
  act(() => root.unmount())
})

// The page missed a2's creation while its socket was down. A trade on a2
// comes before the read that lists it, while the page can't place it.
test('takes a trade on an answer the page learns of from the read heard while it is out', async () => {
  const root = await showsMarket(marketOf([answerOf('a1')]))
  const trade = { id: 'a2', poolYes: 60, poolNo: 140, prob: 0.7, volume: 40 }
  await whileReadIsOut(
    () => hear('/updated-answers', { answers: [trade] }),
    marketOf([answerOf('a1'), answerOf('a2')])
  )
  expect(shown!.answers[1]).toMatchObject(trade)
  act(() => root.unmount())
})

// An answer added after the read was made, heard on its own topic
test('keeps an answer added while the read is out', async () => {
  const market = marketOf([answerOf('a1')])
  const root = await showsMarket(market)
  const added = answerOf('a2')
  await whileReadIsOut(() => hear('/new-answer', { answer: added }), market)
  expect(shown!.answers.map((a) => a.id)).toEqual(['a1', 'a2'])
  act(() => root.unmount())
})

test("replays what's heard while the read on loading is out", async () => {
  const market = marketOf([answerOf('a1')])
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Shows market={market} />))
  await batch()
  const trade = { id: 'a1', poolYes: 60, poolNo: 140, prob: 0.7, volume: 40 }
  hear('/updated-answers', { answers: [trade] })
  await act(async () => reads[0]([market]))
  expect(shown!.answers[0]).toMatchObject(trade)
  act(() => root.unmount())
})

test('reads the market again a second after a read fails', async () => {
  const market = marketOf([answerOf('a1')])
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Shows market={market} />))
  await batch()
  await act(async () => failures[0](new Error('down')))
  await act(() => new Promise((resolve) => setTimeout(resolve, 1100)))
  expect(reads).toHaveLength(2)
  const traded = marketOf([answerOf('a1', { prob: 0.7 })])
  await act(async () => reads[1]([traded]))
  expect(shown!.answers[0].prob).toBe(0.7)
  act(() => root.unmount())
})
