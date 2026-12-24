import { sortBy } from 'lodash'

import {
  getAnswerProbability,
  getDisplayProbability,
  getInitialAnswerProbability,
} from 'common/calculate'
import { HistoryPoint, MultiPoints } from 'common/chart'
import { BinaryContract, MultiContract } from 'common/contract'
import { getFittedProbDomain, getStepValueAt } from 'common/multi-chart'
import { getEndDate } from 'web/components/charts/chart-zoom'
import { getAnswerColor, getDashedAnswerIds } from 'web/components/charts/contract/answer-colors'
import { GRAPH_Y_DIVISOR } from 'web/components/charts/contract/chart-constants'

// What a market's chance chart draws, worked out without drawing it, so the
// server can put the lines in the page and the drawn chart can take over.

export type ChanceLine = {
  id: string
  label: string
  // A CSS colour. `currentColor` takes the colour of `colorClass`.
  color: string
  colorClass?: string
  // Drawn dashed: an earlier line has the same colour.
  dashed?: boolean
  // In time order. The last is the line's chance now, or where it ended.
  points: { x: number; y: number }[]
}

// The time and chance the chart spans.
type ChanceFrame = { start: number; end: number; lo: number; hi: number }

export type ChanceChart = { lines: ChanceLine[]; frame: ChanceFrame }

const isFinitePoint = (p: { x: number; y: number }) => Number.isFinite(p.x) && Number.isFinite(p.y)

// The yes/no chart: one line, from the market's opening to now (or to when it
// closed or resolved), ending at the exact chance the page shows.
export const getBinaryChanceChart = (
  contract: BinaryContract,
  history: HistoryPoint[],
  now: number
): ChanceChart => {
  const points = history.filter(isFinitePoint)
  const lastBetTime = Math.max(contract.lastBetTime ?? 0, points.at(-1)?.x ?? 0)
  const end = getEndDate(contract, now) ?? Math.max(now, lastBetTime)
  const start = Math.min(points[0]?.x ?? Infinity, contract.createdTime)
  const chance = getDisplayProbability(contract)
  const opening = points.length ? [] : [{ x: start, y: chance }]
  return {
    lines: [
      {
        id: 'YES',
        label: 'Yes',
        color: 'currentColor',
        // Yes is teal, as on its Bet button.
        colorClass: 'text-teal-700',
        points: [...opening, ...points.map(({ x, y }) => ({ x, y })), { x: end, y: chance }],
      },
    ],
    frame: { start, end, lo: 0, hi: 1 },
  }
}

// The multiple choice chart: a line for each answer in `answerIds` that has a
// history, in palette order, each ending at the answer's current chance (or
// where it resolved). The chance axis is fitted to the lines.
export const getChoiceChanceChart = (
  contract: MultiContract,
  history: MultiPoints,
  answerIds: string[],
  now: number
): ChanceChart => {
  const answers = sortBy(
    contract.answers.filter((a) => answerIds.includes(a.id)),
    (a) => a.index
  )
  const lastTimes = answers.map((a) => history[a.id]?.at(-1)?.x ?? 0)
  const end = getEndDate(contract, now) ?? Math.max(now, contract.lastBetTime ?? 0, ...lastTimes)
  const start = contract.createdTime

  const lines: ChanceLine[] = []
  const drawn = answers.filter((a) => history[a.id]?.some(isFinitePoint))
  const dashed = getDashedAnswerIds(drawn)
  for (const answer of drawn) {
    const points = (history[answer.id] ?? []).filter(isFinitePoint).map(({ x, y }) => ({ x, y }))
    const chance = getAnswerProbability(contract, answer.id)
    const until = answer.resolution ? answer.resolutionTime : end
    lines.push({
      id: answer.id,
      label: answer.isOther ? 'Other' : answer.text,
      color: getAnswerColor(answer),
      ...(dashed.has(answer.id) && { dashed: true }),
      points: until === undefined ? points : [...points, { x: until, y: chance }],
    })
  }

  let min = Infinity
  let max = -Infinity
  for (const line of lines) {
    for (const p of line.points) {
      if (p.x < start || p.x > end) continue
      min = Math.min(min, p.y)
      max = Math.max(max, p.y)
    }
  }
  const [lo, hi] = getFittedProbDomain(min, max, GRAPH_Y_DIVISOR)
  return { lines, frame: { start, end, lo, hi } }
}

