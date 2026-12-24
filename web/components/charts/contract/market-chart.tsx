import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { ReactNode, useContext, useEffect, useId, useMemo, useState } from 'react'

import { DisplayUser } from 'common/api/user-types'
import { Bet } from 'common/bet'
import { HistoryPoint, MultiPoints } from 'common/chart'
import { ChartAnnotation } from 'common/chart-annotation'
import { BinaryContract, Contract, CPMMMultiContract } from 'common/contract'
import { filterDefined } from 'common/util/array'
import { Row } from 'web/components/layout/row'
import { InfoTip } from 'web/components/widgets/info-tip'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { useAnnotateChartTools } from 'web/hooks/use-chart-annotations'
import { useChartPositions } from 'web/hooks/use-chart-positions'
import { useUser } from 'web/hooks/use-user'
import { createValueStore, ValueStore } from 'web/hooks/use-value-store'
import { DateContext } from 'web/lib/member-timezone'
import { ChartAnnotations, EditChartAnnotationsButton } from '../chart-annotations'
import { ChartPositionsCarousel } from '../chart-positions'
import { UserPositionSearchButton } from '../user-position-search-button'
import {
  ChanceChart,
  ChanceLine,
  getBinaryChanceChart,
  getChoiceChanceChart,
  withOpeningLines,
} from './chance-lines'
import { ChartRange, ChartRangeControl } from './chart-range'
import {
  CHART_BOX_CLASS,
  CHART_BOX_EMPTY_CLASS,
  ChanceHistoryTable,
  ChanceLegend,
  getChanceSummary,
  StaticChanceLines,
} from './static-chance-chart'

// The market chart, for yes/no and multiple choice markets alike. Its lines
// come in the server's HTML, so they show at once and without script. The
// drawn chart (tooltips, crosshair, zoom) loads after the page and takes over
// in the same box, so nothing moves.
//
// Before the first bet there is a level line and nothing to explore: the
// chart is half as tall, with no range, no tools and no drawn chart.

const BinaryInteractiveChart = dynamic(
  () => import('./interactive-market-chart').then((m) => m.BinaryInteractiveChart),
  { ssr: false }
)
const ChoiceInteractiveChart = dynamic(
  () => import('./interactive-market-chart').then((m) => m.ChoiceInteractiveChart),
  { ssr: false }
)

type ChartTools = {
  chartAnnotations: ChartAnnotation[]
  // The Member whose positions the chart marks, and how to change it.
  graphUser?: DisplayUser
  setGraphUser?: (user: DisplayUser | undefined) => void
  userHasBet: boolean
  // Whether anyone has bet on the market.
  hasBets: boolean
}

export function BinaryMarketChart(
  props: ChartTools & {
    contract: BinaryContract
    points: HistoryPoint<Partial<Bet>>[]
  }
) {
  const { contract, points } = props
  const { renderedAt } = useContext(DateContext)
  const chart = useMemo(
    () => getBinaryChanceChart(contract, points, renderedAt),
    [contract, points, renderedAt]
  )
  const tools = useChartTools(contract, props)

  return (
    <MarketChartFrame
      contract={contract}
      tools={tools}
      props={props}
      chart={chart}
      info="Read from left to right: higher means more likely. Pick a range, or drag across the chart to zoom in."
      drawn={(range) => (
        <BinaryInteractiveChart
          {...range}
          {...tools.drawn}
          contract={contract}
          points={points}
          chartPositions={tools.chartPositions}
        />
      )}
    />
  )
}

