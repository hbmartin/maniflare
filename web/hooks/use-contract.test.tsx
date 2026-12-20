// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import { withWholeResolution } from 'common/api/answer-resolution'
import { APIRealtimeClient } from 'common/api/websocket-client'
import type { CPMMMultiContract, Contract } from 'common/contract'
import { getAnswerCostFromLiquidity } from 'common/tier'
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
let loaded = false
function Shows(props: { market: CPMMMultiContract }) {
  const live = useLiveContractWithStatus(props.market)
  shown = live.contract
  loaded = live.hasLoaded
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

// A market read at a revision, with its answers from their table, under its
// own id: what one test leaves in the cache that hooks of a key share can't
// reach another's.
const readAt = (
  id: string,
  revision: number,
  answers: Answer[],
  props: Partial<CPMMMultiContract> = {}
) =>
  ({
    ...marketOf(answers),
    id,
    slug: id,
    revision,
    answersRevision: revision,
    ...props,
  }) as CPMMMultiContract
const hearOn = (id: string, topic: string, data: Record<string, unknown>) =>
  act(() => subscriptions[0].handler({ topic: `contract/${id}${topic}`, data }))
const mount = async (market: CPMMMultiContract) => {
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Shows market={market} />))
  await batch()
  return root
}

// Two trades were made before the read; the first one's broadcast comes
// late, while the read is out and again after it.
test('drops a broadcast of a write the read it holds already includes', async () => {
  const id = 'delayed'
  const root = await mount(readAt(id, 0, [answerOf('a1')]))
  const first = { id: 'a1', poolYes: 80, poolNo: 120, prob: 0.6, volume: 20 }
  const second = { id: 'a1', poolYes: 60, poolNo: 140, prob: 0.7, volume: 40 }
  hearOn(id, '/updated-answers', { answers: [first], revision: 1 })
  expect(shown!.answers[0]).toMatchObject(first)
  await act(async () => reads[0]([readAt(id, 2, [answerOf('a1', second)])]))
  expect(shown!.answers[0]).toMatchObject(second)
  hearOn(id, '/updated-answers', { answers: [first], revision: 1 })
  hearOn(id, '', { contract: { id, volume: 20 }, revision: 2 })
  expect(shown!.answers[0]).toMatchObject(second)
  expect(shown!.volume).toBeUndefined()
  // A later one applies.
  const third = { id: 'a1', poolYes: 50, poolNo: 150, prob: 0.75, volume: 60 }
  hearOn(id, '/updated-answers', { answers: [third], revision: 3 })
  expect(shown!.answers[0]).toMatchObject(third)
  act(() => root.unmount())
})

test("applies each of a write's broadcasts, which share its revision", async () => {
  const id = 'siblings'
  const root = await mount(readAt(id, 3, [answerOf('a1')]))
  await act(async () => reads[0]([readAt(id, 3, [answerOf('a1')])]))
  hearOn(id, '', { contract: { id, volume: 50 }, revision: 4 })
  hearOn(id, '/updated-answers', { answers: [{ id: 'a1', prob: 0.6, volume: 50 }], revision: 4 })
  expect(shown).toMatchObject({ volume: 50, revision: 3 })
  expect(shown!.answers[0]).toMatchObject({ prob: 0.6, volume: 50 })
  act(() => root.unmount())
})

// An answer added to a market whose answers sum to one moves Other, and every
// answer's pools, and the market's liquidity, in one write. The read made
// before it lands after its broadcasts.
test("takes an answer's split from its broadcasts over a read made before it", async () => {
  const id = 'split'
  const linked = (revision: number, answers: Answer[], totalLiquidity: number) =>
    readAt(id, revision, answers, { shouldAnswersSumToOne: true, totalLiquidity })
  const before = [
    answerOf('a1', { index: 0, prob: 0.5 }),
    answerOf('a2', { index: 1, prob: 0.25 }),
    answerOf('other', { index: 2, prob: 0.25, isOther: true }),
  ]
  const root = await mount(linked(4, before, 1000))
  await act(async () => reads[0]([linked(4, before, 1000)]))

  act(() => subscriptions[0].acknowledged!())
  await batch()
  const added = answerOf('a3', { index: 2, prob: 0.125 })
  const pools = [
    { id: 'a1', poolYes: 90, poolNo: 110, prob: 0.5 },
    { id: 'a2', poolYes: 95, poolNo: 105, prob: 0.25 },
  ]
  const other = { ...before[2], index: 3, prob: 0.125, poolYes: 99, poolNo: 101 }
  hearOn(id, '/new-answer', { answer: added, revision: 5 })
  hearOn(id, '/updated-answers', { answers: pools, revision: 5 })
  hearOn(id, '/updated-answers', { answers: [other], revision: 5 })
  hearOn(id, '', { contract: { id, totalLiquidity: 1100 }, revision: 5 })
  await act(async () => reads[1]([linked(4, before, 1000)]))

  expect(shown!.totalLiquidity).toBe(1100)
  expect(shown!.answers.map((a) => [a.id, a.index])).toEqual([
    ['a1', 0],
    ['a2', 1],
    ['other', 3],
    ['a3', 2],
  ])
  expect(shown!.answers[0]).toMatchObject(pools[0])
  expect(shown!.answers[2]).toMatchObject({ poolYes: 99, poolNo: 101 })
  // The Add button's fee is what the server charges after the split.
  expect(getAnswerCostFromLiquidity(shown!.totalLiquidity, shown!.answers.length)).toBe(
    getAnswerCostFromLiquidity(1100, 4)
  )
  act(() => root.unmount())
})

