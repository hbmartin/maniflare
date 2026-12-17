import { describe, expect, it } from 'vitest'

import type { Answer } from 'common/answer'
import type { Contract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import { rowPosition } from './market-row-details'

const answer = (id: string, extra: Partial<Answer> = {}) =>
  ({ id, text: id.toUpperCase(), prob: 0.5, poolYes: 100, poolNo: 100, ...extra }) as Answer

const metric = (answerId: string | null, extra: Partial<ContractMetric> = {}) =>
  ({
    answerId,
    contractId: 'm',
    userId: 'me',
    hasShares: true,
    hasYesShares: true,
    hasNoShares: false,
    totalShares: { YES: 10 },
    totalSpent: { YES: 5 },
    invested: 5,
    payout: 5,
    profit: 0,
    totalAmountInvested: 5,
    totalAmountSold: 0,
    loan: 0,
    marginLoan: 0,
    ...extra,
  }) as ContractMetric

describe('rowPosition', () => {
  const market = (answers: Answer[]) =>
    ({
      id: 'm',
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      shouldAnswersSumToOne: false,
      isResolved: false,
      answers,
    }) as unknown as Contract

  it('leaves out answers that have settled while the market is open', () => {
    const metrics = [metric(null), metric('a'), metric('b')]
    const open = rowPosition(market([answer('a'), answer('b')]), metrics)
    expect(open).toMatchObject({ answerCount: 2 })

    const oneSettled = rowPosition(
      market([answer('a', { resolution: 'YES', resolutionTime: 1 }), answer('b')]),
      metrics
    )
    expect(oneSettled).toMatchObject({ answer: 'B', outcome: 'YES' })

    const allSettled = rowPosition(
      market([
        answer('a', { resolution: 'YES', resolutionTime: 1 }),
        answer('b', { resolution: 'NO', resolutionTime: 2 }),
      ]),
      metrics
    )
    expect(allSettled).toBeUndefined()
  })
})
