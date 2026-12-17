import { Answer } from 'common/answer'
import { getAnswerProbability } from 'common/calculate'
import { HistoryPoint, MultiPoints } from 'common/chart'
import { ChartPosition } from 'common/chart-position'
import { CPMMMultiContract, MultiContract } from 'common/contract'
import { getFittedProbDomain } from 'common/multi-chart'
import { ChartAnnotation } from 'common/chart-annotation'
import { buildArray } from 'common/util/array'

import { scaleLinear, scaleTime } from 'd3-scale'
import { last, mapValues, pick, sortBy } from 'lodash'
import { useMemo } from 'react'
import { Row } from 'web/components/layout/row'
import { MultiValueHistoryChart } from '../svg-charts'
import { formatDateInRange, formatPct, PointerMode, TooltipProps } from '../helpers'
import { getEndDate, getRightmostVisibleDate } from '../chart-zoom'
import type { ZoomParams } from '../chart-zoom'
import { GRAPH_Y_DIVISOR } from 'web/components/charts/contract/chart-constants'
import { getAnswerColor, getDashedAnswerIds } from 'web/components/charts/contract/answer-colors'
import { useMemberTimezone } from 'web/lib/member-timezone'

const getAnswers = (contract: MultiContract) => {
  const { answers, outcomeType } = contract
  const validAnswers = (answers ?? []).filter(
    (answer) => answer.id !== '0' || outcomeType === 'MULTIPLE_CHOICE'
  )
  return sortBy(validAnswers, (answer) => answer.index)
}

function useChartAnswers(contract: MultiContract) {
  return useMemo(() => getAnswers(contract), [contract])
}

// One empty object when no points are passed, so the memos below keep theirs.
const NO_POINTS: MultiPoints = {}

