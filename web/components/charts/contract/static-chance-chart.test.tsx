import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, test } from 'vitest'

import { Answer } from 'common/answer'
import { getAnswerProbability, getDisplayProbability } from 'common/calculate'
import { BinaryContract, CPMMMultiContract } from 'common/contract'
import { setInstanceTimezoneSource } from 'common/instance-timezone'
import { formatPercent } from 'common/util/format'
import { DateContext } from 'web/lib/member-timezone'
import { getAnswerColor } from './answer-colors'
import {
  clipChanceLines,
  getBinaryChanceChart,
  getChoiceChanceChart,
  getLonePoint,
  getStepPath,
  withOpeningLines,
} from './chance-lines'
import { StaticChanceLines, StaticMarketChart } from './static-chance-chart'

const opened = Date.parse('2027-01-01T08:00:00Z')
const renderedAt = Date.parse('2027-01-11T08:00:00Z')

afterEach(() => setInstanceTimezoneSource(() => undefined))

const binary = (overrides: Partial<BinaryContract> = {}) =>
  ({
    id: 'c1',
    outcomeType: 'BINARY',
    mechanism: 'cpmm-1',
    createdTime: opened,
    closeTime: renderedAt + 86_400_000,
    lastBetTime: opened + 3_600_000,
    pool: { YES: 39, NO: 61 },
    p: 0.5,
    initialProbability: 0.5,
    ...overrides,
  }) as BinaryContract

const answer = (id: string, index: number, prob: number) =>
  ({
    id,
    index,
    text: `Answer ${id}`,
    createdTime: opened,
    poolYes: 100 * (1 - prob),
    poolNo: 100 * prob,
    p: 0.5,
    prob,
  }) as Answer

const choice = (answers: Answer[]) =>
  ({
    id: 'c2',
    outcomeType: 'MULTIPLE_CHOICE',
    mechanism: 'cpmm-multi-1',
    shouldAnswersSumToOne: true,
    addAnswersMode: 'ANYONE',
    createdTime: opened,
    closeTime: renderedAt + 86_400_000,
    lastBetTime: opened + 7_200_000,
    answers,
  }) as unknown as CPMMMultiContract

function render(node: React.ReactNode) {
  setInstanceTimezoneSource(() => 'America/Los_Angeles')
  const dates = {
    timeZone: 'America/Los_Angeles',
    renderedAt,
    chosen: false,
    chooseTimezone: () => {},
  }
  return renderToStaticMarkup(<DateContext.Provider value={dates}>{node}</DateContext.Provider>)
}

// The last vertical position a path reaches, in its 1000-unit square.
const lastY = (d: string) => Number(d.match(/(?:V|M\S+ )([\d.]+)$/)?.[1])

test('a yes/no chart runs to now and ends at the exact current chance', () => {
  const contract = binary()
  const history = [
    { x: opened, y: 0.5 },
    { x: opened + 1_000, y: 0.3 },
    { x: opened + 3_600_000, y: 0.61 },
  ]
  const { lines, frame } = getBinaryChanceChart(contract, history, renderedAt)
  const chance = getDisplayProbability(contract)
  assert.equal(frame.end, renderedAt)
  assert.deepEqual(lines[0].points.at(-1), { x: renderedAt, y: chance })

  const d = getStepPath(lines[0].points, frame)
  assert.ok(d.startsWith('M0 500'))
  assert.ok(d.includes('H1000V'))
  assert.equal(lastY(d), Math.round((1 - chance) * 10000) / 10)

  const html = render(<StaticMarketChart contract={contract} points={history} />)
  assert.match(html, /<path d="M0 500[^"]*"/)
  assert.match(html, new RegExp(`data-chance="${formatPercent(chance)}"`))
  // The lowest and highest chances are in the table for screen readers.
  assert.match(html, /<td>50%<\/td><td>30%<\/td><td>61%<\/td><td>61%<\/td>/)
  assert.match(html, /role="img" aria-label="Yes · 50% to 61%"/)
  assert.doesNotMatch(html, /NaN|Infinity/)
  // The line is Yes's teal, and the axis reads in whole percents, as the
  // drawn chart's does.
  assert.match(html, /<g class="text-teal-700">/)
  for (const tick of ['0%', '50%', '100%']) assert.ok(html.includes(`>${tick}</span>`), tick)
  assert.doesNotMatch(html, />(0|100)\.0%</)
})

