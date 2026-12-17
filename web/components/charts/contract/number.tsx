import { useMemo } from 'react'
import { keyBy, last, sum } from 'lodash'
import { scaleLinear, scaleTime } from 'd3-scale'
import { CPMMNumericContract } from 'common/contract'
import { NUMERIC_GRAPH_COLOR } from 'common/numeric-constants'
import { getVisibleNumericYRange } from '../helpers'
import { getEndDate, getRightmostVisibleDate } from '../chart-zoom'
import type { ZoomParams } from '../chart-zoom'
import { SingleValueHistoryChart } from '../svg-charts'
import { SingleContractChartTooltip } from './single-value'
import { map, zip } from 'd3-array'
import {
  formatNumberExpectedValue,
  getNumberExpectedValue,
  answerTextToMidpoint,
} from 'common/src/number'
import { MultiPoints } from 'common/chart'
import { getAnswerProbAtEveryBetTime } from 'common/contract-params'

const getBetPoints = (contract: CPMMNumericContract, bets: MultiPoints) => {
  const filledInBetPoints = getAnswerProbAtEveryBetTime(bets, contract)
  const answerTexts = keyBy(contract.answers, 'id')
  // multiply the prob value by the value of the bucket
  const expectedValues = Object.entries(filledInBetPoints).map(([answerId, pts]) =>
    pts.map((pt) => ({
      x: pt.x,
      y: pt.y * answerTextToMidpoint(answerTexts[answerId].text),
    }))
  )
  return map(zip(...expectedValues), (group) => ({
    y: sum(group.map((pt) => pt.y)) ?? 0,
    x: group[0].x,
  }))
}

export const NumberContractChart = (props: {
  contract: CPMMNumericContract
  multiPoints: MultiPoints
  width: number
  height: number
  zoomParams?: ZoomParams
  showZoomer?: boolean
  zoomY?: boolean
}) => {
  const { contract, width, multiPoints, height, zoomParams, showZoomer, zoomY } = props
  const { min, max } = contract
  const start = contract.createdTime
  const end = getEndDate(contract)
  const startP = getNumberExpectedValue(contract, true)
  const endP = getNumberExpectedValue(contract)
  const stringifiedMultiPoints = JSON.stringify(multiPoints)
  const betPoints = useMemo(() => getBetPoints(contract, multiPoints), [stringifiedMultiPoints])
  const now = useMemo(() => Date.now(), [stringifiedMultiPoints])

  const singlePointData = useMemo(
    () => [...betPoints, { x: end ?? now, y: endP }],
    [JSON.stringify(betPoints), start, startP, end, endP]
  )
  const rightmostDate = getRightmostVisibleDate(end, last(betPoints)?.x, now)
  const xScale = scaleTime([start, rightmostDate], [0, width])

  const [yMin, yMax] = getVisibleNumericYRange({
    data: singlePointData,
    contractMin: min,
    contractMax: max,
    zoomY,
    zoomParams,
  })
  const isYZoomed = yMin !== min || yMax !== max
  const yScale = scaleLinear([yMin, yMax], [height, 0])
  if (isYZoomed) yScale.nice()
  return (
    <SingleValueHistoryChart
      w={width}
      h={height}
      xScale={xScale}
      yScale={yScale}
      negativeThreshold={min}
      zoomParams={zoomParams}
      showZoomer={showZoomer}
      data={singlePointData}
      Tooltip={(props) => (
        <SingleContractChartTooltip
          ttProps={props}
          xScale={zoomParams?.viewXScale ?? xScale}
          formatY={(y) => formatNumberExpectedValue(y, contract)}
        />
      )}
      color={NUMERIC_GRAPH_COLOR}
    />
  )
}