export const ChoiceContractChart = (props: {
  contract: CPMMMultiContract
  multiPoints: MultiPoints
  width: number
  height: number
  chartAnnotations?: ChartAnnotation[]
  zoomParams?: ZoomParams
  showZoomer?: boolean
  highlightAnswerId?: string
  selectedAnswerIds?: string[]
  hoveredAnnotation?: number | null
  setHoveredAnnotation?: (id: number | null) => void
  pointerMode?: PointerMode
  chartPositions?: ChartPosition[]
  hoveredChartPosition?: ChartPosition | null
  setHoveredChartPosition?: (position: ChartPosition | null) => void
  zoomY?: boolean
}) => {
  const {
    contract,
    multiPoints = NO_POINTS,
    width,
    height,
    zoomParams,
    showZoomer,
    highlightAnswerId,
    selectedAnswerIds,
    pointerMode,
    setHoveredAnnotation,
    hoveredAnnotation,
    chartAnnotations,
    chartPositions,
    hoveredChartPosition,
    setHoveredChartPosition,
    zoomY,
  } = props

  const start = contract.createdTime
  const end = getEndDate(contract)
  const answers = useChartAnswers(contract)
  const rightestPointX = useMemo(
    () =>
      Math.max(
        ...Object.values(multiPoints).map((p) => last(p)?.x ?? 0),
        contract.lastBetTime ?? 0
      ),
    [multiPoints, contract.lastBetTime]
  )
  // The time of the latest change to the data, not of the latest render.
  const now = useMemo(() => Date.now(), [multiPoints, rightestPointX])

  const data = useMemo(() => {
    const ret = {} as Record<string, { points: HistoryPoint<never>[]; color: string }>

    answers.forEach(
      (a) => {
        const startingPoints = multiPoints[a.id] ?? []
        const additionalPoints = []

        if (a.resolution) {
          if (a.resolutionTime) {
            additionalPoints.push({
              x: a.resolutionTime,
              y: getAnswerProbability(contract, a.id),
            })
          }
        } else {
          additionalPoints.push({
            // Never to the left of the last bet, whose time is the server's
            // and can be ahead of this clock.
            x: end ?? Math.max(now, rightestPointX),
            y: getAnswerProbability(contract, a.id),
          })
        }

        const color = getAnswerColor(a)
        ret[a.id] = { points: [...startingPoints, ...additionalPoints], color }
      },
      [multiPoints]
    )

    return ret
    // `answers` changes with every update to the market, which keeps each
    // line's last point at the answer's current probability.
  }, [answers, multiPoints, start, end, now, rightestPointX])

  const rightmostDate = getRightmostVisibleDate(end, rightestPointX, now)
  const chosenAnswerIds = buildArray(selectedAnswerIds, highlightAnswerId)
  const chosenKey = chosenAnswerIds.join(',')
  const selectedKey = selectedAnswerIds?.join(',')

  // Lines drawn together in one colour: the later answer's is dashed. That is
  // decided among the chosen answers, which the legend lists, so hovering
  // another answer never changes how they're drawn. A hovered line is dashed
  // when its colour is already on the chart.
  const graphedData = useMemo(() => {
    const picked = pick(data, chosenAnswerIds)
    const chosen = answers.filter((a) => selectedAnswerIds?.includes(a.id))
    const dashed = getDashedAnswerIds(chosen)
    const chosenColors = new Set(chosen.map((a) => data[a.id]?.color))
    return mapValues(picked, (line, id) => ({
      ...line,
      dashed: selectedAnswerIds?.includes(id) ? dashed.has(id) : chosenColors.has(line.color),
    }))
  }, [data, chosenKey, selectedKey, answers])

  // What is on screen, in milliseconds, when the chart can be zoomed.
  const viewDomain = zoomParams?.viewXScale.domain()
  const viewMin = viewDomain?.[0]?.getTime()
  const viewMax = viewDomain?.[1]?.getTime()

  const [lowestPoint, highestPoint] = useMemo(() => {
    if (!zoomY) return [0, 1]

    let minX = start
    let maxX = end

    if (viewMin !== undefined && viewMax !== undefined) {
      minX = viewMin - 1
      maxX = viewMax + 1
    }

    let min = Infinity
    let max = -Infinity

    // Single pass through the data
    Object.values(graphedData).forEach(({ points }) => {
      let foundInRange = false
      let lastTimestamp = null
      let lastTimestampMin = Infinity
      let lastTimestampMax = -Infinity

      for (const point of points) {
        if (point.x >= minX && point.x <= (maxX ?? Infinity)) {
          foundInRange = true
          min = Math.min(min, point.y)
          max = Math.max(max, point.y)
        } else if (point.x < minX) {
          // Only the last timestamp before the window counts: it is the level
          // the line enters the window at. Earlier ones are off screen.
          if (point.x !== lastTimestamp) {
            lastTimestamp = point.x
            lastTimestampMin = point.y
            lastTimestampMax = point.y
          } else {
            // Same timestamp, update min/max
            lastTimestampMin = Math.min(lastTimestampMin, point.y)
            lastTimestampMax = Math.max(lastTimestampMax, point.y)
          }
        } else if (foundInRange) {
          break
        }
      }

      // Don't forget to include the last timestamp's min/max if we found any
      if (lastTimestamp !== null) {
        min = Math.min(min, lastTimestampMin)
        max = Math.max(max, lastTimestampMax)
      }
    })

    return getFittedProbDomain(min, max, GRAPH_Y_DIVISOR)
  }, [graphedData, zoomY, start, end, viewMin, viewMax])

  // The same scale objects from render to render unless something they
  // depend on changes, so the lines are not rebuilt when only the highlighted
  // answer does.
  const xScale = useMemo(
    () => scaleTime([start, rightmostDate], [0, width]),
    [start, rightmostDate, width]
  )
  const yScale = useMemo(
    () => scaleLinear([lowestPoint, highestPoint], [height, 0]),
    [lowestPoint, highestPoint, height]
  )

  return (
    <MultiValueHistoryChart
      w={width}
      h={height}
      xScale={xScale}
      yScale={yScale}
      zoomParams={zoomParams}
      rightmostDate={rightmostDate}
      showZoomer={showZoomer}
      data={graphedData}
      hoveringId={highlightAnswerId}
      Tooltip={
        !zoomParams
          ? undefined
          : (props) => (
              <ChoiceTooltip answers={answers} xScale={zoomParams.viewXScale} ttProps={props} />
            )
      }
      contractId={contract.id}
      hoveredAnnotation={hoveredAnnotation}
      setHoveredAnnotation={setHoveredAnnotation}
      pointerMode={pointerMode}
      chartAnnotations={chartAnnotations}
      chartPositions={chartPositions}
      hoveredChartPosition={hoveredChartPosition}
      setHoveredChartPosition={setHoveredChartPosition}
    />
  )
}

const ChoiceTooltip = (props: {
  ttProps: TooltipProps<HistoryPoint> & { ans: string }
  xScale: any
  answers: Answer[]
}) => {
  const { ttProps, xScale, answers } = props
  const { prev, next, x, ans } = ttProps
  const timeZone = useMemberTimezone()

  if (!prev) return null

  const [start, end] = xScale.domain()

  const d = xScale.invert(x)

  const answer = answers.find((a) => a.id === ans)?.text ?? 'Other'
  const value = formatPct(prev.y)

  const dateLabel = !next ? 'Now' : formatDateInRange(d, start, end, timeZone)

  return (
    <>
      <span className="font-semibold">{dateLabel}</span>
      <div className="flex max-w-xs flex-row justify-between gap-4">
        <Row className="items-center gap-2 overflow-hidden">
          <span className="overflow-hidden text-ellipsis">{answer}</span>
        </Row>
        <span className="text-ink-600">{value}</span>
      </div>
    </>
  )
}
