import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { maxBy, minBy, sortBy, uniqBy } from 'lodash'

import { Bet } from 'common/bet'
import { HistoryPoint, MultiPoints } from 'common/chart'
import { ChartAnnotation } from 'common/chart-annotation'
import { ChartPosition } from 'common/chart-position'
import { BinaryContract, CPMMMultiContract } from 'common/contract'
import { periodDurations } from 'common/period'
import { SizedContainer } from 'web/components/sized-container'
import { useValueStore, ValueStore } from 'web/hooks/use-value-store'
import { DateContext } from 'web/lib/member-timezone'
import { useZoom } from '../chart-zoom'
import type { PointerMode } from '../helpers'
import { BinaryContractChart } from './binary'
import type { ChartRange } from './chart-range'
import {
  ChanceLine,
  clipChanceLines,
  getBinaryChanceChart,
  getChoiceChanceChart,
} from './chance-lines'
import { ChoiceContractChart } from './choice'
import { CHART_PLOT_CLASS } from './static-chance-chart'
import { useDataZoomFetcher, useMultiChoiceDataZoomFetcher } from './zoom-utils'

// The market chart's drawn half: tooltips, the crosshair and zoom. It loads
// after the page, draws in the box the server-rendered lines fill, and says
// when it has drawn so the page can take those away (see market-chart.tsx).

type InteractiveProps = {
  range: ChartRange
  // The Member zoomed in by hand (true), or back out to the whole history.
  onZoom: (zoomed: boolean) => void
  onLoading: (loading: boolean) => void
  onDrawn: () => void
  // The lines as drawn, over the stretch of time shown: what the legend, the
  // chart's accessible name and its table describe once the chart is drawn.
  onDrawnLines: (lines: ChanceLine[]) => void
  pointerMode: PointerMode
  chartAnnotations: ChartAnnotation[]
  hoveredAnnotation: number | null
  setHoveredAnnotation: (id: number | null) => void
  chartPositions: ChartPosition[]
  hoveredChartPosition: ChartPosition | null
  setHoveredChartPosition: (position: ChartPosition | null) => void
}

export function BinaryInteractiveChart(
  props: InteractiveProps & {
    contract: BinaryContract
    points: HistoryPoint<Partial<Bet>>[]
  }
) {
  const { contract, range, onZoom, onLoading, onDrawn } = props
  const zoomParams = useRangeZoom(range, onZoom)
  const { points, loading } = useDataZoomFetcher({
    contract,
    viewXScale: zoomParams.viewXScale,
    points: props.points,
    isZoomed: range !== 'allTime',
  })
  useEffect(() => onLoading(loading), [loading])
  const { renderedAt } = useContext(DateContext)
  const lines = useMemo(
    () => getBinaryChanceChart(contract, points, renderedAt).lines,
    [contract, points, renderedAt]
  )
  useReportDrawnLines(lines, range, zoomParams.viewXScale, props.onDrawnLines)

  return (
    <SizedContainer className={CHART_PLOT_CLASS + ' text-primary-700'}>
      {(w, h) => (
        <>
          <BinaryContractChart
            width={w}
            height={h}
            contract={contract}
            betPoints={points}
            zoomParams={zoomParams}
            graphColor="currentColor"
            zoomY
            pointerMode={props.pointerMode}
            chartAnnotations={props.chartAnnotations}
            hoveredAnnotation={props.hoveredAnnotation}
            setHoveredAnnotation={props.setHoveredAnnotation}
            chartPositions={props.chartPositions}
            hoveredChartPosition={props.hoveredChartPosition}
            setHoveredChartPosition={props.setHoveredChartPosition}
          />
          <Drawn onDrawn={onDrawn} />
        </>
      )}
    </SizedContainer>
  )
}

