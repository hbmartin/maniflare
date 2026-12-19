import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

vi.mock('api/helpers/rate-limit', () => ({
  onlyUsersWhoCanPerformAction: (_action: string, handler: unknown) => handler,
}))
vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
// Sent after the response, in its continuation.
vi.mock('shared/create-notification', () => ({
  createNewAnswerOnContractNotification: vi.fn(),
}))
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastNewAnswer: vi.fn(),
  broadcastOrders: vi.fn(),
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
}))

import { sumBy } from 'lodash'

import { addAnswerRefusalMessage, createAnswerCPMM } from 'api/create-answer-cpmm'
import { AuthedUser } from 'api/helpers/endpoint'
import { Answer } from 'common/answer'
import type { ContractFlags } from 'shared/test/contract-flags'
import { getAnswerCostFromLiquidity } from 'common/tier'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, TestDatabase } from 'shared/test/d1'
import {
  balanceOf,
  readAnswers,
  readLiquidity,
  readMarket,
  seedMarket,
  seedUser,
} from 'shared/test/market-fixtures'
import {
  broadcastNewAnswer,
  broadcastOrders,
  broadcastUpdatedAnswers,
  broadcastUpdatedContract,
} from 'shared/websockets/helpers'

// Adding an answer to a multiple choice Market through the real handler, on
// the D1 schema in a strict transaction: the answer's cost, the split of
// Other's price, the orders it passes, and what it refuses.

const describeSqlite = sqliteAvailable ? describe : describe.skip

const answer = (
  id: string,
  index: number,
  poolYes: number,
  poolNo: number,
  isOther = false
): Partial<Answer> & { id: string } => ({
  id,
  index,
  poolYes,
  poolNo,
  p: 0.5,
  prob: poolNo / (poolYes + poolNo),
  totalLiquidity: Math.min(poolYes, poolNo),
  isOther,
})

// Other at 1%, so every listed answer gives some of its price to the new
// answer (addAnswerToCpmmMulti2Pools).
const initialAnswers = () => [
  answer('a', 0, 100, 1900),
  answer('b', 1, 1900, 100),
  answer('other', 2, 1980, 20, true),
]

const market = {
  mechanism: 'cpmm-multi-2',
  outcomeType: 'MULTIPLE_CHOICE',
  token: 'MANA',
  creatorId: 'creator',
  addAnswersMode: 'ANYONE',
  shouldAnswersSumToOne: true,
  subsidyPool: 0,
  totalLiquidity: 1000,
  answers: [],
}
const cost = getAnswerCostFromLiquidity(1000, 3)

const flags = vi.hoisted(() => ({}) as ContractFlags)
vi.mock('common/contract', async (importOriginal) =>
  (await import('shared/test/contract-flags')).settableFlags(await importOriginal(), flags)
)
const committedUnits = flags.LP_UNITS_ENABLED
afterAll(() => {
  flags.LP_UNITS_ENABLED = committedUnits
})

let t: TestDatabase
const setUp = (contract: Record<string, unknown> = {}, answers = initialAnswers()) => {
  t = testDatabase()
  vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  seedMarket(t, { id: 'c1', ...market, ...contract }, answers)
  seedUser(t, 'u1', 1e6)
}
beforeEach(() => {
  vi.clearAllMocks()
  flags.LP_UNITS_ENABLED = false
})

const order = (id: string, answerId: string, outcome: 'YES' | 'NO', limitProb: number) =>
  t.insert('contract_bets', {
    bet_id: id,
    contract_id: 'c1',
    created_time: 0,
    data: {
      id,
      contractId: 'c1',
      userId: 'maker',
      answerId,
      outcome,
      limitProb,
      orderAmount: 10,
      amount: 0,
      shares: 0,
      fills: [],
      isFilled: false,
      isCancelled: false,
      createdTime: 0,
    },
  })
const cancelledOrders = () =>
  t
    .query<{ bet_id: string }>(
      `select bet_id from contract_bets where is_cancelled = 1 order by bet_id`
    )
    .map((r) => r.bet_id)

const createAnswer = async () => {
  const response = await createAnswerCPMM(
    { contractId: 'c1', text: 'New answer' },
    { uid: 'u1' } as AuthedUser,
    {} as Request
  )
  if (!('result' in response)) throw new Error('expected a result')
  return response.result
}

const expectNothingWritten = () => {
  expect(balanceOf(t, 'u1')).toBe(1e6)
  expect(readAnswers(t, 'c1')).toHaveLength(3)
  expect(readLiquidity(t, 'c1')).toHaveLength(0)
  expect(readMarket(t, 'c1')).toMatchObject({ totalLiquidity: 1000 })
  expect(cancelledOrders()).toEqual([])
  expect(broadcastNewAnswer).not.toHaveBeenCalled()
  expect(broadcastUpdatedContract).not.toHaveBeenCalled()
}

