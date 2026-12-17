import { describe, expect, it } from 'vitest'

import { Answer } from './answer'
import { MAX_PAGE_CHART_POINTS } from './chart'
import { MultiContract } from './contract'
import { getPageAnswers, getPageChartLines } from './contract-params'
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

const makeContract = (answers: Answer[], addAnswersMode = 'ANYONE', sort?: string) =>
  ({
    mechanism: 'cpmm-multi-1',
    outcomeType: 'MULTIPLE_CHOICE',
    shouldAnswersSumToOne: true,
    addAnswersMode,
    answers,
    sort,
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

describe('getPageAnswers', () => {
  it('keeps the answers the chart draws, past the first 20 of an oldest-first list', () => {
    // 30 answers, the newest the likeliest: oldest first, they're all past 20.
    const answers = Array.from({ length: 30 }, (_, i) => makeAnswer(`a${i}`, (i + 1) / 465, i))
    const contract = makeContract(answers, 'ANYONE', 'old')
    const charted = getDefaultGraphedAnswerIds(contract, answers)
    expect(charted.every((id) => Number(id.slice(1)) >= 20)).toBe(true)

    const kept = getPageAnswers(contract)
    expect(kept.slice(0, 20).map((a) => a.id)).toEqual(answers.slice(0, 20).map((a) => a.id))
    expect(kept).toHaveLength(20 + charted.length)
    // The page, choosing from what it has, draws the lines that came with it.
    expect(getDefaultGraphedAnswerIds(contract, kept)).toEqual(charted)
  })

  it('adds nothing when the chart draws from the first 20', () => {
    const answers = Array.from({ length: 30 }, (_, i) => makeAnswer(`a${i}`, (30 - i) / 465, i))
    expect(getPageAnswers(makeContract(answers, 'ANYONE', 'old'))).toHaveLength(20)
  })
})