export function ChoiceInteractiveChart(
  props: InteractiveProps & {
    contract: CPMMMultiContract
    // The history the page was rendered with, and what it knows of it: see
    // useMultiChoiceDataZoomFetcher.
    points: MultiPoints
    serverLastBetTime: number | undefined
    serverPointAnswerIds: string[]
    latestPageBetTime: number | undefined
    hasLiveContract: boolean
    // The answers to draw, and the ones the Member picked (none: the defaults).
    graphedAnswerIds: string[]
    selectedAnswerIds: string[]
    // The answer the pointer rests on in the answer list.
    hoverStore: ValueStore<string | undefined>
  }
) {
  const { contract, range, onZoom, onLoading, onDrawn, hoverStore } = props
  const { graphedAnswerIds, selectedAnswerIds, chartPositions } = props
  const zoomParams = useRangeZoom(range, onZoom)
  const { points, loading } = useMultiChoiceDataZoomFetcher({
    contract,
    viewXScale: zoomParams.viewXScale,
    points: props.points,
    createdTime: contract.createdTime,
    serverLastBetTime: props.serverLastBetTime,
    serverPointAnswerIds: props.serverPointAnswerIds,
    latestPageBetTime: props.latestPageBetTime,
    hasLiveContract: props.hasLiveContract,
    isShown: true,
    isZoomed: range !== 'allTime',
    graphedAnswerIds,
    previewStore: hoverStore,
  })
  useEffect(() => onLoading(loading), [loading])
  const { renderedAt } = useContext(DateContext)
  const graphedKey = graphedAnswerIds.join(',')
  const lines = useMemo(
    () => getChoiceChanceChart(contract, points, graphedAnswerIds, renderedAt).lines,
    [contract, points, graphedKey, renderedAt]
  )
  useReportDrawnLines(lines, range, zoomParams.viewXScale, props.onDrawnLines)

  // Read here, so that moving the pointer over the answer list re-renders the
  // chart and nothing else.
  const hoverAnswerId = useValueStore(hoverStore)
  const shownPositions = useMemo(
    () =>
      chartPositions.filter((cp) =>
        hoverAnswerId
          ? cp.answerId === hoverAnswerId
          : selectedAnswerIds.length === 0 ||
            (cp.answerId && selectedAnswerIds.includes(cp.answerId))
      ),
    [chartPositions, hoverAnswerId, selectedAnswerIds]
  )

  return (
    <SizedContainer className={CHART_PLOT_CLASS}>
      {(w, h) => (
        <>
          <ChoiceContractChart
            width={w}
            height={h}
            contract={contract}
            multiPoints={points}
            zoomParams={zoomParams}
            zoomY
            highlightAnswerId={hoverAnswerId}
            selectedAnswerIds={graphedAnswerIds}
            pointerMode={props.pointerMode}
            chartAnnotations={props.chartAnnotations}
            hoveredAnnotation={props.hoveredAnnotation}
            setHoveredAnnotation={props.setHoveredAnnotation}
            chartPositions={shownPositions}
            hoveredChartPosition={props.hoveredChartPosition}
            setHoveredChartPosition={props.setHoveredChartPosition}
          />
          <Drawn onDrawn={onDrawn} />
        </>
      )}
    </SizedContainer>
  )
}

// Reports the lines over the time shown, cut down to the chances the legend
// and table read: each line's first, lowest, highest and last. Only a change
// in those is reported.
const useReportDrawnLines = (
  lines: ChanceLine[],
  range: ChartRange,
  viewXScale: { domain: () => Date[] },
  onDrawnLines: (lines: ChanceLine[]) => void
) => {
  const [viewStart, viewEnd] = viewXScale.domain().map((d) => d.valueOf())
  const zoomed = range !== 'allTime' && Number.isFinite(viewStart) && viewEnd > viewStart
  const shown = useMemo(
    () =>
      (zoomed ? clipChanceLines(lines, viewStart, viewEnd) : lines).map((line) => ({
        ...line,
        points: sortBy(
          uniqBy(
            [line.points[0], minBy(line.points, 'y'), maxBy(line.points, 'y'), line.points.at(-1)],
            (p) => p
          ).filter((p) => p !== undefined),
          (p) => p.x
        ),
      })),
    [lines, zoomed, zoomed && viewStart, zoomed && viewEnd]
  )
  const shownKey = JSON.stringify(shown)
  useEffect(() => onDrawnLines(shown), [shownKey])
}

// Says the chart has drawn, before the browser paints it.
function Drawn(props: { onDrawn: () => void }) {
  const { onDrawn } = props
  useLayoutEffect(() => onDrawn(), [])
  return null
}

// The chart's zoom, following the range control: a picked range zooms to the
// last day, week or month (all of a younger market's life), and a zoom by hand
// is reported back, which the control shows as no range.
const useRangeZoom = (range: ChartRange, onZoom: (zoomed: boolean) => void) => {
  // Set while the range control zooms the chart, so that its zoom isn't taken
  // for the Member's own.
  const applyingRange = useRef(false)
  const zoomParams = useZoom((scale) => {
    if (!applyingRange.current) onZoom(!!scale)
  })
  // The chart's width, once it has set its scale: until then there is nothing
  // to zoom. A new width resets the scale, so the range is applied again.
  const [left, right] = zoomParams.xScale.range()
  const width = Math.abs(right - left) > 1 ? right - left : undefined

  useEffect(() => {
    if (width === undefined || range === 'custom') return
    applyingRange.current = true
    try {
      if (range === 'allTime') {
        zoomParams.rescale(null)
      } else {
        const [start, end] = zoomParams.xScale.domain().map((d) => d.valueOf())
        zoomParams.rescaleBetween(Math.max(start, end - periodDurations[range]), end)
      }
    } finally {
      applyingRange.current = false
    }
  }, [range, width])

  return zoomParams
}