describeSqlite('createAnswerCPMM', () => {
  it("charges the answer's cost once, into the market's liquidity, and keeps the answers summing to one", async () => {
    setUp()
    const { newAnswerId } = await createAnswer()
    expect(cost).toBeGreaterThan(0)
    expect(balanceOf(t, 'u1')).toBe(1e6 - cost)
    expect(readMarket(t, 'c1')).toMatchObject({ totalLiquidity: 1000 + cost })
    const answers = readAnswers(t, 'c1')
    expect(answers.map((a) => a.id)).toContain(newAnswerId)
    expect(answers).toHaveLength(4)
    expect(sumBy(answers, 'prob')).toBeCloseTo(1, 9)
    // Every listed answer gave some of its price.
    for (const id of ['a', 'b'])
      expect(answers.find((a) => a.id === id)!.prob).toBeLessThan(
        initialAnswers().find((a) => a.id === id)!.prob!
      )
    expect(readLiquidity(t, 'c1')).toEqual([
      expect.objectContaining({
        userId: 'u1',
        amount: cost,
        answerId: newAnswerId,
      }),
    ])
    expect(readLiquidity(t, 'c1')[0].shares).toBeUndefined()
    // Announced once it has committed.
    // With the market revision it wrote.
    expect(revisionOf('c1')).toBe(1)
    expect(broadcastNewAnswer).toHaveBeenCalledWith(expect.objectContaining({ id: newAnswerId }), 1)
    expect(broadcastUpdatedContract).toHaveBeenCalledWith(
      'public',
      { id: 'c1', totalLiquidity: 1000 + cost },
      1
    )
  })

  it("issues the answer's liquidity LP shares on a market that keeps them", async () => {
    flags.LP_UNITS_ENABLED = true
    setUp()
    const { newAnswerId } = await createAnswer()
    const [provision] = readLiquidity(t, 'c1').filter((l) => l.answerId === newAnswerId)
    expect(provision).toMatchObject({ userId: 'u1', amount: cost })
    expect(Number.isFinite(provision.shares)).toBe(true)
    expect(balanceOf(t, 'u1')).toBe(1e6 - cost)
  })

  it('reads the order book and cancels the orders the new prices have passed', async () => {
    setUp()
    seedUser(t, 'maker', 1000)
    order('otherYes', 'other', 'YES', 0.001)
    order('otherNo', 'other', 'NO', 0.999)
    order('aYesHigh', 'a', 'YES', 0.999)
    order('aYesLow', 'a', 'YES', 0.001)
    order('aNo', 'a', 'NO', 0.999)
    order('bYesHigh', 'b', 'YES', 0.999)
    order('bYesLow', 'b', 'YES', 0.001)

    await createAnswer()

    expect(cancelledOrders()).toEqual(['aYesHigh', 'bYesHigh', 'otherNo', 'otherYes'].sort())
    expect(broadcastOrders).toHaveBeenCalledWith(
      expect.arrayContaining(
        ['aYesHigh', 'bYesHigh', 'otherNo', 'otherYes'].map((id) =>
          expect.objectContaining({ id, isCancelled: true })
        )
      )
    )
  })

  it('refuses, writing nothing, on a market that has resolved', async () => {
    setUp({ resolution: 'MKT', resolutionTime: 1 })
    await expect(createAnswer()).rejects.toMatchObject({
      code: 403,
      message: 'This market has already resolved',
    })
    expectNothingWritten()
  })

  it('refuses, writing nothing, on a market that has closed', async () => {
    setUp({ closeTime: Date.now() - 1000 })
    await expect(createAnswer()).rejects.toMatchObject({
      code: 403,
      message: 'This market is closed',
    })
    expectNothingWritten()
  })

  it('refuses, writing nothing, a market whose answers sum to one on the older pools', async () => {
    setUp({ mechanism: 'cpmm-multi-1' })
    await expect(createAnswer()).rejects.toMatchObject({
      code: 403,
      message:
        "Answers can't be added to this market: it uses an older kind of multiple choice market.",
    })
    expectNothingWritten()
  })

  // An answer at `prob` whose p earlier adds have taken to its floor, on a
  // pool of `poolYes` YES.
  const atItsFloor = (id: string, index: number, prob: number) => {
    const poolYes = 1_000_000
    const poolNo = (poolYes * (prob / (1 - prob))) / (0.01 / 0.99)
    return { ...answer(id, index, poolYes, poolNo), p: 0.01, prob }
  }
  // Other at 0.5% on a far smaller pool.
  const lowOther = (index: number) => ({
    ...answer('other', index, 1000, 1000 * (0.005 / 0.995), true),
    prob: 0.005,
  })

  // The split refuses inside the transaction, so nothing is charged.
  const expectRefusedWith = async (message: string) => {
    await expect(createAnswer()).rejects.toMatchObject({ code: 403, message })
    expect(balanceOf(t, 'u1')).toBe(1e6)
    expect(readLiquidity(t, 'c1')).toHaveLength(0)
    expect(broadcastNewAnswer).not.toHaveBeenCalled()
    expect(broadcastUpdatedAnswers).not.toHaveBeenCalled()
  }

  it('says which answer leaves no room for a new one, and what it has to come down to', async () => {
    setUp({}, [atItsFloor('Brazil', 0, 0.995), lowOther(1)])
    await expectRefusedWith(
      `Can't add an answer while "Brazil" is at 99.5%. There's no room for a new answer to open: Other is at 0.5% and needs about 1.1%, which takes "Brazil" down to about 98.9%.`
    )
  })

  it('says how high Other has to be where no one answer holds the price', async () => {
    setUp({}, [atItsFloor('Brazil', 0, 0.5), atItsFloor('France', 1, 0.495), lowOther(2)])
    await expectRefusedWith(
      `Can't add an answer while Other is at 0.5%. It needs about 1.1%: the listed answers can't give up enough of their chances to make room for a new one.`
    )
  })
})