// The socket follows the market while its first read is out, and the read
// that follows fails: the first, which landed, stands.
test('keeps a read that landed when the one asked for after it fails', async () => {
  const id = 'refresh-fails'
  const root = await mount(readAt(id, 0, [answerOf('a1')]))
  act(() => subscriptions[0].acknowledged!())
  await batch()
  expect(reads).toHaveLength(2)
  const read = readAt(id, 1, [answerOf('a1', { prob: 0.7 }), answerOf('a2')])
  await act(async () => reads[0]([read]))
  await act(async () => failures[1](new Error('down')))
  expect(loaded).toBe(true)
  expect(shown!.answers.map((a) => a.id)).toEqual(['a1', 'a2'])
  act(() => root.unmount())
})

// An edit of an answer, outside the write coordinator, can commit between a
// resolution's read and its write: what the resolution sends of the market
// doesn't list the answers, so the edit stands.
test("keeps an answer's edit heard before a resolution of another answer", async () => {
  const id = 'edited'
  const root = await mount(readAt(id, 1, [answerOf('a1'), answerOf('a2')]))
  await act(async () => reads[0]([readAt(id, 1, [answerOf('a1'), answerOf('a2')])]))
  hearOn(id, '/updated-answers', { answers: [{ id: 'a2', text: 'Answer a2, edited' }] })
  const resolution = { id: 'a1', resolution: 'YES' as const, prob: 1, resolutionRevision: 1 }
  hearOn(id, '/updated-answers', { answers: [withWholeResolution(resolution)], revision: 2 })
  hearOn(id, '', { contract: { id, lastUpdatedTime: 1 }, revision: 2 })
  expect(shown!.answers[0]).toMatchObject(resolution)
  expect(shown!.answers[1].text).toBe('Answer a2, edited')
  act(() => root.unmount())
})

// A market from a list holds the stored copy of its answers, which can be
// older than its revision: an answer's broadcast at that revision applies,
// until a read that loaded the answers sets the revision they were read at.
test("applies an answer's broadcast to a market from a list until a read of its answers", async () => {
  const id = 'listed'
  const listed = readAt(id, 5, [answerOf('a1', { prob: 0.5 })], { answersRevision: undefined })
  const root = await mount(listed)
  hearOn(id, '/updated-answers', { answers: [{ id: 'a1', prob: 0.7 }], revision: 5 })
  expect(shown!.answers[0].prob).toBe(0.7)
  await act(async () => reads[0]([readAt(id, 6, [answerOf('a1', { prob: 0.8 })])]))
  hearOn(id, '/updated-answers', { answers: [{ id: 'a1', prob: 0.75 }], revision: 6 })
  expect(shown!.answers[0].prob).toBe(0.8)
  hearOn(id, '/updated-answers', { answers: [{ id: 'a1', prob: 0.85 }], revision: 7 })
  expect(shown!.answers[0].prob).toBe(0.85)
  act(() => root.unmount())
})

// A card in a list leaves its market, with the stored copy of its answers,
// in the cache the market page reads first.
test('starts a market page from its own read over a list copy cached at the same revision', async () => {
  const id = 'cached-list'
  const listed = readAt(id, 5, [answerOf('a1', { prob: 0.5 })], { answersRevision: undefined })
  const card = await mount(listed)
  hearOn(id, '', { contract: { id, volume: 10 } })
  act(() => card.unmount())
  const page = createRoot(document.createElement('div'))
  act(() => page.render(<Shows market={readAt(id, 5, [answerOf('a1', { prob: 0.7 })])} />))
  expect(shown!.answers[0].prob).toBe(0.7)
  act(() => page.unmount())
  await batch()
})