export function ChoiceMarketChart(
  props: ChartTools & {
    contract: CPMMMultiContract
    // The lines the page was rendered with, and what it knows of them: see
    // useMultiChoiceDataZoomFetcher.
    points: MultiPoints
    serverLastBetTime: number | undefined
    serverPointAnswerIds: string[]
    latestPageBetTime: number | undefined
    hasLiveContract: boolean
    // The answers to draw, and the ones the Member picked (none: the defaults).
    graphedAnswerIds: string[]
    selectedAnswerIds?: string[]
    // The answer the pointer rests on in the answer list, if there is one.
    hoverStore?: ValueStore<string | undefined>
    // Called with the answers the marked Member's positions are on.
    onPositionAnswerIds?: (answerIds: string[]) => void
  }
) {
  const { contract, points, graphedAnswerIds, onPositionAnswerIds, hasBets } = props
  const selectedAnswerIds = props.selectedAnswerIds ?? NO_ANSWER_IDS
  const { renderedAt } = useContext(DateContext)
  const graphedKey = graphedAnswerIds.join(',')
  const chart = useMemo(
    () =>
      getChoiceChanceChart(
        contract,
        // Before the first bet the drawn chart, which fetches the line of an
        // answer picked from the list, isn't there to.
        hasBets ? points : withOpeningLines(contract, points, graphedAnswerIds),
        graphedAnswerIds,
        renderedAt
      ),
    [contract, points, graphedKey, renderedAt, hasBets]
  )
  const ownHoverStore = useMemo(() => createValueStore<string | undefined>(undefined), [])
  const hoverStore = props.hoverStore ?? ownHoverStore
  const tools = useChartTools(contract, props)
  const { chartPositions } = tools

  const positionAnswerIds = filterDefined(chartPositions.map((cp) => cp.answerId))
  useEffect(() => {
    onPositionAnswerIds?.(positionAnswerIds)
  }, [positionAnswerIds.join(',')])

  return (
    <MarketChartFrame
      contract={contract}
      tools={tools}
      props={props}
      chart={chart}
      info="Each line tracks an answer’s chance over time. Select an answer above to isolate it, or pick several to compare them."
      carouselPositions={chartPositions.filter(
        (cp) => cp.answerId && selectedAnswerIds.includes(cp.answerId)
      )}
      drawn={(range) => (
        <ChoiceInteractiveChart
          {...range}
          {...tools.drawn}
          contract={contract}
          points={points}
          serverLastBetTime={props.serverLastBetTime}
          serverPointAnswerIds={props.serverPointAnswerIds}
          latestPageBetTime={props.latestPageBetTime}
          hasLiveContract={props.hasLiveContract}
          graphedAnswerIds={graphedAnswerIds}
          selectedAnswerIds={selectedAnswerIds}
          hoverStore={hoverStore}
          chartPositions={chartPositions}
        />
      )}
    />
  )
}

const NO_ANSWER_IDS: string[] = []

// The annotations and marked positions, which the chart's controls, the drawn
// chart and the lists under it share.
const useChartTools = (contract: Contract, props: ChartTools) => {
  const annotations = useAnnotateChartTools(contract, props.chartAnnotations)
  const positions = useChartPositions(contract, props.graphUser, props.setGraphUser)
  return {
    annotations,
    positions,
    chartPositions: positions.chartPositions,
    // What the drawn chart is given of them.
    drawn: {
      pointerMode: annotations.pointerMode,
      chartAnnotations: annotations.chartAnnotations,
      hoveredAnnotation: annotations.hoveredAnnotation,
      setHoveredAnnotation: annotations.setHoveredAnnotation,
      hoveredChartPosition: positions.hoveredChartPosition,
      setHoveredChartPosition: positions.setHoveredChartPosition,
    },
  }
}

type RangeProps = {
  range: ChartRange
  onZoom: (zoomed: boolean) => void
  onLoading: (loading: boolean) => void
  onDrawn: () => void
  onDrawnLines: (lines: ChanceLine[]) => void
}