describe('addAnswerRefusalMessage', () => {
  const brazil = { id: 'a', text: 'Brazil' } as Answer

  it('keeps the levels true once rounded, with the decimals an edge needs', () => {
    // "Above" rounds down and "below" up. Near 100% and near 0% a level keeps
    // the decimals that tell it from the edge.
    expect(
      addAnswerRefusalMessage(
        {
          cause: 'no-room',
          otherProb: 1e-8,
          otherProbNeeded: 4.548e-7,
          answerId: 'a',
          answerProb: 1 - 1e-8,
          answerProbNeeded: 1 - 4.548e-7,
        },
        [brazil]
      )
    ).toBe(
      `Can't add an answer while "Brazil" is at 99.999999%. There's no room for a new answer to open: Other is at 0.000001% and needs about 0.000046%, which takes "Brazil" down to about 99.999954%.`
    )
    expect(
      addAnswerRefusalMessage(
        {
          cause: 'no-room',
          otherProb: 0.0123,
          otherProbNeeded: 0.01361,
          answerId: 'a',
          answerProb: 0.6,
          answerProbNeeded: 0.59869,
        },
        [brazil]
      )
    ).toBe(
      "Can't add an answer while Other is at 1.2%. It needs about 1.4%: the listed answers can't give up enough of their chances to make room for a new one."
    )
    // Only a few ulps count as rounding: a level a hair above 1.1% is shown
    // as 1.2%, which is above it.
    expect(
      addAnswerRefusalMessage(
        {
          cause: 'no-room',
          otherProb: 0.005,
          otherProbNeeded: 0.0110000000005,
        },
        []
      )
    ).toContain('needs about 1.2%')
  })

  it('shortens a long answer, and names the three causes no market reaches', () => {
    const long = { id: 'a', text: 'x'.repeat(80) } as Answer
    expect(
      addAnswerRefusalMessage(
        {
          cause: 'no-room',
          otherProb: 0.005,
          otherProbNeeded: 0.011,
          answerId: 'a',
          answerProb: 0.995,
          answerProbNeeded: 0.989,
        },
        [long]
      )
    ).toContain(
      `while "${'x'.repeat(
        57
      )}..." is at 99.5%. There's no room for a new answer to open: Other is at 0.5% and needs about 1.1%, which takes "${'x'.repeat(
        57
      )}..." down to about 98.9%.`
    )
    expect(addAnswerRefusalMessage({ cause: 'other-pool', otherProb: 0.3 }, [])).toBe(
      "Can't add an answer: Other holds too few NO shares to be split at its chance of 30%."
    )
    expect(addAnswerRefusalMessage({ cause: 'pools' }, [])).toBe(
      "Can't add an answer: one of this market's answers has too little or too much liquidity to set its chance."
    )
    expect(addAnswerRefusalMessage({ cause: 'precision' }, [])).toBe(
      "Can't add an answer: this market's liquidity is too large or too small to split without rounding errors."
    )
  })
})

// The market revision D1 holds for a market: what its broadcasts carry.
const revisionOf = (id: string) =>
  t.query<{ revision: number }>(`select revision from contracts where id = '${id}'`)[0].revision