test('a market resolved to a chance ends at that chance', () => {
  const contract = binary({
    resolution: 'MKT',
    resolutionProbability: 0.72,
    resolutionTime: renderedAt - 1,
  })
  const { lines } = getBinaryChanceChart(contract, [{ x: opened, y: 0.5 }], renderedAt)
  assert.equal(lines[0].points.at(-1)?.y, 0.72)
})

test('a closed market’s chart ends when it closed, and a market with no bets is a level line', () => {
  const closeTime = opened + 86_400_000
  const contract = binary({ closeTime, lastBetTime: undefined })
  const { lines, frame } = getBinaryChanceChart(contract, [], renderedAt)
  assert.equal(frame.end, closeTime)
  assert.deepEqual(
    lines[0].points.map((p) => p.x),
    [opened, closeTime]
  )
  assert.equal(new Set(lines[0].points.map((p) => p.y)).size, 1)
  const html = render(<StaticMarketChart contract={contract} points={[]} />)
  assert.doesNotMatch(html, /NaN|Infinity/)
})

test('a multiple choice chart draws its graphed answers in palette order with their colours', () => {
  const answers = [answer('b', 1, 0.3), answer('a', 0, 0.2), answer('c', 2, 0.5)]
  const contract = choice(answers)
  const history = {
    a: [{ x: opened, y: 0.33 }],
    b: [{ x: opened, y: 0.33 }],
    c: [
      { x: opened, y: 0.33 },
      { x: opened + 7_200_000, y: 0.5 },
    ],
  }
  const { lines, frame } = getChoiceChanceChart(contract, history, ['c', 'b', 'a'], renderedAt)
  assert.deepEqual(
    lines.map((l) => l.id),
    ['a', 'b', 'c']
  )
  assert.deepEqual(
    lines.map((l) => l.color),
    [answers[1], answers[0], answers[2]].map(getAnswerColor)
  )
  for (const line of lines) {
    assert.equal(line.points.at(-1)?.y, getAnswerProbability(contract, line.id))
    assert.equal(line.points.at(-1)?.x, renderedAt)
  }
  // The chance axis fits the lines, on twentieths.
  assert.deepEqual([frame.lo, frame.hi], [0.2, 0.5])

  const html = render(<StaticMarketChart contract={contract} points={history} />)
  const drawn = [...html.matchAll(/data-line="(\w+)"/g)].map((m) => m[1])
  assert.deepEqual(drawn, ['a', 'b', 'c'])
  const legend = [...html.matchAll(/title="Answer (\w+)"/g)].map((m) => m[1])
  assert.deepEqual(legend, ['a', 'b', 'c'])
  assert.doesNotMatch(html, /NaN|Infinity/)
})

test('before the first bet, an answer the page has no line for gets its opening one', () => {
  const answers = [answer('a', 0, 0.4), answer('b', 1, 0.35), answer('c', 2, 0.25)]
  const contract = {
    ...choice(answers),
    addAnswersMode: 'DISABLED',
    lastBetTime: undefined,
    initialProbabilities: { a: 0.4, b: 0.35, c: 0.25 },
  } as unknown as CPMMMultiContract
  const history = { a: [{ x: opened, y: 0.4 }], b: [] }

  // Only the answers asked for, and only where a line is missing.
  const filled = withOpeningLines(contract, history, ['a', 'c'])
  assert.equal(filled.a, history.a)
  assert.deepEqual(filled.b, [])
  assert.deepEqual(filled.c, [{ x: opened, y: 0.25 }])
  assert.equal(withOpeningLines(contract, history, ['a']), history)

  // The answer picked alone is a level line at its chance, not an empty chart.
  const { lines, frame } = getChoiceChanceChart(contract, filled, ['c'], renderedAt)
  assert.deepEqual(
    lines.map((l) => l.id),
    ['c']
  )
  assert.deepEqual(lines[0].points, [
    { x: opened, y: 0.25 },
    { x: renderedAt, y: getAnswerProbability(contract, 'c') },
  ])
  assert.ok(Number.isFinite(frame.lo) && Number.isFinite(frame.hi))
})