// The same, with a copy denormalize-answers read at the market's revision:
// an answer's text was edited since, which no revision marks, and the page's
// read from the answers' table has it.
test('starts a market page from its own read over a list copy read at the same revision', async () => {
  const id = 'cached-current-copy'
  const listed = readAt(id, 5, [answerOf('a1', { text: 'Rain' })], {
    answersRevision: undefined,
    answersCopyRevision: 5,
  })
  const card = await mount(listed)
  hearOn(id, '', { contract: { id, volume: 10 } })
  act(() => card.unmount())
  const page = createRoot(document.createElement('div'))
  act(() => page.render(<Shows market={readAt(id, 5, [answerOf('a1', { text: 'Heavy rain' })])} />))
  expect(shown!.answers[0].text).toBe('Heavy rain')
  act(() => page.unmount())
  await batch()
})

// An answer added while the page was connected, whose own broadcast was
// lost: an update naming it reads the market again, once.
test('reads the market again, once, when an update names an answer it lacks', async () => {
  const id = 'unknown-answer'
  const root = await mount(readAt(id, 1, [answerOf('a1')]))
  await act(async () => reads[0]([readAt(id, 1, [answerOf('a1')])]))
  const update = { answers: [{ id: 'a2', prob: 0.3 }], revision: 3 }
  hearOn(id, '/updated-answers', update)
  hearOn(id, '/updated-answers', update)
  await batch()
  expect(reads).toHaveLength(2)
  await act(async () => reads[1]([readAt(id, 2, [answerOf('a1'), answerOf('a2', { prob: 0.2 })])]))
  expect(shown!.answers.map((a) => [a.id, a.prob])).toEqual([
    ['a1', 0.5],
    ['a2', 0.3],
  ])
  hearOn(id, '/updated-answers', { answers: [{ id: 'a2', prob: 0.4 }], revision: 4 })
  await batch()
  expect(reads).toHaveLength(2)
  act(() => root.unmount())
})

// The read for the answer an update named, and its three retries, failed
// while the socket stayed up: the next update naming it asks again.
test('asks again for an answer it lacks once a read for it failed for good', async () => {
  const id = 'unknown-answer-outage'
  const root = await mount(readAt(id, 1, [answerOf('a1')]))
  await act(async () => reads[0]([readAt(id, 1, [answerOf('a1')])]))
  vi.useFakeTimers()
  try {
    const after = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms + 20))
    hearOn(id, '/updated-answers', { answers: [{ id: 'a2', prob: 0.3 }], revision: 3 })
    await after(0)
    for (const wait of [1000, 2000, 4000]) {
      await act(async () => failures.at(-1)!(new Error('down')))
      await after(wait)
    }
    await act(async () => failures.at(-1)!(new Error('down')))
    await after(10_000)
    expect(reads).toHaveLength(5)
    hearOn(id, '/updated-answers', { answers: [{ id: 'a2', prob: 0.4 }], revision: 4 })
    await after(0)
    expect(reads).toHaveLength(6)
    await act(async () =>
      reads[5]([readAt(id, 4, [answerOf('a1'), answerOf('a2', { prob: 0.4 })])])
    )
    expect(shown!.answers.map((a) => [a.id, a.prob])).toEqual([
      ['a1', 0.5],
      ['a2', 0.4],
    ])
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

// A dialog waiting for the market as it is now (Take the other side from a
// feed) offers to try again once every retry has failed.
test('says when the market couldn’t be read, retries and all, and reads again on retry', async () => {
  vi.useFakeTimers()
  let live: ReturnType<typeof useLiveContractWithStatus> | undefined
  function Live(props: { market: Contract }) {
    live = useLiveContractWithStatus(props.market)
    return null
  }
  const market = { ...marketOf([]), id: 'unread' } as Contract
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Live market={market} />))
  // The read, then its three retries, each fail.
  for (let attempt = 0; attempt < 4; attempt++) {
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(failures).toHaveLength(attempt + 1)
    expect(live!.failed).toBe(false)
    await act(async () => failures[attempt](new Error('offline')))
  }
  expect(live!.failed).toBe(true)
  expect(live!.hasLoaded).toBe(false)
  act(() => live!.retry())
  expect(live!.failed).toBe(false)
  await act(() => vi.advanceTimersByTimeAsync(100))
  await act(async () => reads[4]([market]))
  expect(live!.hasLoaded).toBe(true)
  act(() => root.unmount())
  vi.useRealTimers()
})
