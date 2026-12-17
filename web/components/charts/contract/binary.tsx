import { scaleLinear, scaleTime } from 'd3-scale'
import { first, last, maxBy, minBy } from 'lodash'
import { useMemo } from 'react'

import { getDisplayProbability } from 'common/calculate'
import { ChartPosition } from 'common/chart-position'
import { BinaryContract } from 'common/contract'
import { YES_GRAPH_COLOR } from 'common/envs/constants'
import { ChartAnnotation } from 'common/chart-annotation'
import { buildArray } from 'common/util/array'
import { SingleValueHistoryChart } from '../svg-charts'
import { formatPct, PointerMode } from '../helpers'
import { getEndDate, getRightmostVisibleDate } from '../chart-zoom'
import type { ZoomParams } from '../chart-zoom'
import { SingleContractChartTooltip, SingleContractPoint } from './single-value'
import { GRAPH_Y_DIVISOR } from 'web/components/charts/contract/chart-constants'

const getVisibleYRange = (params: {
  data: SingleContractPoint[]
  zoomY?: boolean
  zoomParams?: ZoomParams
}) => {
  const { data, zoomY, zoomParams } = params

  if (!zoomY || !zoomParams?.xScale) return [0, 1]

  const [minXDate, maxXDate] = zoomParams?.viewXScale.domain() ?? [null, null]
  const [fullMin, fullMax] = zoomParams.xScale.domain()

  if (minXDate.getTime() === fullMin.getTime() && maxXDate.getTime() === fullMax.getTime()) {
    return [0, 1]
  }

  const minYValue = zoomY
    ? Math.max(Math.floor((minBy(data, 'y')?.y ?? 0) * GRAPH_Y_DIVISOR) / GRAPH_Y_DIVISOR, 0)
    : 0
  const maxYValue = zoomY
    ? Math.min(Math.ceil((maxBy(data, 'y')?.y ?? 1) * GRAPH_Y_DIVISOR) / GRAPH_Y_DIVISOR, 1)
    : 1

  return [minYValue, maxYValue]
}

export const BinaryContractChart = (props: {
  contract: BinaryContract
  betPoints: SingleContractPoint[]
  width: number
  height: number
  zoomParams?: ZoomParams
  showZoomer?: boolean
  hoveredAnnotation?: number | null
  setHoveredAnnotation?: (id: number | null) => void
  pointerMode?: PointerMode
  chartAnnotations?: ChartAnnotation[]
  chartPositions?: ChartPosition[]
  hoveredChartPosition?: ChartPosition | null
  setHoveredChartPosition?: (position: ChartPosition | null) => void
  graphColor?: string
  zoomY?: boolean
  startTime?: number
}) => {
  const {
    contract,
    width,
    height,
    zoomParams,
    betPoints,
    showZoomer,
    hoveredAnnotation,
    setHoveredAnnotation,
    pointerMode = 'zoom',
    chartAnnotations,
    chartPositions,
    hoveredChartPosition,
    setHoveredChartPosition,
    graphColor,
    zoomY,
    startTime,
  } = props

  const start = startTime ?? Math.min(first(betPoints)?.x ?? Infinity, contract.createdTime)
  const end = getEndDate(contract)
  // Where the line ends: the chance now, or what the market resolved to, as
  // the server-rendered line and the page's headline show.
  const endP = getDisplayProbability(contract as BinaryContract)
  const stringifiedBetPoints = JSON.stringify(betPoints)

  const now = useMemo(() => Date.now(), [stringifiedBetPoints, endP])
  const data = useMemo(() => {
    return buildArray(...betPoints, { x: end ?? now, y: endP })
  }, [end, endP, betPoints])

  const rightmostDate = getRightmostVisibleDate(end, last(betPoints)?.x, now)

  const xScale = scaleTime([start, rightmostDate], [0, width])

  const [minYValue, maxYValue] = getVisibleYRange({
    data,
    zoomY,
    zoomParams,
  })
  const yScale = scaleLinear([minYValue, maxYValue], [height, 0])

  return (
    <SingleValueHistoryChart
      w={width}
      h={height}
      xScale={xScale}
      yScale={yScale}
      rightmostDate={rightmostDate}
      zoomParams={zoomParams}
      showZoomer={showZoomer}
      yKind="percent"
      data={data}
      color={graphColor ?? YES_GRAPH_COLOR}
      Tooltip={(props) => (
        <SingleContractChartTooltip
          ttProps={props}
          xScale={zoomParams?.viewXScale ?? xScale}
          formatY={formatPct}
        />
      )}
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