test('before the first bet, an answer added since the page was made shows as a dot', () => {
  // The page keeps the time it was made at. An answer added after that starts
  // where the chart ends: a line with no length.
  const added = { ...answer('c', 2, 0.5), createdTime: renderedAt + 300_000 }
  const answers = [answer('a', 0, 0.5), answer('b', 1, 0.5), added]
  const contract = {
    ...choice(answers),
    shouldAnswersSumToOne: false,
    lastBetTime: undefined,
  } as unknown as CPMMMultiContract
  const history = { a: [{ x: opened, y: 0.5 }], b: [{ x: opened, y: 0.5 }] }
  const ids = ['a', 'b', 'c']
  const chart = getChoiceChanceChart(
    contract,
    withOpeningLines(contract, history, ids),
    ids,
    renderedAt
  )
  assert.equal(chart.frame.end, added.createdTime)
  const [a, , c] = chart.lines
  assert.equal(getLonePoint(a.points, chart.frame), undefined)
  assert.deepEqual(getLonePoint(c.points, chart.frame), { left: 1, top: 0.5 })

  const marked = render(<StaticChanceLines chart={chart} lonePoints />)
  assert.deepEqual(
    [...marked.matchAll(/data-point="(\w+)"/g)].map((m) => m[1]),
    ['c']
  )
  assert.match(marked, /data-point="c"[^>]*style="left:100%;top:50%;background-color:[^"]+"/)
  // Only where it is asked for: a drawn chart taking over would draw no dot.
  assert.doesNotMatch(render(<StaticChanceLines chart={chart} />), /data-point/)
})

test('an answer without a line yet is left for the drawn chart to fetch', () => {
  const answers = [answer('a', 0, 0.4), answer('b', 1, 0.6)]
  const { lines } = getChoiceChanceChart(
    choice(answers),
    { a: [{ x: opened, y: 0.5 }] },
    ['a', 'b'],
    renderedAt
  )
  assert.deepEqual(
    lines.map((l) => l.id),
    ['a']
  )
})

test('an answer sharing an earlier answer’s colour is drawn dashed, line and swatch', () => {
  const answers = [answer('a', 0, 0.4), answer('i', 8, 0.3), answer('b', 1, 0.3)]
  const contract = choice(answers)
  const history = Object.fromEntries(answers.map((a) => [a.id, [{ x: opened, y: 0.33 }]]))
  const { lines } = getChoiceChanceChart(contract, history, ['a', 'b', 'i'], renderedAt)
  assert.deepEqual(
    lines.map((l) => [l.id, !!l.dashed]),
    [
      ['a', false],
      ['b', false],
      ['i', true],
    ]
  )
  assert.equal(lines[2].color, lines[0].color)
  const html = render(<StaticMarketChart contract={contract} points={history} />)
  assert.match(html, /stroke-dasharray="6 4"[^>]*data-line="i"/)
  assert.doesNotMatch(html, /stroke-dasharray="6 4"[^>]*data-line="a"/)
  assert.equal(html.match(/data-swatch="dashed"/g)?.length, 1)
})

test('the chart’s first and last dates carry their exact time', () => {
  const html = render(<StaticMarketChart contract={binary()} points={[]} />)
  assert.match(html, /<time dateTime="2027-01-01T08:00:00.000Z" title="Jan 1, 2027, 12:00 AM PST">/)
})

test('lines clipped to a window open at their chance then and close at its edge', () => {
  const line = {
    id: 'a',
    label: 'A',
    color: 'red',
    points: [
      { x: 0, y: 0.5 },
      { x: 10, y: 0.6 },
      { x: 20, y: 0.7 },
      { x: 30, y: 0.8 },
    ],
  }
  const [clipped] = clipChanceLines([line], 15, 25)
  assert.deepEqual(clipped.points, [
    { x: 15, y: 0.6 },
    { x: 20, y: 0.7 },
    { x: 25, y: 0.7 },
  ])
  // A line that starts after the window has nothing in it.
  assert.deepEqual(clipChanceLines([{ ...line, points: [{ x: 40, y: 0.2 }] }], 15, 25), [])
  // Nor does one that ended before it, like an answer that settled earlier.
  assert.deepEqual(clipChanceLines([{ ...line, points: line.points.slice(0, 2) }], 15, 25), [])
})

test('clipping a settled series also removes its colour collision', () => {
  const lines = [
    {
      id: 'past',
      label: 'Past',
      color: 'blue',
      points: [
        { x: 0, y: 0.5 },
        { x: 5, y: 1 },
      ],
    },
    {
      id: 'open',
      label: 'Open',
      color: 'blue',
      dashed: true,
      points: [
        { x: 0, y: 0.4 },
        { x: 20, y: 0.5 },
      ],
    },
  ]
  assert.deepEqual(clipChanceLines(lines, 10, 20), [
    {
      ...lines[1],
      dashed: false,
      points: [
        { x: 10, y: 0.4 },
        { x: 20, y: 0.5 },
      ],
    },
  ])
})
