import { describe, expect, it } from 'vitest'

import { Answer } from './answer'
import { MAX_PAGE_CHART_POINTS } from './chart'
import { MultiContract } from './contract'
import { getPageChartLines } from './contract-params'
import { getDefaultGraphedAnswerIds } from './multi-chart'

const makeAnswer = (id: string, prob: number, index: number): Answer =>
  ({
    id,
    index,
    contractId: 'c1',
    userId: 'u1',
    text: `Answer ${id}`,
    createdTime: 0,
    poolYes: 100 * (1 - prob),
    poolNo: 100 * prob,
    p: 0.5,
    prob,
    totalLiquidity: 100,
    subsidyPool: 0,
    volume: 0,
    probChanges: { day: 0, week: 0, month: 0 },
  }) as Answer

const makeContract = (answers: Answer[], addAnswersMode = 'ANYONE') =>
  ({
    mechanism: 'cpmm-multi-1',
    outcomeType: 'MULTIPLE_CHOICE',
    shouldAnswersSumToOne: true,
    addAnswersMode,
    answers,
  }) as unknown as MultiContract

// Every answer moves with every bet, as in a market whose answers sum to one.
const betPoints = (answers: Answer[], bets: number) =>
  Array.from({ length: bets }, (_, i) =>
    answers.map((a) => ({
      x: 1_000 + i * 1_000,
      y: Math.min(0.99, Math.max(0.01, a.prob + Math.sin(i / 7 + a.index) / 20)),
      answerId: a.id,
    }))
  ).flat()

describe('getPageChartLines', () => {
  it('sends the lines the chart draws first, in no more than the page’s points', () => {
    const answers = Array.from({ length: 9 }, (_, i) => makeAnswer(`a${i}`, (i + 1) / 45, i))
    const contract = makeContract(answers)
    const points = betPoints(answers, 2_000)
    const lines = getPageChartLines(points, contract)

    const graphed = getDefaultGraphedAnswerIds(contract, answers)
    expect(Object.keys(lines).sort()).toEqual([...graphed].sort())
    const total = Object.values(lines).reduce((sum, line) => sum + line.length, 0)
    expect(total).toBeLessThanOrEqual(MAX_PAGE_CHART_POINTS)
    // Each line still ends on the answer's last bet, exactly.
    for (const id of graphed) {
      const own = points.filter((p) => p.answerId === id)
      expect(lines[id].at(-1)).toEqual([own.at(-1)!.x, own.at(-1)!.y])
    }
  })

  it('sends both lines of a market of two answers', () => {
    const answers = [makeAnswer('yes', 0.6, 0), makeAnswer('no', 0.4, 1)]
    const contract = makeContract(answers, 'DISABLED')
    const lines = getPageChartLines(betPoints(answers, 10), contract)
    expect(Object.keys(lines).sort()).toEqual(['no', 'yes'])
    expect(lines.yes).toHaveLength(10)
  })
})