function MarketChartFrame(props: {
  contract: Contract
  tools: ReturnType<typeof useChartTools>
  props: ChartTools
  chart: ChanceChart
  info: string
  // The marked positions listed under the chart, if not all of them: a
  // multiple choice chart lists those on the answers picked.
  carouselPositions?: ReturnType<typeof useChartTools>['chartPositions']
  drawn: (range: RangeProps) => ReactNode
}) {
  const { contract, tools, chart, info, drawn } = props
  const { userHasBet, hasBets } = props.props
  const { annotations, positions } = tools
  const isBinary = contract.outcomeType === 'BINARY'
  const currentUser = useUser()
  const headingId = useId()
  const { renderedAt } = useContext(DateContext)
  const open = !contract.isResolved && (!contract.closeTime || contract.closeTime > renderedAt)

  const [range, setRange] = useState<ChartRange>('allTime')
  const [loading, setLoading] = useState(false)
  // Whether the drawn chart has taken over from the server-rendered lines.
  const [isDrawn, setIsDrawn] = useState(false)
  // What it draws, over the time it shows; until then, the server's lines.
  const [drawnLines, setDrawnLines] = useState<ChanceLine[]>()
  const rangeProps: RangeProps = {
    range,
    onZoom: (zoomed) => setRange(zoomed ? 'custom' : 'allTime'),
    onLoading: setLoading,
    onDrawn: () => setIsDrawn(true),
    onDrawnLines: setDrawnLines,
  }
  const lines = (isDrawn && drawnLines) || chart.lines
  const carouselPositions = props.carouselPositions ?? tools.chartPositions

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <Row className="border-ink-200 mt-1 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t pt-2">
        <Row className="items-center gap-1">
          <h2 id={headingId} className="text-ink-900 text-base font-semibold">
            Chance over time
          </h2>
          {hasBets && <InfoTip title="Reading the chart">{info}</InfoTip>}
        </Row>
        {hasBets ? (
          <Row className="min-w-0 flex-wrap items-center justify-end gap-1">
            {loading && <LoadingIndicator spinnerColor="border-ink-400" size="sm" />}
            <UserPositionSearchButton
              userHasBet={userHasBet}
              currentUser={currentUser}
              displayUser={positions.displayUser}
              contract={contract}
              setDisplayUser={positions.setDisplayUser}
            />
            {annotations.enableAdd && (
              <EditChartAnnotationsButton
                pointerMode={annotations.pointerMode}
                setPointerMode={annotations.setPointerMode}
                modAction={annotations.addIsModAction}
              />
            )}
            <ChartRangeControl range={range} setRange={setRange} />
          </Row>
        ) : (
          // As tall as the controls, so the heading keeps its place when they come.
          <p className="text-ink-600 flex min-h-11 items-center text-sm">
            {open ? 'No bets yet' : 'No bets'}
          </p>
        )}
      </Row>
      <figure className="mt-2 min-w-0" aria-busy={loading}>
        <figcaption className="mb-4">
          <ChanceLegend lines={lines} />
        </figcaption>
        <div
          className={hasBets ? CHART_BOX_CLASS : CHART_BOX_EMPTY_CLASS}
          role="img"
          aria-label={getChanceSummary(lines)}
        >
          <StaticChanceLines
            chart={chart}
            area={isBinary}
            gridlines={isBinary}
            // An answer added since the page was made has no length of line yet.
            lonePoints={!hasBets}
            className={clsx(isDrawn && 'invisible')}
          />
          {hasBets && drawn(rangeProps)}
        </div>
        <ChanceHistoryTable lines={lines} />
      </figure>
      {annotations.chartAnnotations.length > 0 && (
        <ChartAnnotations
          annotations={annotations.chartAnnotations}
          hoveredAnnotation={annotations.hoveredAnnotation}
          setHoveredAnnotation={annotations.setHoveredAnnotation}
        />
      )}
      {carouselPositions.length > 0 && (
        <ChartPositionsCarousel
          positions={carouselPositions}
          hoveredPosition={positions.hoveredChartPosition}
          setHoveredPosition={positions.setHoveredChartPosition}
          answers={'answers' in contract ? contract.answers : undefined}
        />
      )}
    </section>
  )
}
