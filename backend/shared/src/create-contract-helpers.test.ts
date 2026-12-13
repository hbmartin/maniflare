import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

import type { ContractFlags } from 'shared/test/contract-flags'
import { Contract, CPMMMultiContract } from 'common/contract'
import { planAntes } from './create-contract-helpers'

const market = (shouldAnswersSumToOne: boolean, answerIds: string[]) =>
  ({
    id: 'M',
    mechanism: 'cpmm-multi-1',
    outcomeType: 'MULTIPLE_CHOICE',
    createdTime: Date.now(),
    shouldAnswersSumToOne,
    totalLiquidity: 150,
    subsidyPool: 0,
    answers: answerIds.map((id, index) => ({
      id,
      index,
      subsidyPool: 0,
      totalLiquidity: 50,
    })),
  } as unknown as CPMMMultiContract)

// Whether whole-market liquidity is recorded with its answers. Set for each
// case, so the cases hold whichever way the constant is committed.
const flags = vi.hoisted(() => ({} as ContractFlags))
vi.mock('common/contract', async (importOriginal) =>
  (await import('shared/test/contract-flags')).settableFlags(
    await importOriginal(),
    flags
  )
)
const committedEarmark = flags.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED
const setEarmark = (on: boolean) => {
  flags.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED = on
}
afterAll(() => setEarmark(committedEarmark))
beforeEach(() => {
  setEarmark(true)
})

describe('a new Market’s antes', () => {
  it('pays the ante, and records one provision for it', () => {
    const contract = {
      id: 'B',
      mechanism: 'cpmm-1',
      outcomeType: 'BINARY',
      createdTime: Date.now(),
      totalLiquidity: 100,
      subsidyPool: 0,
      p: 0.5,
      pool: { YES: 100, NO: 100 },
    } as unknown as Contract
    const { provisions, txns } = planAntes('creator', contract, 100, 100)
    expect(txns).toEqual([
      expect.objectContaining({
        fromId: 'creator',
        toId: 'B',
        amount: 100,
        category: 'CREATE_CONTRACT_ANTE',
      }),
    ])
    expect(provisions).toHaveLength(1)
    expect(contract).toMatchObject({ totalLiquidity: 100, subsidyPool: 0 })
  })
})

describe('extra liquidity on a new multiple choice market', () => {
  it('goes to the answers of an independent market in equal shares', () => {
    const contract = market(false, ['A', 'B', 'C'])
    const { provisions, txns } = planAntes('creator', contract, 150, 450)

    expect(txns.map((t) => [t.category, t.amount])).toEqual([
      ['CREATE_CONTRACT_ANTE', 150],
      ['ADD_SUBSIDY', 300],
    ])
    // The market's creation announces its answers with their subsidy, and
    // the total that subsidy is part of. With the total as it was, pages
    // showed 150 - 300 of active liquidity.
    expect(contract.answers.map((a) => a.subsidyPool)).toEqual([100, 100, 100])
    expect(contract.totalLiquidity).toBe(450)
    expect(contract.subsidyPool).toBe(0)
    // One ante per answer, then the extra, recorded with its answers.
    expect(provisions.map((lp) => lp.answerId)).toEqual([
      'A',
      'B',
      'C',
      undefined,
    ])
    expect(provisions[3]).toMatchObject({
      amount: 300,
      answerIds: ['A', 'B', 'C'],
    })
  })

  it("stays with a linked market's own pending subsidy", () => {
    const contract = market(true, ['A', 'B'])
    const { provisions } = planAntes('creator', contract, 100, 400)

    expect(contract.answers.map((a) => a.subsidyPool)).toEqual([0, 0])
    expect(contract).toMatchObject({ subsidyPool: 300, totalLiquidity: 450 })
    expect(provisions[1].answerIds).toBeUndefined()
  })

  // The first step of the rollout: nothing an instance of the code before
  // this cannot read.
  it("goes to an independent market's pool and names no answers while recording is off", () => {
    setEarmark(false)
    const contract = market(false, ['A', 'B', 'C'])
    const { provisions } = planAntes('creator', contract, 150, 450)

    expect(contract.answers.map((a) => a.subsidyPool)).toEqual([0, 0, 0])
    expect(contract.subsidyPool).toBe(300)
    // One ante per answer, as before, then the extra with no answers named.
    expect(provisions.map((lp) => lp.answerId)).toEqual([
      'A',
      'B',
      'C',
      undefined,
    ])
    expect(provisions[3]).toMatchObject({ amount: 300 })
    expect(provisions[3].answerIds).toBeUndefined()
  })
})