// A multiple choice market's lines before its first bet. The page comes with
// the lines its chart draws first (getPageChartLines), and the drawn chart
// fetches any other the Member picks. Before a bet there is no drawn chart and
// nothing to fetch: such an answer's line starts where the answer did, as the
// server starts the others (getPointsFromBetRows).
export const withOpeningLines = (
  contract: MultiContract,
  history: MultiPoints,
  answerIds: string[]
): MultiPoints => {
  const missing = contract.answers.filter(
    (a) => answerIds.includes(a.id) && !history[a.id]?.some(isFinitePoint)
  )
  if (missing.length === 0) return history
  const opening: MultiPoints = {}
  for (const answer of missing) {
    const y =
      getInitialAnswerProbability(contract, answer) ?? getAnswerProbability(contract, answer.id)
    opening[answer.id] = [{ x: Math.max(answer.createdTime, contract.createdTime), y }]
  }
  return { ...history, ...opening }
}

export const chanceLineIntersects = (points: ChanceLine['points'], start: number, end: number) =>
  (points[0]?.x ?? Infinity) <= end && (points.at(-1)?.x ?? -Infinity) >= start

// The lines over part of the chart's span, as a zoomed chart shows them.
export const clipChanceLines = (lines: ChanceLine[], start: number, end: number) => {
  const colors = new Set<string>()
  return lines.flatMap((line) => {
    const { points } = line
    if (!chanceLineIntersects(points, start, end)) return []
    const opening = getStepValueAt(points, start)
    const inside = points.filter((p) => p.x > start && p.x <= end)
    const clipped = [...(opening === undefined ? [] : [{ x: start, y: opening }]), ...inside]
    const last = clipped.at(-1)
    if (!last) return []
    // A line that goes on past the window ends at its edge.
    if (last.x < end && (points.at(-1)?.x ?? 0) > end) clipped.push({ x: end, y: last.y })
    const dashed = colors.has(line.color)
    colors.add(line.color)
    return [{ ...line, dashed, points: clipped }]
  })
}

export const CHANCE_VIEW_SIZE = 1000
const round = (n: number) => Math.round(n * 10) / 10
const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1)

// Where a time and a chance fall in a CHANCE_VIEW_SIZE square.
const toView = (frame: ChanceFrame) => {
  const { start, end, lo, hi } = frame
  const span = end - start
  return {
    x: (t: number) => (span > 0 ? round(clamp01((t - start) / span) * CHANCE_VIEW_SIZE) : 0),
    y: (p: number) => round((1 - clamp01((p - lo) / (hi - lo || 1))) * CHANCE_VIEW_SIZE),
  }
}

// A line as an SVG path in a CHANCE_VIEW_SIZE square: level until the next
// point, then straight up or down to it, as the drawn chart steps.
export const getStepPath = (points: { x: number; y: number }[], frame: ChanceFrame) => {
  const { x, y } = toView(frame)
  return points.map((p, i) => (i === 0 ? `M${x(p.x)} ${y(p.y)}` : `H${x(p.x)}V${y(p.y)}`)).join('')
}

// Where a line that spans no time sits, as fractions of the plot from its left
// and its top. An answer added as the chart ends has only begun: there is no
// length of line to draw, only where it stands. Undefined for any other line.
export const getLonePoint = (points: { x: number; y: number }[], frame: ChanceFrame) => {
  const last = points.at(-1)
  if (!last) return undefined
  const { x, y } = toView(frame)
  const at = x(last.x)
  if (points.some((p) => x(p.x) !== at)) return undefined
  return { left: at / CHANCE_VIEW_SIZE, top: y(last.y) / CHANCE_VIEW_SIZE }
}

// The area under a line, down to the bottom of the square.
export const getAreaPath = (points: { x: number; y: number }[], frame: ChanceFrame) => {
  if (!points.length) return ''
  const { x } = toView(frame)
  return `${getStepPath(points, frame)}V${CHANCE_VIEW_SIZE}H${x(points[0].x)}Z`
}

// Where a value-axis tick falls, from the top, as a fraction of the height.
export const getTickOffset = (tick: number, frame: ChanceFrame) =>
  1 - clamp01((tick - frame.lo) / (frame.hi - frame.lo || 1))
